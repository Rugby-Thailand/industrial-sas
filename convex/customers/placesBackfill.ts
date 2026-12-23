/**
 * Gives every customer saved before sites and contacts existed its own site
 * and contact rows. Run once per deployment and let it chain to the end:
 * `npx convex run customers/placesBackfill:run '{"chain":true}'`.
 * With `"dryRun":true` it only counts the rows it would create.
 * Re-running is safe: a customer that already has a row is left alone. Until
 * it has run, reads fall back to the address and contact on the profile.
 */
import { v } from "convex/values";

import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import { materializePlaces } from "./places";

/** Customers read per transaction. */
const PAGE = 50;
const REQUEST_ID = "customer-places-backfill";

export const run = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    /** Schedule the next page until the table is done. */
    chain: v.optional(v.boolean()),
    /** Count the rows this would create, and write nothing. */
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    customers: v.number(),
    created: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("customers")
      .paginate({ cursor: args.cursor ?? null, numItems: PAGE });
    let created = 0;
    for (const customer of page.page) {
      if (!customer.deliveryAddress && !customer.contact) continue;
      const db = createTenantDocumentAccess(
        { orgId: customer.orgId, requestId: REQUEST_ID },
        createMutationTenantStorage(ctx, REQUEST_ID),
      );
      // Dated and signed as the profile was, not as today's run.
      created += await materializePlaces(
        db,
        customer,
        customer.updatedByUserId,
        customer.updatedAt,
        { dryRun: args.dryRun ?? false },
      );
    }
    if (args.chain && !page.isDone)
      await ctx.scheduler.runAfter(0, internal.customers.placesBackfill.run, {
        cursor: page.continueCursor,
        chain: true,
        ...(args.dryRun ? { dryRun: true } : {}),
      });
    return {
      customers: page.page.length,
      created,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
