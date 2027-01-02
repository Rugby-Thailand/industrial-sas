/**
 * Asks a customer in LINE, once for each delivery, whether everything arrived,
 * and takes their "All arrived". How a message goes out once is in
 * `customerLine/messages.ts`; here is when it is wanted, what it says, and what
 * the answer does. Nobody is signed in here: everything is internal.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import {
  askOnce,
  authorizeMessage,
  buttonCode,
  claimMessage,
  dropQuestion,
  finishMessage,
  keepNotes,
  pushMessage,
  putOffMessage,
  triedPush,
  type LineMessage,
} from "../customerLine";
import { sha256Hex } from "../lib/idempotency";
import { inventoryWriter } from "../lib/inventoryWriter";
import { mintRequestId } from "../lib/requestId";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  createMutationTenantStorage,
  createQueryTenantStorage,
} from "../lib/tenantStorage";
import { CODE } from "../model/authorization/featureRegistry";
import {
  byDay,
  leavesAt,
  QUESTION_BUTTON,
  questionText,
  TAP_ANSWERS,
  TAP_COUNTS_MS,
} from "../model/stock/question";
import { sayArrived, sentTo } from "./arrivalsWriting";
import type { ByCustomer } from "./byWhom";
import { recordedChange } from "./command";
import { customerIdOf } from "./customerFloor";
import { askTime } from "./question";
import { readOnce } from "./readOnce";

type Dispatch = Doc<"stockDispatches">;
type OrgId = Id<"organizations">;

/**
 * The rows of one organization without anybody who is signed in. What asks for
 * a person or a right fails here, and never guesses.
 */
async function contextOf(
  db: QueryCtx["db"],
  orgId: OrgId,
  storage: Parameters<typeof createTenantDocumentAccess>[1],
  scheduler?: MutationCtx["scheduler"],
): Promise<TenantFunctionContext | null> {
  const organization = await db.get("organizations", orgId);
  if (organization?.status !== "ACTIVE") return null;
  const requestId = mintRequestId();
  return {
    requestId,
    tenant: { requestId, organization },
    tenantDb: readOnce(
      createTenantDocumentAccess({ orgId, requestId }, storage),
    ),
    scheduler,
  } as unknown as TenantFunctionContext;
}
const toWrite = (ctx: MutationCtx, orgId: OrgId) =>
  contextOf(
    ctx.db,
    orgId,
    createMutationTenantStorage(ctx, mintRequestId()),
    ctx.scheduler,
  );

/** With everything that follows a change of the stock, as for a person. */
async function asCustomer(
  ctx: TenantFunctionContext,
  actor: Doc<"users">,
  run: (
    own: TenantFunctionContext & ByCustomer,
  ) => ReturnType<typeof recordedChange>,
) {
  const { organization } = ctx.tenant;
  const writer = inventoryWriter({
    db: ctx.tenantDb,
    orgId: organization._id,
    scheduler: ctx.scheduler!,
    timezone: organization.settings.timezone,
  });
  const done = await run({
    ...ctx,
    // Records that need a user have whoever the question went out for.
    tenant: { ...ctx.tenant, actor },
    tenantDb: writer.db,
    byCustomer: true,
  });
  await writer.flush();
  return done;
}

/**
 * Brings the customer's chat in line with a sending: the notes that it left and
 * was delivered, and the question once it is time for it. Safe to run any
 * number of times.
 */
export const follow = internalMutation({
  args: {
    // From the change that asked for it, never from a client.
    orgId: v.id("organizations"),
    dispatchId: v.id("stockDispatches"),
  },
  returns: v.null(),
  handler: async (raw, { orgId, dispatchId }) => {
    const ctx = await toWrite(raw, orgId);
    const row = await ctx?.tenantDb.get<Dispatch>(
      "stockDispatches",
      dispatchId,
    );
    const customerId = customerIdOf(row?.to);
    if (!ctx || !row || !customerId) return null;
    const { sentAt, sentByUserId, deliveredAt, deliveredByUserId } = row;
    const sending = {
      customerId,
      dispatchId,
      number: row.number,
      pallets: row.pallets.length,
    };
    const left = row.undoneAt === undefined;
    await keepNotes({ ...ctx, raw }, sending, [
      ...(left
        ? [{ about: "LEFT" as const, at: sentAt, byUserId: sentByUserId }]
        : []),
      ...(left && deliveredAt !== undefined && deliveredByUserId
        ? [
            {
              about: "DELIVERED" as const,
              at: deliveredAt,
              byUserId: deliveredByUserId,
            },
          ]
        : []),
    ]);
    const now = Date.now();
    const at = await askTime(ctx, row, now);
    if (at === null) await dropQuestion(ctx.tenantDb, dispatchId);
    else
      await askOnce(ctx, sending, {
        text: questionText(sending),
        actorId: deliveredByUserId ?? sentByUserId,
        permissionCode: CODE.stock.handleGoods,
        warehouseId: row.warehouseId,
        leavesAt: leavesAt(at, now, ctx.tenant.organization.settings.timezone),
        now,
        worker: internal.stock.asking.deliver,
      });
    return null;
  },
});

/* The worker. It has no user: the row says for whom it works. */

const work = {
  messageId: v.id("customerLineMessages"),
  leaseId: v.string(),
};

/** Asked again right before it leaves, as much can change until then. */
const wantedBy =
  ({ db }: Pick<QueryCtx, "db">) =>
  async ({ orgId, dispatchId, customerId }: LineMessage) => {
    const ctx = await contextOf(
      db,
      orgId,
      createQueryTenantStorage({ db }, mintRequestId()),
    );
    const row =
      dispatchId &&
      (await ctx?.tenantDb.get<Dispatch>("stockDispatches", dispatchId));
    if (!ctx || !row || customerIdOf(row.to) !== customerId) return false;
    return (await askTime(ctx, row, Date.now())) !== null;
  };

