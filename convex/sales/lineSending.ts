/**
 * The paper goes to the customer's LINE group. How a message goes out once is
 * in `customerLine/messages.ts`; here is what it says, who may send it, when
 * it is still wanted, and what a failure does to the quotation.
 */
import { ConvexError, v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  action as publicAction,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import {
  authorizeMessage,
  claimMessage,
  customerGroups,
  finishMessage,
  mayHaveArrived,
  mayTakeBack,
  messageReason,
  messageRoom,
  messagesOf,
  messageState,
  messageTarget,
  pushMessage,
  queueMessage,
  sendAgainUntil,
  takeBackMessage,
  type LineMessage,
} from "../customerLine";
import { sha256Hex } from "../lib/idempotency";
import { randomCode } from "../lib/randomCode";
import { mintRequestId } from "../lib/requestId";
import { toPublicDenial } from "../lib/tenantContext";
import {
  createTenantDocumentAccess,
  type TenantDocumentAccess,
} from "../lib/tenantDb";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
  type TenantFunctionOutcome,
} from "../lib/tenantFunctions";
import { tenantHandler } from "../lib/tenantRegistry";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import { CODE } from "../model/authorization/featureRegistry";
import { ok, type Result } from "../model/result";
import { quotationLineMessage, withLink } from "../model/sales/lineMessage";
import { CODE_BYTES } from "../model/sales/links";
import { defined, refuse, type Refusal } from "./common";
import { readLinks } from "./fileRows";
import { linkAddress, linkForMessage, messageHasLink } from "./links";
import { NO_NAME, personName } from "./lists";
import { buildPaper } from "./paper";
import {
  changeQuotation,
  loadQuotation,
  loadVersion,
  onQuotation,
  outcome,
  quotationArgs,
  type Quotation,
  type Version,
} from "./shared";
import { sentWay } from "./validators";

const MAY_SEND = CODE.quotations.contactCustomer;
type Paper = NonNullable<Version["paper"]>;
type GroupId = Id<"customerLineGroups">;

const wordsOf = (quotation: Quotation, version: Version, paper: Paper) =>
  quotationLineMessage({
    number: quotation.number,
    versionNo: version.no,
    customerName: paper.customer.legalNameTh ?? paper.customer.name,
    totalSatang: version.money.totalSatang,
    validUntil: version.terms.validUntil!,
  });

/** The group it goes to: the chosen one, or the only one that can be used. */
export async function chooseLineGroup(
  ctx: TenantFunctionContext,
  { customerId }: Quotation,
  groupId: GroupId | undefined,
): Promise<Result<GroupId, Refusal>> {
  const { groups, problem } = await customerGroups(ctx, customerId);
  if (groupId !== undefined) {
    const chosen = groups.find((group) => group.groupId === groupId);
    if (!chosen) return refuse(problem ?? "LINE_GROUP_CLOSED", "groupId");
    return chosen.problem ? refuse(chosen.problem, "groupId") : ok(groupId);
  }
  if (problem) return refuse(problem, "groupId");
  const usable = groups.filter((group) => group.problem === null);
  return usable.length === 1
    ? ok(usable[0]!.groupId)
    : refuse("LINE_CHOOSE_GROUP", "groupId");
}

/** `false`: this version is already there or on its way. */
export async function sendByLine(
  ctx: TenantFunctionContext,
  input: {
    readonly quotation: Quotation;
    readonly version: Version;
    readonly paper: Paper;
    readonly groupId: GroupId;
    readonly now: number;
  },
): Promise<Result<boolean, Refusal>> {
  const { quotation, version, paper, groupId, now } = input;
  const queued = await queueMessage(ctx, {
    sourceId: quotation._id,
    versionNo: version.no,
    groupId,
    customerId: quotation.customerId,
    text: wordsOf(quotation, version, paper),
    permissionCode: MAY_SEND,
    now,
    worker: internal.sales.lineSending.deliver,
  });
  return typeof queued === "string" ? refuse(queued, "groupId") : ok(queued);
}

/** LINE stays a way it went while one message is, or may be, there. */
async function waysNow(
  db: TenantDocumentAccess,
  { _id, versionNo, sentWays }: Quotation,
) {
  const messages = await messagesOf(db, { sourceId: _id, versionNo });
  return messages.some(mayHaveArrived)
    ? sentWays
    : sentWays.filter((way) => way !== "LINE");
}

/**
 * Take a message back before it leaves. When nothing else of this version
 * went out, the quotation is finished and not sent, as before.
 */
