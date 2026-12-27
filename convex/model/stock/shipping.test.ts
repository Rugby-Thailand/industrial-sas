import { describe, expect, it } from "vitest";

import type { BoardPallet, PlaceState, SeatedPallet } from "./board";
import {
  alsoUnloaded,
  blockedBy,
  isExpired,
  leaveOrder,
  linesWithout,
  pickFor,
  pickingOrder,
  shortOf,
} from "./shipping";

const today = "2026-12-25";
const dayOf = (at: number) =>
  new Date(Date.UTC(2026, 11, 25) - at * 86_400_000).toISOString().slice(0, 10);

/** `since` is in days ago here, see `dayOf`. */
const pallet = (id: string, over: Partial<BoardPallet> = {}): BoardPallet => ({
  id,
  code: id,
  productId: "film",
  lot: "",
  pieces: 100,
  w: 1100,
  d: 1000,
  h: 1000,
  since: 1,
  rev: 0,
  ...over,
});
const seat = (
  p: BoardPallet,
  c = 0,
  l = 0,
  over: Partial<SeatedPallet> = {},
): SeatedPallet => ({ pallet: p, c, l, state: "stored", ...over });
const place = (
  seats: SeatedPallet[],
  over: Partial<PlaceState> = {},
  use?: "shelf",
): PlaceState => ({
  place: {
    id: "l1",
    zoneId: "z1",
    positionId: "p1",
    code: "A-01",
    group: "A",
    floor: 1,
    x: 0,
    y: 0,
    w: 2500,
    d: 2300,
    z: 0,
    h: 3300,
    level: 0,
    bay: "",
    load: { w: 1100, d: 1000, h: 1050, high: 3 },
    condition: "",
    ...(use ? { use } : {}),
  },
  settings: {},
  seats,
  ...over,
});
const order = (places: PlaceState[], more = {}) =>
  leaveOrder(places, { productId: "film", today, dayOf, ...more }).map(
    (item) => item.seat.pallet.id,
  );

describe("what leaves first", () => {
  it("is the earlier date, else the earlier arrival", () => {
    const seats = [
      seat(pallet("new", { since: 2 }), 0),
      seat(pallet("old", { since: 30 }), 1),
      seat(pallet("dated", { since: 90, expires: "2026-12-26" }), 2),
    ];
    expect(order([place(seats)])).toEqual(["old", "new", "dated"]);
  });

  it("takes stacks from the top, and the next one below counts then", () => {
    const stack = place([
      seat(pallet("low", { since: 90 }), 0, 0),
      seat(pallet("top", { since: 5 }), 0, 1),
    ]);
    const other = place([seat(pallet("side", { since: 20 }))]);
    expect(order([stack, other])).toEqual(["side", "top", "low"]);
    expect(order([stack, other], { taken: new Set(["top"]) })).toEqual([
      "low",
      "side",
    ]);
  });

  it("leaves out what may not leave, and what stands below it", () => {
    const under = (over: Partial<BoardPallet>, s: Partial<SeatedPallet> = {}) =>
      order([
        place([seat(pallet("low"), 0, 0), seat(pallet("top", over), 0, 1, s)]),
      ]);
    expect(under({ hold: "WET" })).toEqual([]);
    expect(under({ expires: "2026-12-24" })).toEqual([]);
    expect(under({ expires: today })).toEqual(["top", "low"]);
    expect(under({ productId: "label" })).toEqual([]);
    expect(under({ shipmentId: "other" })).toEqual([]);
    expect(under({}, { move: "moving" })).toEqual([]);
    expect(under({}, { state: "reserved" })).toEqual([]);
    expect(order([place([seat(pallet("a"))], { counting: true })])).toEqual([]);
  });

  it("may use a shipment's own pallets again", () => {
    const own = [place([seat(pallet("a", { shipmentId: "s1" }))])];
    expect(order(own, { shipmentId: "s1" })).toEqual(["a"]);
    expect(order(own, { shipmentId: "s2" })).toEqual([]);
  });

  it("knows no stacks on a shelf", () => {
    const shelf = place(
      [
        seat(pallet("low", { since: 9 }), 0, 0),
        seat(pallet("top", { since: 1, hold: "WET" }), 0, 1),
      ],
      {},
      "shelf",
    );
    expect(order([shelf])).toEqual(["low"]);
  });
});

