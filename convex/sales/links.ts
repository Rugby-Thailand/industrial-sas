/**
 * The customer's link, for our own people: make one, close it, and see whether
 * it was opened. What the customer gets by it is in `customerPage.ts`.
 */
import { ConvexError, v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { action, internalMutation } from "../_generated/server";
import { consumeActionQuota } from "../lib/actionQuota";
import { sha256Hex } from "../lib/idempotency";
import { randomCode } from "../lib/randomCode";
import { mintRequestId } from "../lib/requestId";
import { toPublicDenial } from "../lib/tenantContext";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
  type TenantFunctionOutcome,
} from "../lib/tenantFunctions";
import { tenantHandler } from "../lib/tenantRegistry";
import { CODE } from "../model/authorization/featureRegistry";
import { ok } from "../model/result";
import { CODE_BYTES, LINK_LIMITS } from "../model/sales/links";
import {
  commandArgs,
  defined,
  loadQuotation,
  loadVersion,
  onQuotation,
  outcome,
  refuse,
  rightsOf,
  runSalesCommand,
  seenBy,
  unchanged,
  type Version,
} from "./shared";

const LINKS = "salesQuotationLinks";
export type Link = Doc<typeof LINKS>;

const linkArgs = {
  ...commandArgs,
  quotationId: v.id("salesQuotations"),
  /** The `no` that `get` said, or 0 before the first link. */
  linkNo: v.number(),
};

/** The Cost maker has nothing to do with the customer. */
export const LINK_READERS = [
  CODE.quotations.contactCustomer,
  CODE.quotations.setPrice,
  CODE.quotations.approvePrice,
] as const;

async function newestLink(
  ctx: TenantFunctionContext,
  quotationId: Id<"salesQuotations">,
): Promise<Link | undefined> {
  const [link] = await ctx.tenantDb
    .byIndex<Link>(LINKS, "by_orgId_quotationId_no", [
      { field: "quotationId", value: quotationId },
    ])
    .take(1, "desc");
  return link;
}

/** What the customer has: a version is only made after the one before went. */
export async function lastSentVersion(
  ctx: TenantFunctionContext,
  quotationId: Id<"salesQuotations">,
): Promise<Version | undefined> {
  const newest = await ctx.tenantDb
    .byIndex<Version>("salesQuotationVersions", "by_orgId_quotationId_no", [
      { field: "quotationId", value: quotationId },
    ])
    .take(2, "desc");
  return newest.find(({ sentAt }) => sentAt !== undefined);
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
        // A second tap, or somebody else: the link they have stays good.
        if ((before?.no ?? 0) !== args.linkNo)
          return refuse("VERSION_CONFLICT", "linkNo");
        const quota = await consumeActionQuota(
          ctx.tenantDb,
          actor,
          LINK_LIMITS.make,
          now,
        );
        if (!quota.allowed) return refuse("TOO_OFTEN");
        if (before?.open)
          await ctx.tenantDb.patch(LINKS, before._id, { open: false });
        await ctx.tenantDb.insert(LINKS, {
          quotationId: quotation._id,
          no: args.linkNo + 1,
          open: true,
          byUserId: actor,
          at: now,
        });
        await log(quotation, "LINK_MADE");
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
    const linkNo = args.linkNo + 1;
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

/**
 * Makes a link and gives its code this one time: only the hash is kept, so
 * nobody can show it again. The link before it is closed. The same request
 * again has no code any more. An action, as only there the random numbers are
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

/** From now on its code is like one that never was. */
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
      /** Counts the links that were made. Send it with `make` and `close`. */
      linkNo: v.number(),
      open: v.boolean(),
      /** Whether this person may make and close one. */
      mayChange: v.boolean(),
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
      linkNo: link?.no ?? 0,
      open: link?.open ?? false,
      mayChange: rights.has("CONTACT"),
      madeBy:
        link && ((await ctx.members.displayName(link.byUserId)) ?? undefined),
      madeAt: link?.at,
      opened: link?.opened,
    });
  },
});
