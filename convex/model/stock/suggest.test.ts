import { describe, expect, it } from "vitest";

import type {
  BoardPallet,
  BoardPlace,
  PlaceState,
  SeatedPallet,
} from "./board";
import {
  placeEveryPallet,
  roomsFor,
  startSize,
  suggestPlaces,
  tidyMoves,
} from "./suggest";

const pallet = (id: string, over: Partial<BoardPallet> = {}): BoardPallet => ({
  id,
  code: id,
  productId: "film",
  lot: "",
  pieces: 100,
  w: 1100,
  d: 1000,
  h: 1000,
  since: 0,
  rev: 0,
  ...over,
});
const seat = (
  id: string,
  c: number,
  l: number,
  over: Partial<BoardPallet> = {},
  more: Partial<SeatedPallet> = {},
): SeatedPallet => ({
  pallet: pallet(id, over),
  c,
  l,
  state: "stored",
  ...more,
});
/** Two positions, two high: four pallets. */
const place = (
  code: string,
  seats: readonly SeatedPallet[] = [],
  over: Partial<BoardPlace> = {},
  state: Partial<PlaceState> = {},
): PlaceState => ({
  place: {
    id: code,
    zoneId: code,
    positionId: code,
    code,
    group: "A",
    floor: 1,
    x: 0,
    y: 0,
    w: 2600,
    d: 1200,
    z: 0,
    h: 3200,
    level: 0,
    bay: "",
    load: { w: 1100, d: 1000, h: 1500, high: 2, grid: [2, 1] },
    condition: "",
    ...over,
  },
  settings: {},
  seats,
  ...state,
});
const conditionOf = (id: string) => (id === "label" ? "DRY" : "");
type Rule = Parameters<typeof suggestPlaces>[4];
const best = (
  states: readonly PlaceState[],
  pallets: readonly BoardPallet[],
  rule: Rule = "SAME",
) =>
  suggestPlaces(
    states,
    roomsFor(states, pallets, conditionOf),
    pallets,
    conditionOf,
    rule,
  );
const codes = (list: readonly { state: PlaceState }[]) =>
  list.map(({ state }) => state.place.code);

describe("the best places for pallets", () => {
  const states = [
    place("EMPTY"),
    place("OTHER", [seat("o", 0, 0, { productId: "tray" })]),
    place("SAME", [seat("s", 0, 0)]),
  ];

  it("follows the rule the warehouse picked", () => {
    expect(codes(best(states, [pallet("p")], "SAME"))[0]).toBe("SAME");
    expect(codes(best(states, [pallet("p")], "EMPTY"))[0]).toBe("EMPTY");
    // The same product wins between two that are part full.
    expect(codes(best(states, [pallet("p")], "FILL"))).toEqual([
      "SAME",
      "OTHER",
      "EMPTY",
    ]);
    expect(best(states, [pallet("p")]).map(({ why }) => why)).toEqual([
      "SAME_PRODUCT",
      "PART_FULL",
      "EMPTY",
    ]);
  });

  it("prefers room for all of them, and leaves out what is refused", () => {
    const three = ["1", "2", "3"].map((id) => pallet(id));
    const tight = place("TIGHT", [seat("a", 0, 0), seat("b", 0, 1)]);
    const closed = place("CLOSED", [], {}, { settings: { closed: "Wet" } });
    expect(
      best([tight, closed, place("EMPTY")], three).map((s) => [
        s.state.place.code,
        s.free,
      ]),
    ).toEqual([
      ["EMPTY", 4],
      ["TIGHT", 2],
    ]);
  });

  it("puts booked goods in the waiting area, and nothing else there", () => {
    const list = [...states, place("OUT", [], { use: "out" })];
    const booked = pallet("p", { shipmentId: "s1" });
    expect(best(list, [booked])[0]).toMatchObject({ why: "STAGING" });
    expect(codes(best(list, [pallet("p")]))).not.toContain("OUT");
  });

  it("warns about a place without conditions and spares the dry ones", () => {
    const dry = place("DRY", [], { condition: "DRY" });
    const list = [place("PLAIN"), dry];
    const label = pallet("p", { productId: "label" });
    expect(
      best(list, [label]).map((s) => [s.state.place.code, s.conditionUnset]),
    ).toEqual([
      ["DRY", false],
      ["PLAIN", true],
    ]);
    expect(codes(best([dry, place("PLAIN")], [pallet("p")]))).toEqual([
      "PLAIN",
      "DRY",
    ]);
  });

  it("asks nobody to look for goods that need an ordinary place", () => {
    const list = [place("PLAIN"), place("USUAL", [], { condition: "AMBIENT" })];
    const found = suggestPlaces(
      list,
      roomsFor(list, [pallet("p")], () => "AMBIENT"),
      [pallet("p")],
      () => "AMBIENT",
      "SAME",
    );
    expect(found.map((s) => [s.state.place.code, s.conditionUnset])).toEqual([
      ["PLAIN", false],
      ["USUAL", false],
    ]);
  });

  it("keeps the order of the plan when places are as good", () => {
    expect(codes(best([place("B"), place("A")], [pallet("p")]))).toEqual([
      "B",
      "A",
    ]);
  });
});

