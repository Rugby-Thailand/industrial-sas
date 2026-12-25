/**
 * The map of a building as the page puts it together, from the answers of the
 * server. What the page works out itself is tested on real rows with it.
 */
import { businessDate } from "../../convex/model/finishedGoods/dailyHistory";
import * as board from "../../convex/stock/board";
import * as products from "../../convex/stock/products";
import {
  boardAssembler,
  partsOf,
} from "../../src/features/storageMap/data/boardStock";
import type { StockUnplaced } from "../../src/lib/convex/stockApi";
import { lowStock } from "../../src/features/storageMap/data/useLow";
import { call, expectAllowed, type StockWorld } from "./stock-world";

/** The day of an instant for the organisation of the stock world. */
export const dayOf = (at = Date.now()) => businessDate("Asia/Bangkok", at);

const reader =
  (world: StockWorld, buildingId: string) =>
  async (fn: unknown, args: object = { buildingId }) =>
    expectAllowed(
      await call(world, fn, { warehouseId: world.warehouseId, ...args }),
    ) as never;

export async function boardOf(
  world: StockWorld,
  buildingId: string = world.buildingId,
) {
  const read = reader(world, buildingId);
  const layout = await read(board.layout);
  const marks = await read(board.marks);
  const parts: never[] = [];
  for (const zoneIds of partsOf(layout))
    parts.push(await read(board.stock, { zoneIds }));
  return {
    marks,
    stock: boardAssembler()(layout, parts, marks),
    unplaced: (await read(board.unplaced)) as StockUnplaced,
    rules: await read(board.rules, {}),
  };
}

/** What the page says runs low. */
export async function lowIn(world: StockWorld, buildingId?: string) {
  const minimums = await reader(
    world,
    buildingId ?? world.buildingId,
  )(products.minimums);
  const { stock, unplaced } = await boardOf(world, buildingId);
  return lowStock(minimums, stock, unplaced);
}
