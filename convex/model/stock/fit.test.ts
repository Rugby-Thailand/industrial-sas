import { describe, expect, it } from "vitest";

import { loadOfRow } from "../storageMap/rows";
import type {
  BoardPallet,
  BoardPlace,
  PlaceState,
  SeatedPallet,
} from "./board";
import {
  clashOf,
  fitOf,
  freeSeats,
  reseated,
  roomFor,
  roomIn,
  seatOrigin,
  seatsFor,
} from "./fit";

const place = (over: Partial<BoardPlace> = {}): BoardPlace => ({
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
  load: { w: 1100, d: 1000, h: 1050, high: 2 },
  condition: "",
  ...over,
});
const pallet = (n: number, over: Partial<BoardPallet> = {}): BoardPallet => ({
  id: `pallet${n}`,
  code: `P-${n}`,
  productId: "product",
  lot: "",
  pieces: 10,
  w: 1100,
  d: 1000,
  h: 1000,
  since: 0,
  rev: 0,
  ...over,
});
const at = (
  n: number,
  c: number,
  l: number,
  over: Partial<SeatedPallet> = {},
): SeatedPallet => ({ pallet: pallet(n), c, l, state: "stored", ...over });
const state = (
  seats: readonly SeatedPallet[] = [],
  over: Partial<PlaceState> = {},
): PlaceState => ({ place: place(), settings: {}, seats, ...over });
const free = (s: PlaceState) => freeSeats(s).map(({ c, l }) => `${c}.${l}`);
const anything = () => "";

describe("what fits in a place", () => {
  it("turns the pallet when that holds more", () => {
    const narrow = place({ w: 2200, d: 1200 });
    expect(fitOf(narrow)).toMatchObject({ cols: 2, rows: 1, pw: 1000 });
    expect(roomFor(fitOf(place()))).toBe(8);
  });

  it("never stacks higher than the place, and never in a rack", () => {
    expect(
      fitOf(place({ load: { w: 1100, d: 1000, h: 1050, high: 9 } })).up,
    ).toBe(3);
    expect(
      fitOf(place({ load: { w: 1100, d: 1000, h: 1050, high: 0 } })).up,
    ).toBe(3);
    expect(fitOf(place({ rack: true })).up).toBe(1);
  });

  it("keeps the plan's rows until somebody sets another pallet size", () => {
    const area = place({
      w: 4320,
      d: 5500,
      load: { w: 1200, d: 1000, h: 2200, high: 1, grid: [3, 3] },
    });
    expect(roomFor(fitOf(area))).toBe(9);
    expect(roomFor(fitOf(area, { high: 1 }))).toBe(9);
    expect(fitOf(area, { pw: 1200, pd: 1000 })).toMatchObject({
      cols: 4,
      rows: 4,
    });
  });

  it("puts every position inside the place", () => {
    const p = place();
    const fit = fitOf(p);
    for (let c = 0; c < fit.cols * fit.rows; c++) {
      const { x, y } = seatOrigin(p, fit, c);
      expect(x + fit.pw).toBeLessThanOrEqual(p.w);
      expect(y + fit.pd).toBeLessThanOrEqual(p.d);
    }
  });
});

describe("the box of a pallet that is not as wide as planned", () => {
  it("stays on its own position and inside the place", () => {
    // The widest that may go there: 70 mm more than planned.
    const p = place({ w: 2340, d: 1100 });
    const fit = fitOf(p);
    const size = { w: 1170, d: 1070 };
    expect(
      roomIn(state([], { place: p }), [pallet(9, size)], anything),
    ).toEqual({ free: 4 });
    const [first, second] = [0, 1].map((c) => seatOrigin(p, fit, c, size));
    expect(first!.x).toBeGreaterThanOrEqual(0);
    expect(first!.x + size.w).toBeLessThanOrEqual(second!.x);
    expect(second!.x + size.w).toBeLessThanOrEqual(p.w);
    expect(first!.y + size.d).toBeLessThanOrEqual(p.d);
  });
});

describe("free positions", () => {
  it("fills the floor before the second level", () => {
    expect(free(state([at(1, 0, 0)]))).toEqual([
      "1.0",
      "2.0",
      "3.0",
      "0.1",
      "1.1",
      "2.1",
      "3.1",
    ]);
  });

  it("puts nothing on a pallet that is not there yet or is about to leave", () => {
    const seats = [
      at(1, 0, 0, { state: "reserved" }),
      at(2, 1, 0, { state: "target" }),
      at(3, 2, 0, { move: "planned" }),
    ];
    expect(free(state(seats))).toEqual(["3.0", "3.1"]);
  });

  it("offers every empty board of a shelf", () => {
    const shelf = place({ use: "shelf" });
    expect(free({ place: shelf, settings: {}, seats: [at(1, 0, 1)] })).toEqual([
      "0.0",
      "1.0",
      "2.0",
      "3.0",
      "1.1",
      "2.1",
      "3.1",
    ]);
  });
});

