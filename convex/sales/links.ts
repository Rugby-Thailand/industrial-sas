/**
 * The customer's link, for our own people: make a code for it, close it, and
 * see whether it was opened. What the customer gets is in `customerPage.ts`.
 *
 * One link has many codes. A code is shown once and never again, so the QR
 * code on the paper and the message in LINE each have their own, and a new one
 * leaves the others good. Closing the link stops all of them.
 */
import { ConvexError, v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  action,
  internalMutation,
  type MutationCtx,
} from "../_generated/server";
import { mayHaveArrived, mayTakeBack, messagesOf } from "../customerLine";
import { consumeActionQuota } from "../lib/actionQuota";
import { appOrigin } from "../lib/appOrigin";
import { sha256Hex } from "../lib/idempotency";
import { randomCode } from "../lib/randomCode";
import { mintRequestId } from "../lib/requestId";
import { toPublicDenial } from "../lib/tenantContext";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
  type TenantFunctionOutcome,
} from "../lib/tenantFunctions";
import { tenantHandler } from "../lib/tenantRegistry";
import { CODE } from "../model/authorization/featureRegistry";
import { ok } from "../model/result";
import { CODE_BYTES, LINK_LIMITS, QUOTATION_PATH } from "../model/sales/links";
import { commandArgs, defined, refuse } from "./common";
import {
  historyOf,
  loadQuotation,
  loadVersion,
  onQuotation,
  outcome,
  rightsOf,
  runSalesCommand,
  seenBy,
  unchanged,
  type Change,
  type Quotation,
  type Version,
} from "./shared";

const LINKS = "salesQuotationLinks";
export type Link = Doc<typeof LINKS>;

const linkArgs = {
  ...commandArgs,
  quotationId: v.id("salesQuotations"),
  /** The one `get` said. */
  linkNo: v.number(),
};

/** The Cost maker has nothing to do with the customer. */
export const LINK_READERS = [
  CODE.quotations.contactCustomer,
  CODE.quotations.setPrice,
  CODE.quotations.approvePrice,
] as const;

type Db = Pick<TenantFunctionContext, "tenantDb">;

async function newestLink(
  ctx: Db,
  quotationId: Id<"salesQuotations">,
): Promise<Link | undefined> {
  const [link] = await ctx.tenantDb
    .byIndex<Link>(LINKS, "by_orgId_quotationId_no", [
      { field: "quotationId", value: quotationId },
    ])
    .take(1, "desc");
  return link;
}

/** The number of the open link, or the one that the next link gets. */
const linkNoOf = (link: Link | undefined) =>
  link?.open ? link.no : (link?.no ?? 0) + 1;
const takesCode = (link: Link | undefined) =>
  !link?.open || link.codes < LINK_LIMITS.codes;

/** One more code for the open link. Without one, the next link is opened. */
async function addCode(
  { tenantDb }: Db,
  quotation: Pick<Quotation, "_id" | "versionNo">,
  link: Link | undefined,
  { byUserId, at }: Pick<Link, "byUserId" | "at">,
  log: Change["log"],
): Promise<Link["_id"]> {
  if (link?.open) {
    await tenantDb.patch(LINKS, link._id, { codes: link.codes + 1 });
    return link._id;
  }
  await log(quotation, "LINK_MADE");
  return (await tenantDb.insert(LINKS, {
    quotationId: quotation._id,
    no: linkNoOf(link),
    open: true,
    codes: 1,
    byUserId,
    at,
  })) as Link["_id"];
}

/** The newest first. A version is only made after the one before went. */
async function sentVersions(
  ctx: TenantFunctionContext,
  quotationId: Id<"salesQuotations">,
): Promise<Version[]> {
  const newest = await ctx.tenantDb
    .byIndex<Version>("salesQuotationVersions", "by_orgId_quotationId_no", [
      { field: "quotationId", value: quotationId },
    ])
    .take(3, "desc");
  return newest.filter(({ sentAt }) => sentAt !== undefined);
}
const lastSentVersion = async (...of: Parameters<typeof sentVersions>) =>
  (await sentVersions(...of))[0];

/** Once any version went out, or a link was made, the customer stays. */
export async function isCustomerFixed(
  ctx: TenantFunctionContext,
  quotationId: Id<"salesQuotations">,
): Promise<boolean> {
  const [sent, link] = await Promise.all([
    lastSentVersion(ctx, quotationId),
    newestLink(ctx, quotationId),
  ]);
  return sent !== undefined || link !== undefined;
}

