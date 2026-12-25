/** Finds the papers of goods that already left or came in, by what they say. */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { buildingArgs, buildingOf, ofWarehouse } from "./shared";

/** The newest of each kind that are looked through, and how many are shown. */
const LOOKED_AT = 400;
const SHOWN = 30;
const STEP = 100;

type Sent = Doc<"stockDispatches">;
type Came = Doc<"stockReceipts">;
type Delivery = Doc<"stockDeliveries">;

/** The newest rows of an index that ends in a day or an instant. */
async function newest<Row extends Sent | Came | Delivery>(
  ctx: TenantFunctionContext,
  table: "stockDispatches" | "stockReceipts" | "stockDeliveries",
  index: string,
  equality: readonly { readonly field: string; readonly value: string }[],
  /** The last field of the index, and what a row has there. */
  field: string,
  valueOf: (row: Row) => string | number,
) {
  const rows = new Map<string, Row>();
  let last: Row | undefined;
  for (;;) {
    const step = await ctx.tenantDb
      .byIndex<Row>(
        table,
        index,
        equality,
        // Included: others can have the same day as the last one.
        last && { field, upper: { value: valueOf(last), inclusive: true } },
      )
      .take(STEP, "desc");
    const before = rows.size;
    for (const row of step) rows.set(row._id, row);
    last = step.at(-1);
    const all = step.length < STEP;
    if (all || rows.size === before || rows.size >= LOOKED_AT)
      return { rows: [...rows.values()], more: !all };
  }
}

/**
 * Shipments that left and deliveries that came, the newest first. `more`: there
 * are older ones that were not looked through, or more than are shown.
 */
export const find = queryWithOrg({
  args: {
    ...buildingArgs,
    /** In a number, a reference, a delivery note, a name, a pallet or a lot. */
    text: v.string(),
  },
  returns: v.any(),
  permissionCode: CODE.buildings.read,
  target: { table: "storageBuildings", id: (args) => args.buildingId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const text = args.text.trim().toLowerCase();
    if (!text || !(await buildingOf(ctx, args))) return null;
    const has = (...values: readonly (string | undefined)[]) =>
      values.some((value) => value?.toLowerCase().includes(text));
    const here = { field: "buildingId", value: args.buildingId };
    const [sent, came, done] = await Promise.all([
      newest<Sent>(
        ctx,
        "stockDispatches",
        "by_orgId_buildingId_sentAt",
        [here],
        "sentAt",
        ({ sentAt }) => sentAt,
      ),
      newest<Came>(
        ctx,
        "stockReceipts",
        "by_orgId_buildingId_receivedAt",
        [here],
        "receivedAt",
        ({ receivedAt }) => receivedAt,
      ),
      newest<Delivery>(
        ctx,
        "stockDeliveries",
        "by_orgId_buildingId_status_expectedOn",
        [here, { field: "status", value: "DONE" }],
        "expectedOn",
        ({ expectedOn }) => expectedOn,
      ),
    ]);
    const receipts = came.rows.filter(({ undoneAt }) => undoneAt === undefined);
    const deliveries = new Map<string, Delivery>(
      done.rows.map((row) => [row._id, row]),
    );
    const lastCame = new Map<string, number>();
    /** What came by a delivery that is still open is found here too. */
    const byNote = new Map<string, string | undefined>();
    for (const row of receipts) {
      const { deliveryId, deliveryNote, supplierName, receivedAt } = row;
      if (!lastCame.has(deliveryId)) lastCame.set(deliveryId, receivedAt);
      if (has(deliveryNote))
        byNote.set(deliveryId, byNote.get(deliveryId) ?? deliveryNote);
      else if (has(supplierName, ...row.lines.map(({ lot }) => lot)))
        byNote.set(deliveryId, byNote.get(deliveryId));
    }
    const wanted = new Set([
      ...byNote.keys(),
      ...done.rows
        .filter((row) => has(row.number, row.reference, row.supplierName))
        .map(({ _id }) => _id),
    ]);
    const items = [
      ...sent.rows
        .filter(
          (row) =>
            row.undoneAt === undefined &&
            has(
              row.number,
              row.reference,
              row.to?.name,
              ...row.pallets.flatMap(({ code, lot }) => [code, lot]),
            ),
        )
        .map((row) => ({
          kind: "sent" as "sent" | "came" | "closed",
          id: row._id as string,
          name: row.to?.name ?? row.number,
          paper: row.reference ?? row.number,
          at: row.sentAt,
        })),
      ...(
        await Promise.all(
          [...wanted].map(
            async (id) =>
              deliveries.get(id) ??
              (await ctx.tenantDb.get<Delivery>("stockDeliveries", id)),
          ),
        )
      ).flatMap((row) =>
        row
          ? [
              {
                // Closed without anything, or its goods came long ago.
                kind: lastCame.has(row._id)
                  ? ("came" as const)
                  : ("closed" as const),
                id: row._id as string,
                name: row.supplierName || row.number,
                paper: byNote.get(row._id) ?? row.reference ?? row.number,
                at: lastCame.get(row._id) ?? row.updatedAt,
              },
            ]
          : [],
      ),
    ].sort((a, b) => b.at - a.at);
    return {
      items: items.slice(0, SHOWN),
      more: items.length > SHOWN || sent.more || came.more || done.more,
    };
  },
});