export const takeBack = mutationWithOrg({
  permissionCode: MAY_SEND,
  target: onQuotation,
  args: { ...quotationArgs, messageId: v.id("customerLineMessages") },
  returns: outcome,
  handler: (ctx, args) =>
    changeQuotation(
      ctx,
      {
        action: "send",
        name: "takeSendingBack",
        args,
        fields: ["sentWays"],
      },
      async ({ quotation, version, now, log }) => {
        const { tenantDb } = ctx;
        const message = await tenantDb.get<LineMessage>(
          "customerLineMessages",
          args.messageId,
        );
        if (
          message?.sourceId !== quotation._id ||
          message.versionNo !== version.no
        )
          return refuse("NOT_FOUND", "messageId");
        if (!(await takeBackMessage(tenantDb, message, now)))
          return refuse("LINE_ALREADY_LEFT", "messageId");
        await log(quotation, "SENDING_TAKEN_BACK", { way: "LINE" });
        const sentWays = await waysNow(tenantDb, quotation);
        if (sentWays.length > 0) return ok({ sentWays });
        await unsendVersion(ctx, quotation, version);
        return ok({
          status: "READY" as const,
          sentWays,
          answer: quotation.answerBefore,
          answerBefore: undefined,
        });
      },
    ),
});

/** Nobody got this version, so it and its files are free again. */
async function unsendVersion(
  { tenantDb, ...ctx }: TenantFunctionContext,
  quotation: Quotation,
  version: Version,
) {
  const [links, versions] = await Promise.all([
    readLinks({ tenantDb, ...ctx }, quotation._id),
    tenantDb
      .byIndex<Version>("salesQuotationVersions", "by_orgId_quotationId_no", [
        { field: "quotationId", value: quotation._id },
      ])
      .take(100, "desc"),
  ]);
  const went = new Set(
    versions
      .filter(({ _id, sentAt }) => _id !== version._id && sentAt !== undefined)
      .flatMap(({ paper }) => paper?.files.map((file) => file.documentId)),
  );
  for (const link of links)
    if (link.sent && !went.has(link.documentId))
      await tenantDb.patch("salesQuotationFiles", link._id, { sent: false });
  await tenantDb.patch("salesQuotationVersions", version._id, {
    sentBefore:
      Math.max(version.sentBefore ?? 0, version.sentAt ?? 0) || undefined,
    sentAt: undefined,
    paper: undefined,
  });
}

const LOOK_BACK = { events: 50, quotations: 10 } as const;
/**
 * How this customer got a quotation last time, for the Send button: this
 * quotation first, then their others, the last changed first. `sentWays`
 * starts empty with each version, so for this one the history says it.
 */
async function lastWayTo(
  { tenantDb }: TenantFunctionContext,
  { _id, customerId }: Quotation,
) {
  const events = await tenantDb
    .byIndex<Doc<"salesQuotationEvents">>(
      "salesQuotationEvents",
      "by_orgId_quotationId_at",
      [{ field: "quotationId", value: _id }],
    )
    .take(LOOK_BACK.events, "desc");
  const here = events.find(({ kind }) => kind === "SENT")?.way;
  if (here) return here;
  const others = await tenantDb
    .byIndex<Quotation>("salesQuotations", "by_orgId_customerId_updatedAt", [
      { field: "customerId", value: customerId },
    ])
    .take(LOOK_BACK.quotations, "desc");
  return others.find(({ sentWays }) => sentWays.length > 0)?.sentWays.at(-1);
}