/**
 * Held back while this version only went by LINE and every message of it can
 * still be taken back (none left, has a lease, or is uncertain).
 */
async function isHeldByLine(
  ctx: TenantFunctionContext,
  quotation: Pick<Quotation, "_id" | "versionId" | "sentWays">,
  version: Version,
): Promise<boolean> {
  if (
    quotation.versionId !== version._id ||
    quotation.sentWays.some((way) => way !== "LINE")
  )
    return false;
  const messages = await messagesOf(ctx.tenantDb, {
    sourceId: quotation._id,
    versionNo: version.no,
  });
  return (
    messages.some(mayTakeBack) &&
    !messages.some(
      (message) => mayHaveArrived(message) && !mayTakeBack(message),
    )
  );
}

/**
 * What the customer has. While a LINE message can still be taken back, and
 * nothing else went out, that is the version before (`held`), if there is one.
 * A first version shows at once: a link that somebody copied while LINE is
 * busy has to work.
 */
export async function versionForCustomer(
  ctx: TenantFunctionContext,
  quotation: Pick<Quotation, "_id" | "versionId" | "sentWays">,
): Promise<{ readonly version?: Version; readonly held: boolean }> {
  const [last, before] = await sentVersions(ctx, quotation._id);
  const held =
    before !== undefined && (await isHeldByLine(ctx, quotation, last!));
  const version = held ? before : last;
  return { held, ...(version ? { version } : {}) };
}

/** Not exported, so nobody can call it: only `keep` below runs it. */
const makeLink = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: linkArgs,
  returns: outcome,
  handler: (ctx, args) =>
    runSalesCommand(
      ctx,
      { operation: "sales.quotation.makeLink", args, fields: ["link"] },
      async ({ now, actor, log }) => {
        const quotation = await loadQuotation(ctx, args.quotationId);
        if (quotation === null) return refuse("NOT_FOUND");
        const [before, sent, customer] = await Promise.all([
          newestLink(ctx, quotation._id),
          lastSentVersion(ctx, quotation._id),
          ctx.tenantDb.get<Doc<"customers">>("customers", quotation.customerId),
        ]);
        if (sent === undefined) return refuse("NOT_SENT");
        if (customer?.status !== "ACTIVE") return refuse("CUSTOMER_ARCHIVED");
        // Closed since they looked: only who knows that opens the next one.
        if (linkNoOf(before) !== args.linkNo)
          return refuse("VERSION_CONFLICT", "linkNo");
        if (!takesCode(before)) return refuse("TOO_MANY_CODES");
        const quota = await consumeActionQuota(
          ctx.tenantDb,
          actor,
          LINK_LIMITS.make,
          now,
        );
        if (!quota.allowed) return refuse("TOO_OFTEN");
        await addCode(
          ctx,
          quotation,
          before,
          { byUserId: actor, at: now },
          log,
        );
        return ok(unchanged(quotation));
      },
    ),
});

type Made =
  | { readonly ok: true; readonly linkNo: number; readonly replayed: boolean }
  | { readonly ok: false; readonly code: string; readonly field?: string };

/** Keeps a code that `make` drew, as its hash. The rights are asked here. */
export const keep = internalMutation({
  args: { ...linkArgs, codeHash: v.string() },
  returns: v.any(),
  handler: async (
    ctx,
    { codeHash, ...args },
  ): Promise<TenantFunctionOutcome<Made>> => {
    const answer = (await tenantHandler(makeLink)(
      ctx,
      { auth: ctx.auth },
      args,
    )) as TenantFunctionOutcome<Made>;
    if (!answer.ok || !answer.value.ok) return answer;
    const { linkNo } = args;
    const { replayed } = answer.value;
    if (!replayed) {
      const { orgId } = (await ctx.db.get(
        "salesQuotations",
        args.quotationId,
      ))!;
      const link = (await ctx.db
        .query(LINKS)
        .withIndex("by_orgId_quotationId_no", (q) =>
          q
            .eq("orgId", orgId)
            .eq("quotationId", args.quotationId)
            .eq("no", linkNo),
        )
        .unique())!;
      await ctx.db.insert("salesLinkRoutes", {
        codeHash,
        ownerOrganizationId: orgId,
        linkId: link._id,
      });
    }
    return { ...answer, value: { ok: true, linkNo, replayed } };
  },
});

/** The customer's page, where the app is. The code comes after `#`. */
export const linkAddress = (code: string) =>
  `${appOrigin()}${QUOTATION_PATH}#${code}`;

