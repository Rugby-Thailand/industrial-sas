import {
  countRefs,
  deliveryRefs,
  moveRefs,
  problemRefs,
  shipmentRefs,
  stockBoardRefs,
  stockProductRefs,
  transferRefs,
} from "@/lib/convex/stockApi";

const MOST_PROBLEMS = 100;

/** A type and not an interface: these are the arguments of queries. */
export type InBuilding = {
  readonly warehouseId: string;
  readonly buildingId: string;
};

/** The lists of "To do" that the map does not know itself. */
export const waitingQueries = (at: InBuilding, today: string) => ({
  shipments: { query: shipmentRefs.list, args: { ...at, today } },
  deliveries: { query: deliveryRefs.list, args: { ...at, today } },
  coming: { query: transferRefs.coming, args: at },
  keptApart: { query: deliveryRefs.keptApart, args: at },
  moves: { query: moveRefs.list, args: at },
  counts: { query: countRefs.open, args: at },
  problems: { query: problemRefs.list, args: { ...at, limit: MOST_PROBLEMS } },
  minimums: { query: stockProductRefs.minimums, args: at },
});

/** One live query per part, so a moved pallet sends one part again. */
export const stockQueries = (
  warehouseId: string,
  parts: readonly (readonly string[])[],
) =>
  Object.fromEntries(
    parts.map((zoneIds, i) => [
      `stock${i}`,
      {
        query: stockBoardRefs.stock,
        args: { warehouseId, zoneIds: [...zoneIds] },
      },
    ]),
  );

/** Everything the map of a building asks for, but for the stock itself. */
export const boardQueries = ({ warehouseId, buildingId }: InBuilding) => {
  const at = { warehouseId, buildingId };
  return {
    layout: { query: stockBoardRefs.layout, args: at },
    marks: { query: stockBoardRefs.marks, args: at },
    unplaced: { query: stockBoardRefs.unplaced, args: at },
    rules: { query: stockBoardRefs.rules, args: { warehouseId } },
    products: { query: stockBoardRefs.products, args: { warehouseId } },
  };
};
