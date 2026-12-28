import { describe, expect, it } from "vitest";

import type { PlaceState, SeatedPallet } from "./board";
import { behind, nextSeats, soonerThan } from "./inFront";

const seat = (
  id: string,
  c: number,
  l: number,
  more: Partial<SeatedPallet> = {},
): SeatedPallet => ({
  pallet: {
    ...{ id, code: id, productId: "film", lot: "", pieces: 100 },
    ...{ w: 1100, d: 1000, h: 1000, since: 0, rev: 0 },
  },
  ...{ c, l, state: "stored", ...more },
});
/** Two lanes, three pallets deep, two high. Positions 0, 2 and 4 are a lane. */
const block = (
  seats: readonly SeatedPallet[],
  use?: PlaceState["place"]["use"],
): PlaceState => ({
  place: {
    ...{ id: "B", zoneId: "B", positionId: "B", code: "B", group: "A" },
    ...{ floor: 1, x: 0, y: 0, w: 2600, d: 3600, z: 0, h: 3200, level: 0 },
    ...{ bay: "", condition: "" },
    load: { w: 1100, d: 1000, h: 1500, high: 2, grid: [2, 3] },
    ...(use ? { use } : {}),
  },
  settings: {},
  seats,
});
const ids = (state: PlaceState, c: number, l = 0) =>
  behind(state, { c, l }).map(({ id }) => id);

describe("what stands behind a position", () => {
  it("is all of its lane, in any row and on any level", () => {
    const state = block([
      seat("back", 0, 0),
      seat("on it", 0, 1),
      seat("x", 1, 0),
    ]);
    expect(ids(state, 2)).toEqual(["back", "on it"]);
    expect(ids(state, 4, 1)).toEqual(["back", "on it"]);
    expect(ids(state, 3)).toEqual(["x"]);
  });

  it("is not one that is still to come or is about to go", () => {
    const state = block([
      seat("kept", 0, 0, { state: "reserved" }),
      seat("goes", 2, 0, { move: "planned" }),
      seat("here", 4, 0),
    ]);
    expect(ids(state, 4, 1)).toEqual(["here"]);
  });

  it("is on a shelf only what is on the same board", () => {
    const state = block([seat("low", 0, 0), seat("high", 2, 1)], "shelf");
    expect(ids(state, 4, 0)).toEqual(["low"]);
    expect(ids(state, 4, 1)).toEqual(["high"]);
  });
});

it("offers one position of each lane, in the order they are filled", () => {
  expect(nextSeats(block([seat("a", 0, 0)]))).toEqual([
    { c: 1, l: 0 },
    { c: 2, l: 0 },
  ]);
});

it("counts only what leaves on an earlier day", () => {
  expect(
    soonerThan("2026-12-30", [
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2027-01-02",
      undefined,
    ]),
  ).toBe(2);
});
