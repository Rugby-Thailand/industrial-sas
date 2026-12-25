import { describe, expect, it } from "vitest";
import type { StockMinimums, StockUnplaced } from "@/lib/convex/stockApi";
import type { BoardStock } from "./boardStock";
import { lowStock } from "./useLow";

const pallet = (id: string, productId: string, pieces = 100) => ({
  id,
  productId,
  pieces,
});
const stockOf = (...pallets: ReturnType<typeof pallet>[]) =>
  ({
    pallets: new Map(pallets.map((one) => [one.id, { pallet: one }])),
    loose: [],
  }) as unknown as BoardStock;
const unplaced = (over: object = {}) =>
  ({
    waiting: [],
    missing: [],
    countedElsewhere: [],
    truncated: false,
    ...over,
  }) as unknown as StockUnplaced;
const minimums = (...items: [productId: string, least: number][]) =>
  ({
    items: items.map(([productId, least]) => ({
      product: { productId },
      least,
      orderUpTo: null,
      coming: 0,
      perPallet: 100,
    })),
    more: false,
  }) as unknown as StockMinimums;

describe("what runs low", () => {
  it("counts what stands here and what waits, the shortest first", () => {
    const { items } = lowStock(
      minimums(["film", 400], ["tea", 1_000], ["salt", 100]),
      stockOf(pallet("1", "film"), pallet("2", "tea"), pallet("3", "salt")),
      unplaced({ waiting: [pallet("4", "film")] }),
    );
    expect(items.map(({ product, here }) => [product.productId, here])).toEqual(
      [
        ["tea", 100],
        ["film", 200],
      ],
    );
    expect(items[1]!.wanted).toEqual({ pieces: 600, pallets: 6 });
  });

  it("counts what was scanned to a whole area", () => {
    const stock = {
      ...stockOf(pallet("1", "film")),
      loose: [{ pallet: pallet("2", "film", 40), state: "stored" }],
    } as unknown as BoardStock;
    expect(lowStock(minimums(["film", 400]), stock, unplaced())).toMatchObject({
      items: [{ here: 140 }],
    });
  });

  it("does not count what waits for no building in two of them", () => {
    const waiting = [pallet("1", "film"), pallet("2", "film")];
    const here = lowStock(
      minimums(["film", 400]),
      stockOf(),
      unplaced({ waiting, countedElsewhere: ["2"] }),
    );
    expect(here.items).toMatchObject([{ here: 100 }]);
  });

  it("says when it does not know everything that waits", () => {
    const { more } = lowStock(
      minimums(),
      stockOf(),
      unplaced({ truncated: true }),
    );
    expect(more).toBe(true);
  });
});
