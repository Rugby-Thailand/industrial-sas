import { describe, expect, it } from "vitest";
import type { PlaceState } from "../../../../convex/model/stock/board";
import { movableAbove, pickAll, pickProblem, togglePicked } from "./picking";

const seat = (id: string, c: number, l: number, extra: object = {}) => ({
  c,
  l,
  state: "stored",
  pallet: { id, code: id, productId: "film" },
  ...extra,
});
const at = (seats: object[], extra: object = {}) =>
  ({ place: {}, settings: {}, seats, ...extra }) as unknown as PlaceState;
const stack = at([seat("low", 0, 0), seat("mid", 0, 1), seat("top", 0, 2)]);
const none: ReadonlySet<string> = new Set();

describe("ticking pallets", () => {
  it("takes a stack from the top", () => {
    expect(togglePicked(stack, "low", none)).toBe(none);
    expect(pickProblem(stack, stack.seats[0]!, none)).toMatchObject({
      code: "UNDER",
      pallet: { id: "top" },
    });
    const top = togglePicked(stack, "top", none);
    expect([...togglePicked(stack, "mid", top)]).toEqual(["top", "mid"]);
  });
  it("lets go of what is below when the top stays", () => {
    const all = pickAll(stack, none);
    expect(all.size).toBe(3);
    expect([...togglePicked(stack, "mid", all)]).toEqual(["top"]);
  });
  it("leaves what is reserved, moving or being counted", () => {
    const busy = at([
      seat("kept", 0, 0, { state: "reserved" }),
      seat("going", 1, 0, { move: "planned" }),
      seat("free", 2, 0),
    ]);
    expect([...pickAll(busy, none)]).toEqual(["free"]);
    expect(pickAll({ ...busy, counting: true }, none).size).toBe(0);
  });
  it("does not take a pallet from under a place that is kept", () => {
    const kept = at([
      seat("low", 0, 0),
      seat("new", 0, 1, { state: "target" }),
    ]);
    expect(pickAll(kept, none).size).toBe(0);
    expect(movableAbove(kept, kept.seats[0]!)).toEqual([]);
  });
  it("takes any board of a shelf", () => {
    const shelf = at([seat("low", 0, 0), seat("top", 0, 1)], {
      place: { use: "shelf" },
    });
    expect([...togglePicked(shelf, "low", none)]).toEqual(["low"]);
  });
});