describe("why a place refuses a pallet", () => {
  const code = (s: PlaceState, pallets = [pallet(9)], conditionOf = anything) =>
    roomIn(s, pallets, conditionOf).refusal?.code;

  it.each([
    ["CLOSED", state([], { settings: { closed: "Floor repair" } })],
    ["COUNTING", state([], { counting: true })],
    ["STAGING_ONLY", state([], { place: place({ use: "out" }) })],
    ["TOO_SMALL", state([], { place: place({ w: 900, d: 900 }) })],
    [
      "FULL",
      state(
        [0, 1, 2, 3].flatMap((c) => [at(c * 2, c, 0), at(c * 2 + 1, c, 1)]),
      ),
    ],
  ] as const)("%s", (expected, s) => expect(code(s)).toBe(expected));

  it("looks at the pallets too", () => {
    expect(code(state([at(9, 0, 0)]))).toBe("ALREADY_HERE");
    expect(code(state(), [pallet(9, { h: null })])).toBe("NOT_MEASURED");
    expect(code(state(), [pallet(9, { w: 1400 })])).toBe("PALLET_TOO_WIDE");
    expect(code(state(), [pallet(9, { h: 1700 })])).toBe("PALLET_TOO_HIGH");
    expect(code(state(), [pallet(9, { w: 1000, d: 1100 })])).toBeUndefined();
  });

  it("takes the common pallet where the plan names no size", () => {
    // Places from before layouts were code have no load of their own.
    const old = state([], {
      place: place({ w: 1303, d: 1183, load: loadOfRow(undefined) }),
    });
    const common = pallet(9, { w: 1000, d: 1200, h: 980 });
    expect(roomIn(old, [common], anything)).toEqual({ free: 2 });
  });

  it("minds storage conditions only when both are known", () => {
    const cool = state([], { place: place({ condition: "COOL" }) });
    expect(code(cool, [pallet(9)], () => "DRY")).toBe("CONDITION");
    expect(code(cool, [pallet(9)], () => "")).toBeUndefined();
    expect(code(state(), [pallet(9)], () => "DRY")).toBeUndefined();
  });

  it("counts the room", () => {
    expect(roomIn(state([at(1, 0, 0)]), [pallet(9)], anything).free).toBe(7);
  });
});

describe("changing the size of a place that holds pallets", () => {
  it("says what stands in the way", () => {
    const p = place();
    const seats = [at(1, 0, 0), at(2, 0, 1), at(3, 1, 0)];
    expect(clashOf(p, seats, fitOf(p))).toBeNull();
    expect(clashOf(p, seats, fitOf(p, { high: 1 }))?.code).toBe(
      "STACKS_TOO_HIGH",
    );
    expect(clashOf(p, seats, fitOf(p, { pw: 2000, pd: 2000 }))?.code).toBe(
      "TOO_MANY_STACKS",
    );
    expect(
      clashOf(p, [at(1, 0, 0, { pallet: pallet(1, { h: 1700 }) })], fitOf(p))
        ?.code,
    ).toBe("PALLET_TOO_HIGH");
  });

  it("moves stacks to positions that still exist", () => {
    const smaller = fitOf(place(), { pw: 2300, pd: 1000 });
    expect([
      ...reseated(
        [at(1, 3, 0), at(2, 3, 1), at(3, 1, 0)],
        fitOf(place()),
        smaller,
      ),
    ]).toEqual([
      [1, 0],
      [3, 1],
    ]);
  });

  it("leaves a stack where it stands when the place gets wider", () => {
    // Two in a row become three: the back row starts at another number.
    const wider = place({ w: 3700 });
    const seats = [at(1, 0, 0), at(2, 2, 0), at(3, 3, 0)];
    const next = reseated(seats, fitOf(place()), fitOf(wider));
    expect([...next]).toEqual([
      [2, 3],
      [3, 4],
    ]);
  });
});

describe("positions of pallets the map did not place", () => {
  it("finds the nearest column and stacks what stands on it", () => {
    const p = place();
    const fit = fitOf(p);
    const near = seatOrigin(p, fit, 3);
    const seats = seatsFor(p, fit, [
      { key: "new", slot: { c: 0, l: 0 } },
      { key: "old", x: near.x + 20, y: near.y - 10, z: 0 },
      { key: "top", x: near.x, y: near.y, z: 1000, on: "old" },
      { key: "unknown" },
    ]);
    expect(Object.fromEntries(seats)).toEqual({
      new: { c: 0, l: 0 },
      old: { c: 3, l: 0 },
      top: { c: 3, l: 1 },
      unknown: { c: 1, l: 0 },
    });
  });

  it("still lists more pallets than the plan has room for", () => {
    const p = place({ w: 1200, d: 1100, h: 1200 });
    const seats = seatsFor(p, fitOf(p), [
      { key: "a" },
      { key: "b" },
      { key: "c" },
    ]);
    expect(
      new Set([...seats.values()].map(({ c, l }) => `${c}.${l}`)).size,
    ).toBe(3);
  });
});
