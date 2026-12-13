import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { membershipEffective } from "../lib/accessAdministrators";
import { CHAT_LIMITS, purgeUnlinkedChat } from "../lib/chatMessages";
import { MEMBER_DIRECTORY_MAX } from "../lib/memberDirectory";
import {
  kickMenuSync,
  revokeBinding,
  tenantWriter,
  type Tdb,
} from "../lib/staffLineBindings";
import { CHAT_RETENTION_MS } from "../model/chat/retention";

/**
 * Daily Staff LINE retention (5.15). Per organization, in bounded batches that
 * reschedule themselves: chat text older than 30 days, routing rows
 * (staffLineEvents, staffLineWork) older than 30 days, the text of unlinked
 * bindings, and bindings whose membership ended by date. Runs whether or not
 * the staffLine entitlement is still on, so turning it off never keeps text.
 */

export const RETENTION_LIMITS = Object.freeze({
  organizationsPerPage: 25,
  /** Routing rows deleted per table per transaction (the tenant page cap). */
  routingBatch: 100,
});

/** Never later than 30 days ago, whatever a caller passes. */
const clampCutoff = (cutoff: number | undefined) =>
  Math.min(cutoff ?? Number.MAX_SAFE_INTEGER, Date.now() - CHAT_RETENTION_MS);

type Aged = "chatMessages" | "staffLineEvents" | "staffLineWork";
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

/** Unlink members whose membership ended by date (no Clerk event comes). */
async function unlinkEnded(tdb: Tdb, now: number) {
  let unlinked = 0;
  const active = await tdb
    .byIndex<Doc<"staffLineBindings">>("staffLineBindings", "by_orgId_state", [
      { field: "state", value: "active" },
    ])
    .all(MEMBER_DIRECTORY_MAX);
  for (const binding of active) {
    const member = await tdb.get<Doc<"memberships">>(
      "memberships",
      binding.membershipId,
    );
    if (member && membershipEffective(member, now)) continue;
    await revokeBinding(tdb, binding, "MEMBERSHIP_ENDED", now);
    unlinked++;
  }
  return unlinked;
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
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if ((await ctx.db.get("organizations", args.orgId)) === null) return null;
    const tdb = tenantWriter(ctx.db, args.orgId);
    const cutoff = clampCutoff(args.cutoff);
    const unlinked = args.sweepMembers ? await unlinkEnded(tdb, Date.now()) : 0;
    let more = false;
    for (const table of Object.keys(AGE_FIELD) as Aged[])
      if (await deleteOlder(tdb, table, cutoff)) more = true;
    if (await purgeUnlinkedChat(tdb)) more = true;
    // Ended memberships change menus.
    if (unlinked > 0) await kickMenuSync(ctx.scheduler, tdb);
    if (more)
      await ctx.scheduler.runAfter(0, internal.chat.retention.runOrg, {
        orgId: args.orgId,
        cutoff,
        sweepMembers: false,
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
