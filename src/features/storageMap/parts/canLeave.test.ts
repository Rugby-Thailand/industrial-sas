import { describe, expect, it } from "vitest";
import type { PlaceState } from "../../../../convex/model/stock/board";
import type { BoardStock } from "../data/boardStock";
import { canFill, whatCanLeave } from "./canLeave";

const TODAY = "2027-01-10";
const seat = (id: string, l: number, pallet: object = {}) => ({
  c: 0,
  l,
  state: "stored",
  pallet: {
    id,
    code: id,
    productId: "film",
    lot: "",
    pieces: 40,
    w: 1_100,
    d: 1_000,
    h: 1_400,
    since: 0,
    rev: 1,
    ...pallet,
  },
});
const at = (code: string, seats: object[], over: object = {}) =>
  ({
    place: { id: code, code, load: { high: 3 } },
    settings: {},
    counting: false,
    seats,
    ...over,
  }) as unknown as PlaceState;

describe("what can leave", () => {
  it("counts what can leave, and why the rest stays", () => {
    const can = whatCanLeave(
      [
        // The one on hold keeps the one below it.
        at("A1", [seat("1", 0), seat("2", 1, { hold: "WET" })]),
        at("A2", [seat("3", 0), seat("4", 1)]),
        at("A3", [seat("5", 0, { shipmentId: "s2" })]),
        at("A4", [seat("6", 0, { expires: "2027-01-09" })]),
        at("A5", [seat("7", 0)], { counting: true }),
        at("A6", [seat("8", 0, { productId: "tea" })]),
      ],
      { productId: "film", today: TODAY, taken: new Set(["4"]) },
    );
    expect(can).toMatchObject({ pallets: 1, pieces: 40 });
    expect(Object.fromEntries(can.stay)).toEqual({
      UNDER: 1,
      ON_HOLD: 1,
      BOOKED: 1,
      EXPIRED: 1,
      COUNTING: 1,
    });
  });
});

describe("a pallet that still goes to a machine", () => {
  const places = () => [at("A1", [seat("1", 0, { next: "CUT" })])];
  const request = { productId: "film", today: TODAY };

  it("stays for a customer, and says why", () => {
    const can = whatCanLeave(places(), { ...request, unfinished: ["CUT"] });
    expect(can.pallets).toBe(0);
    expect(Object.fromEntries(can.stay)).toEqual({ UNFINISHED: 1 });
    expect(whatCanLeave(places(), request).pallets).toBe(1);
  });

  it("is not offered to a shipment to a customer", () => {
    const short = {
      id: "s1",
      short: [{ product: { productId: "film" }, unit: "PALLETS" as const }],
      parts: [],
    };
    const stock = { places: places(), loose: [] };
    expect(canFill(stock, short, TODAY, ["CUT"])).toBe(false);
    expect(canFill(stock, short, TODAY)).toBe(true);
  });
});

const stockOf = (...places: PlaceState[]) => ({ places, loose: [] });

describe("adding what came in to a shipment", () => {
  const short = (
    unit: "PALLETS" | "PIECES" = "PALLETS",
    over: object = {},
  ) => ({
    id: "s1",
    short: [{ product: { productId: "film" }, unit }],
    parts: [],
    ...over,
  });

  it.each([
    ["another pallet is free", [seat("1", 0)], true],
    ["it is on hold", [seat("1", 0, { hold: "WET" })], false],
    ["another shipment has it", [seat("1", 0, { shipmentId: "s2" })], false],
    // Its own pallets are in it already.
    ["the shipment has it", [seat("1", 0, { shipmentId: "s1" })], false],
    ["it is another product", [seat("1", 0, { productId: "tea" })], false],
    ["nothing is here", [], false],
  ])("when %s", (_, seats, expected) => {
    expect(canFill(stockOf(at("A1", seats)), short(), TODAY)).toBe(expected);
  });

  it("offers nothing to a shipment that has everything", () => {
    const full = short("PALLETS", { short: [] });
    expect(canFill(stockOf(at("A1", [seat("1", 0)])), full, TODAY)).toBe(false);
  });

  it("takes the rest of a pallet that leaves only in part", () => {
    const own = stockOf(at("A1", [seat("1", 0, { shipmentId: "s1" })]));
    const parts = { parts: ["film"] };
    expect(canFill(own, short("PIECES", parts), TODAY)).toBe(true);
    // Whole pallets are asked for: the rest of one does not help.
    expect(canFill(own, short("PALLETS", parts), TODAY)).toBe(false);
  });

  it("sees what was scanned to a whole area", () => {
    const loose = (pallet: object) =>
      ({ places: [], loose: [seat("1", 0, pallet)] }) as unknown as BoardStock;
    expect(canFill(loose({}), short(), TODAY)).toBe(true);
    for (const pallet of [
      { hold: "WET" },
      { shipmentId: "s1" },
      { shipmentId: "s2" },
      { productId: "tea" },
      { expires: "2027-01-09" },
    ])
      expect(canFill(loose(pallet), short(), TODAY)).toBe(false);
  });
});
