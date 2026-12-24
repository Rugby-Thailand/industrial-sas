import { describe, expect, it } from "vitest";

import type { BoardPallet, PlaceState, SeatedPallet } from "./board";
import { blockedBy, daysLeft, isExpired, stayReason } from "./leave";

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
describe("what may leave", () => {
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