/** Longer than one try takes, from when it is taken to the call to LINE. */
const TRY_MS = 60_000;

/**
 * For how long this business writes to no customer, in ms. A try or a run that
 * comes late can be in the night, also when its question was for the evening.
 * With `within`: also when the night starts that soon.
 */
async function untilDay(
  { db }: Pick<QueryCtx, "db">,
  messageId: Id<"customerLineMessages">,
  within = 0,
) {
  const question = await db.get("customerLineMessages", messageId);
  const organization =
    question && (await db.get("organizations", question.orgId));
  if (!organization) return 0;
  const now = Date.now();
  const { timezone } = organization.settings;
  const day = byDay(now, timezone);
  const end = byDay(day + within, timezone);
  return (end === day + within ? day : end) - now;
}

export const claim = internalMutation({
  args: { messageId: work.messageId, codeHash: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      to: v.string(),
      tokenCiphertext: v.string(),
      text: v.string(),
      retryKey: v.string(),
      leaseId: v.string(),
    }),
  ),
  handler: async (ctx, { messageId, codeHash }) => {
    const { deliver } = internal.stock.asking;
    // A try that the night stops on its way would be one less for the morning.
    const night = await untilDay(ctx, messageId, TRY_MS);
    if (night) {
      await putOffMessage(ctx, messageId, Date.now() + night, deliver);
      return null;
    }
    const claimed = await claimMessage(ctx, messageId, wantedBy(ctx), deliver);
    if (!claimed?.send) return null;
    await ctx.db.patch("customerLineMessages", messageId, {
      codeHash,
      // It may have waited for the morning, and stands where it left.
      ...(claimed.message.attempts ? {} : { at: Date.now() }),
    });
    return { ...claimed.send, text: claimed.message.text! };
  },
});

export const authorize = internalQuery({
  args: work,
  returns: v.boolean(),
  handler: async (ctx, args) =>
    (await untilDay(ctx, args.messageId)) === 0 &&
    (await authorizeMessage(ctx, args, wantedBy(ctx))),
});

export const finish = internalMutation({
  args: { ...work, tried: triedPush },
  returns: v.null(),
  handler: async (ctx, { tried, ...args }) => {
    await finishMessage(
      ctx,
      args,
      tried,
      wantedBy(ctx),
      internal.stock.asking.deliver,
    );
    return null;
  },
});

/** One try: take it, ask LINE once, write down how it ended. */
export const deliver = internalAction({
  args: { messageId: work.messageId },
  returns: v.null(),
  handler: async (ctx, { messageId }): Promise<null> => {
    const { asking } = internal.stock;
    const data = await buttonCode(messageId, process.env.LINE_SECRETS_KEY);
    const claimed = await ctx.runMutation(asking.claim, {
      messageId,
      codeHash: await sha256Hex(data),
    });
    if (claimed === null) return null;
    const { text, ...send } = claimed;
    const mine = { messageId, leaseId: send.leaseId };
    const label = QUESTION_BUTTON;
    const tried = await pushMessage(
      send,
      [
        {
          type: "template",
          altText: text,
          template: {
            type: "buttons",
            text,
            actions: [{ type: "postback", label, data, displayText: label }],
          },
        },
      ],
      () => ctx.runQuery(asking.authorize, mine).catch(() => false),
    );
    await ctx.runMutation(asking.finish, { ...mine, tried });
    return null;
  },
});

/**
 * The customer pressed "All arrived", in the chat that got the question: that
 * is checked before (`customerLine/events.ts`). It counts when nobody said
 * anything yet about a truck that is still out, for a month, and is then the
 * same as when somebody here says it. Otherwise nothing changes, and the answer
 * says so.
 */
export const tapped = internalMutation({
  args: {
    orgId: v.id("organizations"),
    messageId: v.id("customerLineMessages"),
  },
  returns: v.object({ counts: v.boolean(), text: v.string() }),
  handler: async (raw, { orgId, messageId }) => {
    const answer = (why: keyof typeof TAP_ANSWERS) => ({
      counts: why === "THANKS",
      text: TAP_ANSWERS[why],
    });
    const ctx = await toWrite(raw, orgId);
    const question = await ctx?.tenantDb.get<LineMessage>(
      "customerLineMessages",
      messageId,
    );
    const { dispatchId, warehouseId, answered, customerId } = question ?? {};
    if (!ctx || !question || !dispatchId || !warehouseId)
      return answer("NOT_NEEDED");
    if (Date.now() > question.at + TAP_COUNTS_MS) return answer("NOT_NEEDED");
    const row = await sentTo(ctx, { warehouseId, dispatchId });
    if (!row || customerIdOf(row.to) !== customerId)
      return answer("NOT_NEEDED");
    // It counts once, also when somebody here took their answer back.
    if (row.arrival || answered) return answer("KNOWN");
    const actor = await raw.db.get("users", question.queuedByUserId);
    const done = await asCustomer(ctx, actor!, (own) =>
      recordedChange(own, warehouseId, (inner) =>
        sayArrived(inner, { warehouseId, dispatchId, notAll: [] }),
      ),
    );
    if ("written" in done) return answer("NOT_NEEDED");
    await ctx.tenantDb.insert("auditEvents", {
      occurredAt: Date.now(),
      actorKind: "SYSTEM" as const,
      channel: "LINE" as const,
      action: "stock.asking.tapped",
      entityTable: "stockDispatches",
      entityId: dispatchId,
      warehouseId,
      outcome: "ALLOWED" as const,
      requestId: ctx.requestId,
    });
    return answer("THANKS");
  },
});