describe("pallets for a line", () => {
  const items = [100, 100, 100];
  const pick = (unit: "PIECES" | "PALLETS", quantity: number) =>
    pickFor({ unit, quantity }, items, (pieces) => pieces);

  it("takes whole pallets, then the pieces that are left", () => {
    expect(pick("PIECES", 130)).toEqual({
      picked: [{ item: 100 }, { item: 100, pieces: 30 }],
      short: 0,
    });
    expect(pick("PIECES", 200).picked).toHaveLength(2);
    expect(pick("PALLETS", 2)).toMatchObject({ short: 0 });
  });
  it("says what is short", () => {
    expect(pick("PIECES", 350)).toMatchObject({ short: 50 });
    expect(pick("PALLETS", 5)).toMatchObject({ short: 2 });
  });
  it("leaves out one that only goes whole and has more, and what is below it", () => {
    const order = ["a1:100:job", "b1:300:job", "b2:20", "c1:300", "d1:30"];
    const pickWhole = (quantity: number, items = order) =>
      pickFor(
        { unit: "PIECES", quantity },
        items,
        (item) => Number(item.split(":")[1]),
        {
          is: (item) => item.endsWith("job"),
          stack: (item) => item[0]!,
        },
      );
    expect(pickWhole(130)).toEqual({
      picked: [{ item: "a1:100:job" }, { item: "c1:300", pieces: 30 }],
      short: 0,
      tooMuch: "b1:300:job",
    });
    expect(pickWhole(400)).toEqual({
      picked: [{ item: "a1:100:job" }, { item: "b1:300:job" }],
      short: 0,
    });
    expect(pickWhole(130, order.slice(0, 3))).toMatchObject({
      short: 30,
      tooMuch: "b1:300:job",
    });
  });
  it("adds parts of pieces without rounding errors", () => {
    expect(
      pickFor({ unit: "PIECES", quantity: 0.3 }, [0.1, 0.2], (n) => n).short,
    ).toBe(0);
  });
});

describe("short shipments", () => {
  const film = (unit: "PIECES" | "PALLETS", quantity: number) => ({
    productId: "film",
    unit,
    quantity,
  });
  const booked = (pieces: number, byHand = false) => ({
    productId: "film",
    pieces,
    byHand,
  });

  it("does not count pallets picked by hand for a line", () => {
    expect(shortOf([film("PIECES", 130)], [booked(100)])).toEqual([
      film("PIECES", 30),
    ]);
    expect(shortOf([film("PALLETS", 1)], [booked(100, true)])).toEqual([
      film("PALLETS", 1),
    ]);
    expect(shortOf([film("PALLETS", 1)], [booked(100)])).toEqual([]);
  });

  it("keeps the line when a pallet drops out, or asks for less", () => {
    const lines = [film("PIECES", 130)];
    expect(linesWithout(lines, booked(100), "KEEP")).toEqual(lines);
    expect(linesWithout(lines, booked(100), "BLOCK")).toEqual([
      film("PIECES", 30),
    ]);
    expect(linesWithout([film("PALLETS", 1)], booked(9), "BLOCK")).toEqual([]);
  });

  it("asks for a hand-picked pallet again when short shipments are kept", () => {
    expect(linesWithout([], booked(100, true), "KEEP")).toEqual([
      film("PALLETS", 1),
    ]);
    expect(linesWithout([], booked(100, true), "BLOCK")).toEqual([]);
  });
});

describe("loading", () => {
  const stack = place([0, 1, 2].map((l) => seat(pallet(`p${l}`), 0, l)));

  it("names the pallet that has to be loaded first", () => {
    const [low] = stack.seats;
    expect(blockedBy(stack, low!, new Set())?.id).toBe("p1");
    expect(blockedBy(stack, low!, new Set(["p1"]))?.id).toBe("p2");
    expect(blockedBy(stack, low!, new Set(["p1", "p2"]))).toBeUndefined();
  });

  it("puts back what stands below as well", () => {
    expect(new Set(alsoUnloaded(stack, stack.seats[1]!))).toEqual(
      new Set(["p0", "p1"]),
    );
  });

  it("walks floor by floor and place by place, stacks from the top", () => {
    const stop = (floor: number, turn: number, l: number) => ({
      floor,
      turn,
      place: `${floor}${turn}`,
      c: 0,
      l,
    });
    expect(
      pickingOrder([
        stop(2, 1, 0),
        stop(1, 2, 0),
        stop(1, 1, 0),
        stop(1, 1, 1),
      ]),
    ).toEqual([stop(1, 1, 1), stop(1, 1, 0), stop(1, 2, 0), stop(2, 1, 0)]);
  });
});

it("expires the day after its date", () => {
  expect(isExpired({ expires: "2026-12-24" }, today)).toBe(true);
  expect(isExpired({ expires: today }, today)).toBe(false);
  expect(isExpired({}, today)).toBe(false);
});
