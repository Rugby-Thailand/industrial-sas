import { describe, expect, it } from "vitest";

import type { BoardPlace, SeatedPallet } from "./board";
import {
  dueOf,
  expectedIn,
  joinReasons,
  marksOf,
  nextPart,
  roomForFound,
  splitReasons,
  toApprove,
  without,
} from "./counting";

const place = (use?: "shelf"): BoardPlace => ({
  id: "a",
  zoneId: "z",
  positionId: "p",
  code: "A01",
  group: "A",
  floor: 1,
  x: 0,
  y: 0,
  w: 2_600,
  d: 1_200,
  z: 0,
  h: 5_000,
  level: 0,
  bay: "",
  load: { w: 1_100, d: 1_000, h: 1_500, high: 3, grid: [2, 1] },
  condition: "",
  ...(use ? { use } : {}),
});
const seat = (
  id: string,
  c: number,
  l: number,
  more: Partial<SeatedPallet> = {},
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
    w: 1_100,
    d: 1_000,
    h: 1_000,
    since: 0,
    rev: 0,
  },
  ...more,
});
const state = (seats: SeatedPallet[], use?: "shelf") => ({
  place: place(use),
  settings: {},
  seats,
});

describe("places that are due", () => {
  it("takes places nobody counted, or not for long enough", () => {
    const { due } = dueOf(
      [
        { placeId: "never" },
        { placeId: "today", countedOn: "2026-12-25" },
        { placeId: "almost", countedOn: "2026-11-26" },
        { placeId: "due", countedOn: "2026-11-25" },
      ],
      "2026-12-25",
      30,
    );
    expect(due).toEqual([
      { placeId: "never", days: null },
      { placeId: "due", days: 30 },
    ]);
  });

  it("starts with the twelve that waited longest, never counted first", () => {
    const places = Array.from({ length: 14 }, (_, i) => ({
      placeId: `p${i}`,
      countedOn: `2026-10-${String(i + 1).padStart(2, "0")}`,
    }));
    const { longest } = dueOf(
      [...places.reverse(), { placeId: "never" }],
      "2026-12-25",
      30,
    );
    expect(longest).toHaveLength(12);
    expect(longest.map(({ placeId }) => placeId).slice(0, 3)).toEqual([
      "never",
      "p0",
      "p1",
    ]);
  });
});

describe("what should stand in a place", () => {
  it("leaves out kept places and pallets that are being carried", () => {
    const list = expectedIn(
      state([
        seat("below", 0, 0),
        seat("top", 0, 1),
        seat("beside", 1, 0),
        seat("carried", 1, 1, { move: "moving" }),
        seat("planned", 1, 2, { move: "planned" }),
        seat("kept", 0, 2, { state: "reserved" }),
        seat("coming", 0, 3, { state: "target" }),
      ]),
    );
    expect(list.map(({ id }) => id)).toEqual([
      "planned",
      "top",
      "below",
      "beside",
    ]);
  });

  it("works out the marks from what was scanned", () => {
    expect(marksOf(["a", "b"], ["b", "x", "x"])).toEqual({
      missing: ["a"],
      found: ["x"],
    });
    expect(marksOf([], [])).toEqual({ missing: [], found: [] });
  });
});

describe("room for pallets that were found", () => {
  const full = [0, 1].flatMap((c) =>
    [0, 1, 2].map((l) => seat(`${c}${l}`, c, l)),
  );
  it("counts the positions of the missing ones as free", () => {
    expect(roomForFound(state(full), [], 1)).toBe(false);
    expect(roomForFound(state(full), ["00"], 1)).toBe(true);
    expect(roomForFound(state(full), ["00"], 2)).toBe(false);
  });
  it("lets stacks come down, but not the boards of a shelf", () => {
    const levels = (use?: "shelf") =>
      without(state([seat("a", 0, 0), seat("b", 0, 1)], use), ["a"]).seats.map(
        ({ l }) => l,
      );
    expect(levels()).toEqual([0]);
    expect(levels("shelf")).toEqual([1]);
  });
});

describe("approving", () => {
  const line = (missing: number, found = 0, active = true) => ({
    missing: Array.from({ length: missing }, (_, i) => `m${i}`),
    found: Array.from({ length: found }, (_, i) => `f${i}`),
    active,
  });
  it("only looks at places with a difference that are still open", () => {
    expect(toApprove([line(0), line(1), line(1, 0, false)])).toHaveLength(1);
  });
  it("splits a large count at whole places", () => {
    const limits = { pallets: 60, places: 60 };
    expect(nextPart([line(30), line(30), line(1)], limits)).toHaveLength(2);
    expect(nextPart([line(0, 29), line(0, 29), line(1)], limits)).toHaveLength(
      2,
    );
    // One place alone is never refused here; marking it has the limit.
    expect(nextPart([line(60, 60)], limits)).toHaveLength(1);
  });
  it("keeps every reason once and leaves out the unknown ones", () => {
    expect(joinReasons(["USED_INSIDE", "NOT_KNOWN", "USED_INSIDE"])).toBe(
      "USED_INSIDE",
    );
    const both = joinReasons(["USED_INSIDE", "THROWN_AWAY"])!;
    expect(splitReasons(both)).toEqual(["THROWN_AWAY", "USED_INSIDE"]);
    expect(joinReasons(["NOT_KNOWN", undefined])).toBeUndefined();
    expect(splitReasons("wet, and torn")).toEqual(["wet, and torn"]);
  });
});
