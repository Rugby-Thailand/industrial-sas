import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import { r2Configured } from "../lib/ticketPhotoStorage";
import { chatDb, deleteMessage, dropObject, NOBODY_WAITS } from "./chatRows";
import { isForgotten } from "./forget";
import type { Chat, Message } from "./policy";

/**
 * Daily clean-up of the chats with customers, for each organization in bounded
 * batches that schedule the next one:
 *
 * - messages with their files after 2 years, unless a saved problem uses them;
 * - chats that nobody linked and nobody wrote in for 30 days, whole;
 * - files somebody picked for an answer and never sent;
 * - event IDs after 30 days. They only stop an event LINE sends again from
 *   counting twice, and LINE does that for far less than 30 days; a message
 *   that comes back later is still known by its own ID.
 */
const DAY = 24 * 60 * 60 * 1000;

export const CUSTOMER_LINE_RETENTION = Object.freeze({
  eventsMs: 30 * DAY,
  messagesMs: 2 * 365 * DAY,
  unlinkedMs: 30 * DAY,
  organizationsPerPage: 25,
  /** Rows per transaction (the tenant page cap). */
  batch: 100,
  /** Rows that may have a file, which costs a few writes each. */
  fileBatch: 50,
});

export const dispatch = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    // Organizations are the global catalogue; tenant rows are only visited
    // by the per-organization run, never by a cross-tenant range.
    const page = await ctx.db.query("organizations").paginate({
      numItems: CUSTOMER_LINE_RETENTION.organizationsPerPage,
      cursor: args.cursor ?? null,
    });
    for (const organization of page.page)
      await ctx.scheduler.runAfter(0, internal.customerLine.retention.runOrg, {
        orgId: organization._id,
      });
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        1000,
        internal.customerLine.retention.dispatch,
        { cursor: page.continueCursor },
      );
    return null;
  },
});

/** One kind of clean-up. `true`: there may be more of it. */
type Step = (
  ctx: MutationCtx,
  db: TenantDocumentAccess,
  now: number,
) => Promise<boolean>;

const events: Step = async (_ctx, db, now) => {
  const { batch, eventsMs } = CUSTOMER_LINE_RETENTION;
  const rows = await db
    .byIndex<Doc<"customerLineEvents">>(
      "customerLineEvents",
      "by_orgId_receivedAt",
      [],
      {
        field: "receivedAt",
        upper: { value: now - eventsMs, inclusive: false },
      },
    )
    .take(batch);
  for (const row of rows) await db.delete("customerLineEvents", row._id);
  return rows.length === batch;
};

const messages: Step = async (ctx, db, now) => {
  const { fileBatch, messagesMs } = CUSTOMER_LINE_RETENTION;
  const rows = await db
    .byIndex<Message>(
      "customerLineMessages",
      "by_orgId_keep_at",
      [{ field: "keep", value: undefined, missing: true }],
      { field: "at", upper: { value: now - messagesMs, inclusive: false } },
    )
    .take(fileBatch);
  const ids = new Set(rows.map(({ _id }) => _id));
  for (const row of rows) await deleteMessage(ctx, db, row, now);
  // The list shows a line of the last message, which must not outlive it, and
  // nobody waits for an answer to nothing.
  for (const chatId of new Set(rows.map((row) => row.chatId))) {
    const chat = await db.get<Chat>("customerLineChats", chatId);
    if (chat?.last && ids.has(chat.last.messageId))
      await db.patch("customerLineChats", chatId, {
        ...NOBODY_WAITS,
        last: undefined,
      });
  }
  return rows.length === fileBatch;
};

const uploads: Step = async (ctx, db, now) => {
  const { fileBatch } = CUSTOMER_LINE_RETENTION;
  const rows = await db
    .byIndex<Doc<"customerLineUploads">>(
      "customerLineUploads",
      "by_orgId_expiresAt",
      [],
      { field: "expiresAt", upper: { value: now, inclusive: true } },
    )
    .take(fileBatch);
  for (const { _id, key, previewKey } of rows) {
    await dropObject(ctx, key);
    if (previewKey !== undefined) await dropObject(ctx, previewKey);
    await db.delete("customerLineUploads", _id);
  }
  return rows.length === fileBatch;
};

const STEPS = { events, messages, uploads };

export const runOrg = internalMutation({
  args: {
    orgId: v.id("organizations"),
    /** Missing: the first batch of everything. */
    step: v.optional(
      v.union(v.literal("events"), v.literal("messages"), v.literal("uploads")),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { orgId, step }): Promise<null> => {
    if ((await ctx.db.get("organizations", orgId)) === null) return null;
    const now = Date.now();
    const again = (next: keyof typeof STEPS) =>
      ctx.scheduler.runAfter(0, internal.customerLine.retention.runOrg, {
        orgId,
        step: next,
      });
    if (step === undefined) {
      await again("events");
      // Without storage no file can be deleted, and its row is how it is found.
      if (r2Configured()) {
        await again("messages");
        await again("uploads");
        await ctx.scheduler.runAfter(
          0,
          internal.customerLine.retention.unlinked,
          { orgId },
        );
      }
      return null;
    }
    if (await STEPS[step](ctx, chatDb(ctx, orgId), now)) await again(step);
    return null;
  },
});

/** Hands every chat that nobody linked and nobody uses to `forget.ts`. */
export const unlinked = internalMutation({
  args: { orgId: v.id("organizations"), cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { orgId, cursor }): Promise<null> => {
    const now = Date.now();
    const unlessSince = now - CUSTOMER_LINE_RETENTION.unlinkedMs;
    const found = await chatDb(ctx, orgId)
      .byIndex<Chat>(
        "customerLineChats",
        "by_orgId_state_lastAt",
        [{ field: "state", value: "NEW" }],
        // One without a time comes first: `isForgotten` has another for it.
        { field: "lastAt", upper: { value: unlessSince, inclusive: false } },
      )
      .page({ limit: CUSTOMER_LINE_RETENTION.batch, cursor });
    for (const chat of found.page)
      if (isForgotten(chat, unlessSince))
        await ctx.scheduler.runAfter(0, internal.customerLine.forget.messages, {
          chatId: chat._id,
          before: now,
          unlessSince,
        });
    if (!found.isDone)
      await ctx.scheduler.runAfter(
        0,
        internal.customerLine.retention.unlinked,
        { orgId, cursor: found.continueCursor },
      );
    return null;
  },
});