describe("a place for every pallet", () => {
  const many = (n: number, productId = "film") =>
    Array.from({ length: n }, (_, i) =>
      pallet(`${productId}${i}`, { productId }),
    );
  const groups = (states: PlaceState[], pallets: BoardPallet[]) =>
    placeEveryPallet(states, pallets, conditionOf, "SAME").map((group) => [
      group.productId,
      group.pallets.length,
      group.to?.state.place.code ?? null,
    ]);

  it("uses each place once and goes on with the next", () => {
    expect(
      groups(
        [place("A"), place("B"), place("C")],
        [...many(6), ...many(1, "tray")],
      ),
    ).toEqual([
      ["film", 4, "A"],
      ["film", 2, "B"],
      ["tray", 1, "C"],
    ]);
  });

  it("lists what no place can take, and skips what was not measured", () => {
    const raw = pallet("raw", { w: null, d: null, h: null });
    expect(groups([place("A")], [raw, ...many(5)])).toEqual([
      ["film", 4, "A"],
      ["film", 1, null],
    ]);
  });
});

describe("moves that free a place", () => {
  const tidy = (states: PlaceState[], rule: Rule = "SAME") =>
    tidyMoves(states, conditionOf, rule).map((move) => [
      move.from.place.code,
      move.to.place.code,
      move.pallets.map(({ id }) => id).join(),
      move.frees,
    ]);

  it("empties the smallest first, top of the stack first", () => {
    const big = place("BIG", [
      seat("x", 0, 0),
      seat("y", 0, 1),
      seat("z", 1, 0),
    ]);
    const pair = place("PAIR", [seat("a", 0, 0), seat("b", 0, 1)]);
    const one = place("ONE", [seat("c", 0, 0)]);
    expect(tidy([pair, big, one])).toEqual([["ONE", "BIG", "c", 4]]);
    expect(
      tidy([pair, place("ALSO", [seat("d", 0, 0), seat("e", 1, 0)])]),
    ).toEqual([["PAIR", "ALSO", "b,a", 4]]);
  });

  it("mixes products only when the warehouse allows it", () => {
    const states = [
      place("A", [seat("a", 0, 0)]),
      place("B", [seat("b", 0, 0, { productId: "tray" })]),
    ];
    expect(tidy(states)).toEqual([]);
    expect(tidy(states, "FILL")).toEqual([["A", "B", "a", 4]]);
  });

  it("leaves places alone that somebody works with", () => {
    const full = place("B", [seat("x", 0, 0), seat("y", 1, 0)]);
    const from = (
      pallet: Partial<BoardPallet>,
      more: Partial<SeatedPallet> = {},
      state: Partial<PlaceState> = {},
    ) => tidy([place("A", [seat("a", 0, 0, pallet, more)], {}, state), full]);
    expect(from({})).toHaveLength(1);
    expect(from({ hold: "DAMAGED" })).toEqual([]);
    expect(from({ shipmentId: "s1" })).toEqual([]);
    expect(from({}, { state: "reserved" })).toEqual([]);
    expect(from({}, { move: "planned" })).toEqual([]);
    expect(from({}, {}, { counting: true })).toEqual([]);
    expect(from({}, {}, { settings: { closed: "Wet" } })).toEqual([]);
  });

  it("does not fill a place twice", () => {
    const giver = (code: string) => place(code, [seat(code, 0, 0)]);
    const last = place("BIG", [
      seat("x", 0, 0),
      seat("y", 0, 1),
      seat("z", 1, 0),
    ]);
    // One position is left in BIG, so the second goes to the third.
    expect(tidy([giver("A"), giver("B"), giver("C"), last])).toEqual([
      ["A", "BIG", "A", 4],
      ["B", "C", "B", 4],
    ]);
  });
});

describe("the size a form starts with", () => {
  it("is the place's, then the product's, then a common one", () => {
    const target = place("A", [], {}, { settings: { pw: 1200, pd: 800 } });
    expect(startSize({ size: [900, 700, 500] }, target)).toEqual({
      w: 1200,
      d: 800,
    });
    expect(startSize({ size: [900, 700, 500] })).toEqual({ w: 900, d: 700 });
    expect(startSize({})).toEqual({ w: 1100, d: 1000 });
  });
});