/**
 * Keeps the code of a message that is leaving (`lineSending.ts`), as its hash.
 * Whether its sender may still make one was asked just before. `false`: the
 * message goes without a link.
 */
export async function linkForMessage(
  ctx: MutationCtx,
  tenantDb: TenantDocumentAccess,
  quotation: Quotation,
  { codeHash, byUserId }: { codeHash: string; byUserId: Id<"users"> },
): Promise<boolean> {
  const link = await newestLink({ tenantDb }, quotation._id);
  if (appOrigin() === null || !takesCode(link)) return false;
  const at = Date.now();
  await ctx.db.insert("salesLinkRoutes", {
    codeHash,
    ownerOrganizationId: quotation.orgId,
    linkId: await addCode(
      { tenantDb },
      quotation,
      link,
      { byUserId, at },
      historyOf({ tenantDb }, at, { byUserId }),
    ),
  });
  return true;
}
/** Whether a message that leaves now has one, for the screen. */
export const messageHasLink = async (ctx: Db, quotation: Quotation) =>
  appOrigin() !== null && takesCode(await newestLink(ctx, quotation._id));

/**
 * Makes a code and gives it this one time: only the hash is kept, so nobody
 * can show it again. The codes before it stay good. The same request again has
 * no code any more. An action, as only there the random numbers are
 * ones nobody can work out.
 */
export const make = action({
  args: linkArgs,
  returns: v.any(),
  handler: async (
    ctx,
    args,
  ): Promise<TenantFunctionOutcome<Made & { readonly linkCode?: string }>> => {
    // Whoever is not signed in costs nothing more than this.
    if (!(await ctx.auth.getUserIdentity()))
      throw new ConvexError(
        toPublicDenial({
          code: "ANONYMOUS",
          cause: "NO_IDENTITY",
          requestId: mintRequestId(),
        }),
      );
    const linkCode = randomCode(CODE_BYTES);
    const answer: TenantFunctionOutcome<Made> = await ctx.runMutation(
      internal.sales.links.keep,
      { ...args, codeHash: await sha256Hex(linkCode) },
    );
    if (!answer.ok || !answer.value.ok || answer.value.replayed) return answer;
    return { ...answer, value: { ...answer.value, linkCode } };
  },
});

/**
 * From now on all its codes are like ones that never were. Their hashes stay:
 * they only lead to a closed link.
 */
export const close = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onQuotation,
  args: linkArgs,
  returns: outcome,
  handler: (ctx, args) =>
    runSalesCommand(
      ctx,
      { operation: "sales.quotation.closeLink", args, fields: ["link"] },
      async ({ log }) => {
        const quotation = await loadQuotation(ctx, args.quotationId);
        const link = quotation && (await newestLink(ctx, quotation._id));
        if (!link) return refuse("NOT_FOUND");
        if (link.no !== args.linkNo)
          return refuse("VERSION_CONFLICT", "linkNo");
        if (link.open) {
          await ctx.tenantDb.patch(LINKS, link._id, { open: false });
          await log(quotation, "LINK_CLOSED");
        }
        return ok(unchanged(quotation));
      },
    ),
});

/** `null` before the first version was sent, or when it is not theirs. */
export const get = queryWithOrg({
  anyPermissionCodes: LINK_READERS,
  target: { table: LINKS },
  args: { quotationId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      /** Send it with `make` and `close`. After closing it is the next one. */
      linkNo: v.number(),
      open: v.boolean(),
      /** Whether this person may make a code and close it. */
      mayChange: v.boolean(),
      /** Of the open link, or the last one. */
      madeBy: v.optional(v.string()),
      madeAt: v.optional(v.number()),
      /** The newest version somebody opened by it, and the first time. */
      opened: v.optional(v.object({ versionNo: v.number(), at: v.number() })),
    }),
  ),
  handler: async (ctx, { quotationId }) => {
    const quotation = await loadQuotation(ctx, quotationId);
    if (quotation === null) return null;
    const rights = await rightsOf(ctx);
    if (seenBy(rights, quotation, await loadVersion(ctx, quotation)) === null)
      return null;
    if ((await lastSentVersion(ctx, quotation._id)) === undefined) return null;
    const link = await newestLink(ctx, quotation._id);
    return defined({
      linkNo: linkNoOf(link),
      open: link?.open ?? false,
      mayChange: rights.has("CONTACT"),
      madeBy:
        link && ((await ctx.members.displayName(link.byUserId)) ?? undefined),
      madeAt: link?.at,
      opened: link?.opened,
    });
  },
});
