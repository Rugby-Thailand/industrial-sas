import { describe, expect, it } from "vitest";
import type { PlaceState } from "../../../../convex/model/stock/board";
import {
  changesOf,
  clashError,
  effectOf,
  formOf,
  planForm,
  withLimits,
} from "./limits";

const state = {
  place: {
    code: "A1",
    w: 2_500,
    d: 1_200,
    h: 3_200,
    load: { w: 1_100, d: 1_000, h: 1_500, high: 2 },
    condition: "DRY",
  },
  settings: { high: 1, closed: "Wet floor" },
  seats: [{ c: 0, l: 0, state: "stored", pallet: { code: "P-1", h: 1_400 } }],
} as unknown as PlaceState;

describe("the limits of a spot", () => {
  it("sends nothing while nothing changed", () => {
    expect(changesOf(state, formOf(state))).toEqual({});
  });
  it("sends null for the value of the plan", () => {
    const form = { ...formOf(state), ...planForm(state.place) };
    expect(changesOf(state, { ...form, open: true })).toEqual({
      stackHigh: null,
      closedReason: null,
    });
  });
  it("says which goods may stand here", () => {
    const form = formOf(state);
    expect(changesOf(state, { ...form, condition: "ANY" })).toEqual({
      condition: "ANY",
    });
    expect(withLimits(state.settings, { condition: "ANY" }).condition).toBe("");
    expect(withLimits({ condition: "" }, { condition: null }).condition).toBe(
      undefined,
    );
  });
  it("counts the room before and after", () => {
    expect(effectOf([state], { stackHigh: 2 })).toMatchObject({
      before: 2,
      room: 4,
      clashes: [],
    });
  });
  it("finds pallets that would not fit", () => {
    const { clashes } = effectOf([state], {
      palletHeightMm: 1_000,
      stackHigh: 3,
    });
    expect(clashError(clashes[0]!)).toEqual({
      code: "PALLET_TOO_HIGH",
      values: { place: "A1", pallet: "P-1", height: 1.4, level: 1.06 },
    });
    const wide = effectOf([state], { palletWidthMm: 3_000 }).clashes[0]!;
    expect(clashError(wide).code).toBe("TOO_MANY_STACKS");
  });
});
