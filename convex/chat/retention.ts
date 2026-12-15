import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { membershipEffective } from "../lib/accessAdministrators";
import { CHAT_LIMITS, purgeUnlinkedChat } from "../lib/chatMessages";
import {
  activeBindingPage,
  connectionOf,
  kickMenuSync,
  revokeBinding,
  tenantWriter,
  type Tdb,
} from "../lib/staffLineBindings";
import { CHAT_RETENTION_MS } from "../model/chat/retention";

/**
 * Daily Staff LINE retention (5.15). Per organization, in bounded batches that
 * reschedule themselves: chat text older than 30 days, routing rows
 * (staffLineEvents, staffLineWork) and link attempts older than 30 days, the
 * text of unlinked bindings, reachability rows of a bot that is no longer
 * connected, and bindings whose membership ended by date (a page of active
 * bindings per run). Runs whether or not the staffLine entitlement is still
 * on, so turning it off never keeps text.
 *
 * Link attempts expire after 10 minutes, but work rows point at them and the
 * next attempt reads the one before it, so they live as long as work rows.
 * Reachability rows of the current bot are kept: one per LINE user, they
 * hold who blocked the bot.
 */

export const RETENTION_LIMITS = Object.freeze({
  organizationsPerPage: 25,
  /** Routing rows deleted per table per transaction (the tenant page cap). */
  routingBatch: 100,
});

/** Never later than 30 days ago, whatever a caller passes. */
const clampCutoff = (cutoff: number | undefined) =>
  Math.min(cutoff ?? Number.MAX_SAFE_INTEGER, Date.now() - CHAT_RETENTION_MS);

type Aged =
  | "chatMessages"
  | "staffLineEvents"
  | "staffLineWork"
  | "staffLineLinkAttempts";
const AGE_FIELD = {
  chatMessages: ["by_orgId_createdAt", "createdAt", CHAT_LIMITS.batch],
  staffLineEvents: [
    "by_orgId_receivedAt",
    "receivedAt",
    RETENTION_LIMITS.routingBatch,
  ],
  staffLineWork: [
    "by_orgId_receivedAt",
    "receivedAt",
    RETENTION_LIMITS.routingBatch,
  ],
  staffLineLinkAttempts: [
    "by_orgId_createdAt",
    "createdAt",
    RETENTION_LIMITS.routingBatch,
  ],
} as const;

/** Delete one batch older than `cutoff`; true when the batch was full. */
async function deleteOlder(tdb: Tdb, table: Aged, cutoff: number) {
  const [index, field, batch] = AGE_FIELD[table];
  const rows = await tdb
    .byIndex<Doc<Aged>>(table, index, [], {
      field,
      upper: { value: cutoff, inclusive: false },
    })
    .take(batch);
  for (const row of rows) await tdb.delete(table, row._id);
  return rows.length === batch;
}

/** Delete one batch of reachability rows of a bot that is gone. */
async function deleteOrphanedReachability(tdb: Tdb) {
  const batch = RETENTION_LIMITS.routingBatch;
  const current = (await connectionOf(tdb))?._id;
  const field = "connectionId";
  // Every connection but the current one: below it, then above it.
  const ranges = current
    ? [
        { field, upper: { value: current, inclusive: false } },
        { field, lower: { value: current, inclusive: false } },
      ]
    : [undefined];
  let full = false;
  for (const range of ranges) {
    const rows = await tdb
      .byIndex<Doc<"staffLineReachability">>(
        "staffLineReachability",
        "by_orgId_connectionId_lineUserId",
        [],
        range,
      )
      .take(batch);
    for (const row of rows) await tdb.delete("staffLineReachability", row._id);
    if (rows.length === batch) full = true;
  }
  return full;
}

/**
 * Unlink members whose membership ended by date (no Clerk event comes), one
 * page of active bindings; returns the cursor of the next page, if any.
 */
async function unlinkEnded(tdb: Tdb, now: number, cursor?: string) {
  let unlinked = 0;
  const page = await activeBindingPage(tdb, cursor);
  for (const binding of page.page) {
    const member = await tdb.get<Doc<"memberships">>(
      "memberships",
      binding.membershipId,
    );
    if (member && membershipEffective(member, now)) continue;
    await revokeBinding(tdb, binding, "MEMBERSHIP_ENDED", now);
    unlinked++;
  }
  return { unlinked, next: page.isDone ? undefined : page.continueCursor };
}

export const dispatch = internalMutation({
  args: { cursor: v.optional(v.string()), cutoff: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const cutoff = clampCutoff(args.cutoff);
    // Organizations are the global catalogue; tenant rows are only visited
    // by the per-organization run, never by a cross-tenant range.
    const page = await ctx.db.query("organizations").paginate({
      numItems: RETENTION_LIMITS.organizationsPerPage,
      cursor: args.cursor ?? null,
    });
    for (const organization of page.page)
      await ctx.scheduler.runAfter(0, internal.chat.retention.runOrg, {
        orgId: organization._id,
        cutoff,
        sweepMembers: true,
      });
    if (!page.isDone)
      await ctx.scheduler.runAfter(1000, internal.chat.retention.dispatch, {
        cutoff,
        cursor: page.continueCursor,
      });
    return null;
  },
});

export const runOrg = internalMutation({
  args: {
    orgId: v.id("organizations"),
    cutoff: v.number(),
    sweepMembers: v.boolean(),
    /** The next page of active bindings to check, while sweeping members. */
    memberCursor: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if ((await ctx.db.get("organizations", args.orgId)) === null) return null;
    const tdb = tenantWriter(ctx.db, args.orgId);
    const cutoff = clampCutoff(args.cutoff);
    const { unlinked, next } = args.sweepMembers
      ? await unlinkEnded(tdb, Date.now(), args.memberCursor)
      : { unlinked: 0, next: undefined };
    let more = next !== undefined;
    for (const table of Object.keys(AGE_FIELD) as Aged[])
      if (await deleteOlder(tdb, table, cutoff)) more = true;
    if (await deleteOrphanedReachability(tdb)) more = true;
    if (await purgeUnlinkedChat(tdb)) more = true;
    // Ended memberships change menus.
    if (unlinked > 0) await kickMenuSync(ctx.scheduler, tdb);
    if (more)
      await ctx.scheduler.runAfter(0, internal.chat.retention.runOrg, {
        orgId: args.orgId,
        cutoff,
        sweepMembers: next !== undefined,
        ...(next !== undefined ? { memberCursor: next } : {}),
      });
    return null;
  },
});

/** Deletes unlinked members' text right after an unlink (kickChatPurge). */
export const purgeUnlinked = internalMutation({
  args: { orgId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const orgId = ctx.db.normalizeId("organizations", args.orgId);
    if (orgId === null || (await ctx.db.get("organizations", orgId)) === null)
      return null;
    if (await purgeUnlinkedChat(tenantWriter(ctx.db, orgId)))
      await ctx.scheduler.runAfter(0, internal.chat.retention.purgeUnlinked, {
        orgId,
      });
    return null;
  },
});
