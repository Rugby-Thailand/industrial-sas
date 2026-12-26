/**
 * Once, then delete this file (docs/plans/remove-old-layout-code.md): deletes
 * the demo warehouse with everything that belongs to it.
 *
 *   npx convex run --prod onboarding/deleteWarehouse:run \
 *     '{"warehouseId":"…","code":"TG-DEMO"}'
 *
 * That only counts the rows. Add `"confirm": true` to delete them. The schema
 * says which tables belong to a warehouse, so none is forgotten. The audit log
 * stays: it says who did what, and nobody may rewrite that. Background jobs may
 * add a row in between; then it stops at the end and has to run again.
 */
import type { GenericDatabaseReader, GenericDataModel } from "convex/server";
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type QueryCtx,
} from "../_generated/server";
import { describeSchema } from "../lib/schemaPolicy";
import schema from "../schema";

const ROWS_PER_STEP = 200;
const MAX_COUNTED = 2_000;
const tables = describeSchema(schema).filter(
  ({ name, fieldNames }) =>
    name !== "auditEvents" && fieldNames.includes("warehouseId"),
);

/**
 * Its stock and its layout. A row anywhere else stops it before it deletes
 * anything: people, photos and costs need more than that.
 */
const goes = (table: string) =>
  /^(finishedGoods|storage|location|searchIndex|membershipWarehouses$)/.test(
    table,
  );

const which = { warehouseId: v.id("warehouses"), code: v.string() };

/** The warehouse, if it has this code and is not the only one in use. */
async function warehouseOf(
  ctx: QueryCtx,
  { warehouseId, code }: { warehouseId: Id<"warehouses">; code: string },
) {
  const warehouse = await ctx.db.get(warehouseId);
  if (warehouse?.code !== code) throw new Error(`This is not ${code}`);
  const others = await ctx.db
    .query("warehouses")
    .withIndex("by_orgId_status_code", (q) =>
      q.eq("orgId", warehouse.orgId).eq("status", "ACTIVE"),
    )
    .take(2);
  if (others.every(({ _id }) => _id === warehouseId))
    throw new Error("The organization has no other warehouse in use");
  return warehouse;
}

function rowsIn(
  ctx: QueryCtx,
  { _id, orgId }: Doc<"warehouses">,
  table: string,
  limit: number,
) {
  const facts = tables.find(({ name }) => name === table);
  if (!facts) throw new Error(`${table} does not belong to a warehouse`);
  const db = ctx.db as unknown as GenericDatabaseReader<GenericDataModel>;
  const index = facts.indexes.find(({ fields }) => fields[1] === "warehouseId");
  return (
    index
      ? db
          .query(table)
          .withIndex(index.name, (q) =>
            (q.eq("orgId", orgId) as typeof q).eq("warehouseId", _id),
          )
      : db
          .query(table)
          .withIndex(facts.indexes[0]!.name, (q) => q.eq("orgId", orgId))
          .filter((q) => q.eq(q.field("warehouseId"), _id))
  ).take(limit);
}

export const count = internalQuery({
  args: { ...which, table: v.string() },
  returns: v.number(),
  handler: async (ctx, args) =>
    (await rowsIn(ctx, await warehouseOf(ctx, args), args.table, MAX_COUNTED))
      .length,
});

/** Deletes the next rows of one table. Nobody can work there from here on. */
export const clear = internalMutation({
  args: { ...which, table: v.string() },
  returns: v.number(),
  handler: async (ctx, args) => {
    if (!goes(args.table)) throw new Error(`${args.table} is not deleted here`);
    const warehouse = await warehouseOf(ctx, args);
    if (warehouse.status === "ACTIVE")
      await ctx.db.patch(warehouse._id, { status: "INACTIVE" });
    const rows = await rowsIn(ctx, warehouse, args.table, ROWS_PER_STEP);
    for (const { _id } of rows) await ctx.db.delete(_id as Id<"locations">);
    return rows.length;
  },
});

export const finish = internalMutation({
  args: which,
  returns: v.null(),
  handler: async (ctx, args) => {
    const warehouse = await warehouseOf(ctx, args);
    for (const { name } of tables)
      if ((await rowsIn(ctx, warehouse, name, 1)).length)
        throw new Error(`${name} has new rows; run it again`);
    await ctx.db.delete(warehouse._id);
    return null;
  },
});

export const run = internalAction({
  args: { ...which, confirm: v.optional(v.boolean()) },
  returns: v.record(v.string(), v.number()),
  handler: async (ctx, { confirm, ...warehouse }) => {
    const self = internal.onboarding.deleteWarehouse;
    const found: Record<string, number> = {};
    for (const { name: table } of tables)
      if (
        !goes(table) &&
        (await ctx.runQuery(self.count, { ...warehouse, table }))
      )
        throw new Error(`${table} has rows of this warehouse`);
    for (const { name: table } of tables) {
      if (!goes(table)) continue;
      const args = { ...warehouse, table };
      let rows = 0;
      if (confirm)
        for (let n = 1; n; rows += n)
          n = await ctx.runMutation(self.clear, args);
      else rows = await ctx.runQuery(self.count, args);
      if (rows) found[table] = rows;
    }
    if (confirm) await ctx.runMutation(self.finish, warehouse);
    return found;
  },
});
