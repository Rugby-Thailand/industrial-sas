import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import { createMutationTenantStorage } from "../lib/tenantStorage";

/**
 * Daily Customer LINE retention: signed-event ids and unsend tombstones
 * (`customerLineEvents`) older than 30 days, per organization in bounded
 * batches that reschedule themselves. They only stop a redelivered webhook
 * event from applying twice, and LINE redelivers for far less than 30 days;
 * a message that came back later still matches its question by message ID.
 * Questions, contacts and groups are business records and are never deleted
 * here.
 */

const DAY = 24 * 60 * 60 * 1000;

export const CUSTOMER_LINE_RETENTION = Object.freeze({
  eventsMs: 30 * DAY,
  organizationsPerPage: 25,
  /** Rows deleted per transaction (the tenant page cap). */
  batch: 100,
});

/** Never later than 30 days ago, whatever a caller passes. */
const clampCutoff = (cutoff: number | undefined) =>
  Math.min(
    cutoff ?? Number.MAX_SAFE_INTEGER,
    Date.now() - CUSTOMER_LINE_RETENTION.eventsMs,
  );

export const dispatch = internalMutation({
  args: { cursor: v.optional(v.string()), cutoff: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const cutoff = clampCutoff(args.cutoff);
    // Organizations are the global catalogue; tenant rows are only visited
    // by the per-organization run, never by a cross-tenant range.
    const page = await ctx.db.query("organizations").paginate({
      numItems: CUSTOMER_LINE_RETENTION.organizationsPerPage,
      cursor: args.cursor ?? null,
    });
    for (const organization of page.page)
      await ctx.scheduler.runAfter(0, internal.customerLine.retention.runOrg, {
        orgId: organization._id,
        cutoff,
      });
    if (!page.isDone)
      await ctx.scheduler.runAfter(
        1000,
        internal.customerLine.retention.dispatch,
        { cutoff, cursor: page.continueCursor },
      );
    return null;
  },
});

export const runOrg = internalMutation({
  args: { orgId: v.id("organizations"), cutoff: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    if ((await ctx.db.get("organizations", args.orgId)) === null) return null;
    const requestId = crypto.randomUUID();
    const tdb = createTenantDocumentAccess(
      { orgId: args.orgId, requestId },
      createMutationTenantStorage(ctx, requestId),
    );
    const cutoff = clampCutoff(args.cutoff);
    const { batch } = CUSTOMER_LINE_RETENTION;
    const rows = await tdb
      .byIndex<Doc<"customerLineEvents">>(
        "customerLineEvents",
        "by_orgId_receivedAt",
        [],
        { field: "receivedAt", upper: { value: cutoff, inclusive: false } },
      )
      .take(batch);
    for (const row of rows) await tdb.delete("customerLineEvents", row._id);
    if (rows.length === batch)
      await ctx.scheduler.runAfter(0, internal.customerLine.retention.runOrg, {
        orgId: args.orgId,
        cutoff,
      });
    return null;
  },
});
