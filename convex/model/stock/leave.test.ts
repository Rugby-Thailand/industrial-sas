import { describe, expect, it } from "vitest";

import type { BoardPallet, PlaceState, SeatedPallet } from "./board";
import {
  blockedBy,
  daysLeft,
  isExpired,
  leavingFirst,
  stayReason,
} from "./leave";

const DAY = 86_400_000;
const TODAY = "2026-12-25";
const NOON = Date.parse(`${TODAY}T12:00:00Z`);

const at = (
  id: string,
  c: number,
  l: number,
  /** Days in stock. */
  days = 0,
  pallet: Partial<BoardPallet> = {},
  over: Partial<SeatedPallet> = {},
): SeatedPallet => ({
  c,
  l,
  state: "stored",
  pallet: {
    id,
    code: id,
    productId: "film",
    lot: "",
    pieces: 100,
    w: 1100,
    d: 1000,
    h: 1000,
    since: NOON - days * DAY,
    rev: 0,
    ...pallet,
  },
  ...over,
});
const place = (
  id: string,
  seats: readonly SeatedPallet[],
  over: Partial<PlaceState> = {},
  use?: "shelf",
): PlaceState => ({
  place: {
    id,
    zoneId: id,
    positionId: id,
    code: id,
    group: "A",
    floor: 1,
    x: 0,
    y: 0,
    w: 2600,
    d: 1200,
    z: 0,
    h: 5000,
    level: 0,
    bay: "",
    load: { w: 1100, d: 1000, h: 1500, high: 3 },
    condition: "",
    ...(use ? { use } : {}),
  },
  settings: {},
  seats,
  ...over,
});
const leaving = (
  states: readonly PlaceState[],
  count = 99,
  shipmentId?: string,
) =>
  leavingFirst(states, "film", count, { today: TODAY, shipmentId }).map(
    ({ pallet }) => pallet.id,
  );

describe("what leaves first", () => {
  it("goes by the best-before date, else by the day of arrival", () => {
    expect(
      leaving([
        place("A", [at("late", 0, 0, 90, { expires: "2027-03-01" })]),
        place("B", [at("soon", 0, 0, 2, { expires: "2027-01-10" })]),
      ]),
    ).toEqual(["soon", "late"]);
    expect(
      leaving([
        place("A", [at("new", 0, 0, 1), at("old", 1, 0, 40)]),
        place("B", [at("middle", 0, 0, 20)]),
      ]),
    ).toEqual(["old", "middle", "new"]);
  });

  it("keeps the order of the places for the same day", () => {
    expect(
      leaving(
        [
          place("A", [at("a1", 0, 0, 5), at("a2", 1, 0, 5)]),
          place("B", [at("b1", 0, 0, 5)]),
        ],
        2,
      ),
    ).toEqual(["a1", "a2"]);
  });

  it("takes only what is on top, then what was below it", () => {
    // The oldest stands at the bottom, under a newer one.
    const stack = [at("bottom", 0, 0, 90), at("top", 0, 1, 10)];
    const other = [at("other", 0, 0, 30)];
    expect(leaving([place("A", stack), place("B", other)])).toEqual([
      "other",
      "top",
      "bottom",
    ]);
    expect(leaving([place("A", stack), place("B", other)], 1)).toEqual([
      "other",
    ]);
    // Every board of a shelf can be reached.
    expect(leaving([place("S", stack, {}, "shelf")])).toEqual([
      "bottom",
      "top",
    ]);
  });

  it("leaves alone what may not go, and what is under it", () => {
    const top = (pallet: Partial<BoardPallet>, over = {}) =>
      place("A", [at("under", 0, 0, 9), at("top", 0, 1, 9, pallet, over)]);
    expect(leaving([top({ hold: "DAMAGED" })])).toEqual([]);
    expect(leaving([top({ expires: "2026-12-24" })])).toEqual([]);
    expect(leaving([top({}, { move: "planned" })])).toEqual([]);
    expect(leaving([top({ productId: "label" })])).toEqual([]);
    expect(leaving([top({ shipmentId: "s1" })])).toEqual([]);
    expect(leaving([top({ shipmentId: "s1" })], 9, "s1")).toEqual([
      "top",
      "under",
    ]);
    // Something is reserved or planned in the stack.
    expect(leaving([top({}, { state: "reserved" })])).toEqual([]);
    expect(leaving([top({}, { state: "target" })])).toEqual([]);
    expect(leaving([{ ...top({}), counting: true }])).toEqual([]);
    // A closed place takes nothing in, but its goods can leave.
    expect(leaving([{ ...top({}), settings: { closed: "Wet" } }])).toEqual([
      "top",
      "under",
    ]);
  });

  it("may still leave on its last day", () => {
    const pallet = { expires: TODAY };
    expect(isExpired(pallet, TODAY)).toBe(false);
    expect(isExpired(pallet, "2026-12-26")).toBe(true);
    expect(isExpired({}, TODAY)).toBe(false);
    expect(daysLeft(pallet, "2026-12-26")).toBe(-1);
    expect(daysLeft({ expires: "2027-01-01" }, TODAY)).toBe(7);
    expect(daysLeft({}, TODAY)).toBeNull();
  });

  it("says why a pallet stays", () => {
    const why = (seat: SeatedPallet, counting = false) =>
      stayReason(seat, counting, { today: TODAY });
    expect(why(at("a", 0, 0))).toBeNull();
    expect(why(at("a", 0, 0, 0, {}, { state: "reserved" }))).toBe("NOT_PLACED");
    expect(why(at("a", 0, 0, 0, {}, { move: "moving" }))).toBe("MOVING");
    expect(why(at("a", 0, 0), true)).toBe("COUNTING");
    expect(why(at("a", 0, 0, 0, { hold: "x" }))).toBe("ON_HOLD");
    expect(why(at("a", 0, 0, 0, { shipmentId: "s" }))).toBe("BOOKED");
    expect(why(at("a", 0, 0, 0, { expires: "2026-01-01" }))).toBe("EXPIRED");
  });
});

describe("what holds a pallet down", () => {
  const stack = (over: Partial<SeatedPallet> = {}) =>
    place("A", [at("a", 0, 0), at("b", 0, 1, 0, {}, over), at("c", 1, 0)]);
  const top = (state: PlaceState, taken: string[], planning = false) =>
    blockedBy([state], new Set(taken), planning)?.top.id;

  it("names the pallet on top that stays", () => {
    expect(top(stack(), ["a"])).toBe("b");
    expect(top(stack(), ["a", "b"])).toBeUndefined();
    expect(top(stack(), ["b", "c"])).toBeUndefined();
    const three = place("A", [at("a", 0, 0), at("b", 0, 1), at("c", 0, 2)]);
    expect(top(three, ["a", "b"])).toBe("c");
    expect(top(three, ["a", "c"])).toBe("b");
    expect(
      top(place("S", [at("a", 0, 0), at("b", 0, 1)], {}, "shelf"), ["a"]),
    ).toBeUndefined();
  });

  it("does not count what is not there, or not there any more", () => {
    expect(top(stack({ state: "reserved" }), ["a"])).toBeUndefined();
    expect(top(stack({ state: "target" }), ["a"])).toBeUndefined();
    expect(top(stack({ move: "moving" }), ["a"])).toBeUndefined();
    expect(top(stack({ move: "planned" }), ["a"])).toBe("b");
    expect(top(stack({ move: "planned" }), ["a"], true)).toBeUndefined();
  });
});