/** Where this quotation can go in LINE, and what happened to each message. */
export const get = queryWithOrg({
  permissionCode: MAY_SEND,
  target: { table: "salesQuotations" },
  args: { quotationId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      /** The groups of this customer, the last active first. */
      groups: v.array(
        v.object({
          groupId: v.id("customerLineGroups"),
          name: v.string(),
          /** Why nothing can go there now. */
          problem: v.optional(messageReason),
        }),
      ),
      /** Why LINE cannot be used at all. */
      problem: v.optional(
        v.union(
          messageReason,
          v.literal("LINE_NOT_CONNECTED"),
          v.literal("LINE_NO_GROUP"),
        ),
      ),
      /** The words, once the price is finished. Without the link. */
      text: v.optional(v.string()),
      /** Whether the customer's link is added to them when they leave. */
      hasLink: v.boolean(),
      /** How a quotation went to this customer last time, by any way. */
      lastWay: v.optional(sentWay),
      /** Of the version people work on now; one for each group. */
      messages: v.array(
        v.object({
          messageId: v.id("customerLineMessages"),
          groupId: v.id("customerLineGroups"),
          groupName: v.string(),
          state: messageState,
          reason: v.optional(messageReason),
          by: v.string(),
          queuedAt: v.number(),
          finishedAt: v.optional(v.number()),
          canTakeBack: v.boolean(),
          /** Only with `LINE_NOT_SURE`: sending again is refused later. */
          sendAgainUntil: v.optional(v.number()),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const quotation = await loadQuotation(ctx, args.quotationId);
    if (quotation === null) return null;
    const version = await loadVersion(ctx, quotation);
    const [{ groups, problem }, messages, paper, hasLink, lastWay] =
      await Promise.all([
        customerGroups(ctx, quotation.customerId),
        messagesOf(ctx.tenantDb, {
          sourceId: quotation._id,
          versionNo: version.no,
        }),
        version.paper ?? buildPaper(ctx, quotation),
        messageHasLink(ctx, quotation),
        lastWayTo(ctx, quotation),
      ]);
    return defined({
      groups: groups.map((group) =>
        defined({ ...group, problem: group.problem ?? undefined }),
      ),
      problem: problem ?? undefined,
      text:
        version.readyAt === undefined
          ? undefined
          : wordsOf(quotation, version, paper),
      hasLink,
      lastWay,
      messages: await Promise.all(
        messages.map(async (message) =>
          defined({
            messageId: message._id,
            groupId: message.groupId,
            groupName:
              (
                await ctx.tenantDb.get<Doc<"customerLineGroups">>(
                  "customerLineGroups",
                  message.groupId,
                )
              )?.name ?? NO_NAME,
            state: message.state,
            reason: message.reason,
            by: await personName(ctx, message.queuedByUserId),
            queuedAt: message.queuedAt,
            finishedAt: message.finishedAt,
            canTakeBack: mayTakeBack(message),
            sendAgainUntil: sendAgainUntil(message),
          }),
        ),
      ),
    });
  },
});

type Target = Awaited<ReturnType<typeof messageTarget>>;
const limitArgs = {
  quotationId: v.string(),
  groupId: v.id("customerLineGroups"),
};
/** Not exported, so nobody can call it: only `limitTarget` below runs it. */
const readTarget = queryWithOrg({
  permissionCode: MAY_SEND,
  target: { table: "salesQuotations" },
  args: limitArgs,
  returns: v.any(),
  handler: async (ctx, { quotationId, groupId }): Promise<Target> => {
    const quotation = await loadQuotation(ctx, quotationId);
    if (quotation === null) return null;
    const group = await chooseLineGroup(ctx, quotation, groupId);
    return group.ok ? await messageTarget(ctx, group.value) : null;
  },
});
export const limitTarget = internalQuery({
  args: limitArgs,
  returns: v.any(),
  handler: async (ctx, args) =>
    (await tenantHandler(readTarget)(
      ctx,
      { auth: ctx.auth },
      args,
    )) as TenantFunctionOutcome<Target>,
});

interface Room {
  /** `NOT_KNOWN`: LINE did not say. Sending still answers for itself. */
  readonly room: "ENOUGH" | "NOT_ENOUGH" | "NOT_KNOWN";
  /** Messages left this month, and how many this one counts for. */
  readonly left?: number;
  readonly needs?: number;
}

/**
 * Whether LINE's monthly limit leaves room for one message to this group.
 * An action, as it asks LINE; it sends nothing.
 */
export const checkLimit = publicAction({
  args: limitArgs,
  returns: v.any(),
  handler: async (ctx, args): Promise<TenantFunctionOutcome<Room>> => {
    if (!(await ctx.auth.getUserIdentity()))
      throw new ConvexError(
        toPublicDenial({
          code: "ANONYMOUS",
          cause: "NO_IDENTITY",
          requestId: mintRequestId(),
        }),
      );
    const target: TenantFunctionOutcome<Target> = await ctx.runQuery(
      internal.sales.lineSending.limitTarget,
      args,
    );
    if (!target.ok) return target;
    const found = target.value && (await messageRoom(target.value));
    return {
      ...target,
      value: found
        ? {
            room:
              found.left === null || found.left >= found.needs
                ? "ENOUGH"
                : "NOT_ENOUGH",
            needs: found.needs,
            ...(found.left === null ? {} : { left: found.left }),
          }
        : { room: "NOT_KNOWN" },
    };
  },
});

/* The worker. It has no user: the row says for whom it works. */

const work = {
  messageId: v.id("customerLineMessages"),
  leaseId: v.string(),
};

/** A new version, or an answer, makes a message that still waits pointless. */
const wantedBy = (ctx: QueryCtx) => async (message: LineMessage) => {
  const quotation = await ctx.db.get("salesQuotations", message.sourceId);
  return (
    quotation?.orgId === message.orgId &&
    quotation.versionNo === message.versionNo &&
    quotation.status === "SENT"
  );
};

function tenantDbOf(ctx: MutationCtx, { orgId }: LineMessage) {
  const requestId = mintRequestId();
  return createTenantDocumentAccess(
    { orgId, requestId },
    createMutationTenantStorage(ctx, requestId),
  );
}

/**
 * It did not go, or nobody knows: the history says why, and the quotation
 * waits for Customer contact again until the next step.
 */
async function noteFailure(ctx: MutationCtx, message: LineMessage) {
  const db = tenantDbOf(ctx, message);
  const now = message.finishedAt ?? Date.now();
  await db.insert("salesQuotationEvents", {
    quotationId: message.sourceId,
    versionNo: message.versionNo,
    kind: "LINE_NOT_SENT",
    text: message.reason!,
    way: "LINE",
    byUserId: message.queuedByUserId,
    at: now,
  });
  if (!(await wantedBy(ctx)(message))) return;
  const quotation = await db.getX<Quotation>(
    "salesQuotations",
    message.sourceId,
  );
  await db.patch("salesQuotations", quotation._id, {
    sentWays: await waysNow(db, quotation),
    waitsFor: "CONTACT",
    waitsSince: now,
    updatedAt: now,
  });
}

/**
 * Takes the message for one try, and keeps the code of the customer's link
 * that goes with it. Only its hash comes here, as a log may hold arguments and
 * answers: `hasLink` tells `deliver` to put the link into the words. Each try
 * has a code of its own, as nothing keeps one; LINE goes by the retry key and
 * shows the first that arrives. When the try fails, the link it opened stays:
 * nobody has the code, so nobody can open it, and the next message uses that
 * link.
 */
export const claim = internalMutation({
  args: { messageId: work.messageId, codeHash: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      to: v.string(),
      tokenCiphertext: v.string(),
      /** Without the link. */
      text: v.string(),
      hasLink: v.boolean(),
      retryKey: v.string(),
      leaseId: v.string(),
    }),
  ),
  handler: async (ctx, { messageId, codeHash }) => {
    const claimed = await claimMessage(
      ctx,
      messageId,
      wantedBy(ctx),
      internal.sales.lineSending.deliver,
    );
    if (claimed?.failed) await noteFailure(ctx, claimed.failed);
    if (!claimed?.send) return null;
    const message = (await ctx.db.get("customerLineMessages", messageId))!;
    const db = tenantDbOf(ctx, message);
    const hasLink = await linkForMessage(
      ctx,
      db,
      await db.getX<Quotation>("salesQuotations", message.sourceId),
      { codeHash, byUserId: message.queuedByUserId },
    );
    return { ...claimed.send, hasLink };
  },
});

export const authorize = internalQuery({
  args: work,
  returns: v.boolean(),
  handler: (ctx, args) => authorizeMessage(ctx, args, wantedBy(ctx)),
});

export const finish = internalMutation({
  args: {
    ...work,
    tried: v.union(
      v.object({
        state: v.literal("accepted"),
        acceptedRequestId: v.optional(v.string()),
      }),
      v.object({
        state: v.literal("failed"),
        unauthorized: v.optional(v.literal(true)),
      }),
      v.object({
        state: v.literal("rate_limited"),
        monthlyLimit: v.optional(v.literal(true)),
      }),
      v.object({
        state: v.union(v.literal("unknown"), v.literal("blocked")),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { tried, ...args }) => {
    const failed = await finishMessage(
      ctx,
      args,
      tried,
      wantedBy(ctx),
      internal.sales.lineSending.deliver,
    );
    if (failed) await noteFailure(ctx, failed);
    return null;
  },
});

/** One try: take it, ask LINE once, write down how it ended. */
export const deliver = internalAction({
  args: { messageId: work.messageId },
  returns: v.null(),
  handler: async (ctx, { messageId }): Promise<null> => {
    const code = randomCode(CODE_BYTES);
    const claimed = await ctx.runMutation(internal.sales.lineSending.claim, {
      messageId,
      codeHash: await sha256Hex(code),
    });
    if (claimed === null) return null;
    const { hasLink, ...send } = claimed;
    const text = hasLink ? withLink(send.text, linkAddress(code)) : send.text;
    const mine = { messageId, leaseId: send.leaseId };
    const tried = await pushMessage({ ...send, text }, () =>
      ctx
        .runQuery(internal.sales.lineSending.authorize, mine)
        .catch(() => false),
    );
    await ctx.runMutation(internal.sales.lineSending.finish, {
      ...mine,
      tried,
    });
    return null;
  },
});
