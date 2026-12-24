/** Stock from a spreadsheet: checked row by row, then added in parts. */
import { v } from "convex/values";

import type { Infer } from "convex/values";

import { inventoryWriter } from "../lib/inventoryWriter";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import {
  MAX_IMPORT_PALLETS,
  MAX_IMPORT_ROWS,
  type ImportRow,
} from "../model/stock/importRows";
import { stockCommand } from "./command";
import { makePallets, rowChecker, type ReadyRow } from "./importingRows";
import { openPlaces } from "./places";
import { seating } from "./seating";
import {
  buildingArgs,
  buildingOf,
  ofWarehouse,
  refused,
  writeArgs,
} from "./shared";

/** A row as `readRows` of `model/stock/importRows.ts` gives it. */
const importRow = v.object({
  line: v.number(),
  /** Name or code. */
  product: v.string(),
  pieces: v.number(),
  pallets: v.number(),
  lot: v.optional(v.string()),
  expiresOn: v.optional(v.string()),
  place: v.optional(v.string()),
});
const rowOfArgs = ({
  lot = "",
  place = "",
  ...row
}: Infer<typeof importRow>): ImportRow => ({ ...row, lot, place });

/** What would happen with each row. Nothing changes. */
export const check = queryWithOrg({
  args: { ...buildingArgs, rows: v.array(importRow) },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: "finishedGoodsPallets" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const building = await buildingOf(ctx, args);
    if (!building) return null;
    const checkRow = rowChecker(
      ctx,
      args,
      building.name,
      openPlaces(ctx, args.warehouseId),
    );
    const items = [];
    for (const input of args.rows.slice(0, MAX_IMPORT_ROWS)) {
      const row = await checkRow(rowOfArgs(input));
      items.push(
        "problem" in row
          ? row
          : {
              line: row.line,
              productId: row.product.id,
              product: row.product.name,
              pieces: row.pieces,
              pallets: row.pallets,
              lot: row.lot,
              ...(row.expiresOn ? { expiresOn: row.expiresOn } : {}),
              /** Without one they wait for a place; `waits` says why. */
              ...(row.open ? { place: row.open.place.code } : {}),
              ...(row.waits ? { waits: row.waits } : {}),
            },
      );
    }
    return { items, more: args.rows.length > MAX_IMPORT_ROWS };
  },
});

/**
 * Adds the pallets of one part (`importParts`). Each part has its own request
 * id, so a part that is sent again is not made twice.
 */
export const run = mutationWithOrg({
  args: {
    ...writeArgs,
    buildingId: v.id("storageBuildings"),
    rows: v.array(importRow),
    /** False for the later parts, which the history then says. */
    first: v.boolean(),
  },
  returns: v.any(),
  permissionCode: CODE.stock.approveStock,
  target: { table: "finishedGoodsPallets" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.importing.run",
      "finishedGoodsPallets",
      async (ctx) => {
        const building = await buildingOf(ctx, args);
        if (!building) return refused("BUILDING_NOT_FOUND");
        if (!args.rows.length) return refused("NOTHING_TO_IMPORT");
        const count = args.rows.reduce((sum, { pallets }) => sum + pallets, 0);
        if (count > MAX_IMPORT_PALLETS)
          return refused("TOO_MANY_PALLETS", { most: MAX_IMPORT_PALLETS });
        const seats = seating(ctx, args.warehouseId);
        const checkRow = rowChecker(ctx, args, building.name, seats.places);
        const ready: ReadyRow[] = [];
        for (const input of args.rows) {
          const row = await checkRow(rowOfArgs(input));
          if ("problem" in row)
            return refused(
              row.problem.code,
              { ...row.problem.values, line: row.line },
              "rows",
            );
          ready.push(row);
        }
        const made = await makePallets(ctx, args, ready);
        for (const { row, pallets } of made)
          if (row.open) await seats.store(pallets, row.open);
        return {
          documentId: made[0]!.pallets[0]!._id,
          event: {
            buildingId: building._id,
            kind: "RECEIVED",
            key: args.first ? "counts.imported" : "counts.importedMore",
            values: { pallets: count },
            reason: "OPENING_STOCK",
          },
        };
      },
    ),
});
