import { describe, expect, it } from "vitest";
import type {
  BoardPallet,
  PlaceState,
  SeatedPallet,
} from "../../../../convex/model/stock/board";
import type { PlacedPallet } from "../data/boardStock";
import {
  batchGroups,
  countNoRoom,
  groupParts,
  pinsOf,
  stillFits,
  withAllAbove,
} from "./plan";
import { inParts } from "../parts/inParts";

const pallet = (id: string, over: Partial<BoardPallet> = {}): BoardPallet => ({
  id,
  code: id,
  productId: "film",
  lot: "",
  pieces: 1,
  w: 1_100,
  d: 1_000,
  h: 1_000,
  since: 0,
  rev: 0,
  ...over,
});
/** Room for four. */
const spot = (
  id: string,
  seats: readonly SeatedPallet[] = [],
  closed?: string,
): PlaceState => ({
  place: {
    id,
    zoneId: id,
    positionId: "",
    code: id,
    group: "A",
    floor: 1,
    x: 0,
    y: 0,
    w: 2_600,
    d: 1_200,
    z: 0,
    h: 3_000,
    level: 0,
    bay: "",
    load: { w: 1_100, d: 1_000, h: 1_500, high: 2 },
    condition: "",
  },
  settings: closed === undefined ? {} : { closed },
  seats,
});
const any = () => "";
const names = (groups: ReturnType<typeof batchGroups>) =>
  groups.map(({ pallets, to, byHand }) =>
    [to?.place.id ?? "-", ...pallets.map((one) => one.id), byHand && "own"]
      .filter(Boolean)
      .join(" "),
  );

describe("changes that are too large for one command", () => {
  it("are cut in parts, also inside a group", () => {
    expect(inParts([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(inParts([])).toEqual([]);
    const parts = groupParts(
      [
        { locationId: "A", palletIds: ["1", "2"] },
        { locationId: "B", palletIds: ["3", "4", "5"] },
      ],
      3,
    );
    expect(parts).toEqual([
      [
        { locationId: "A", palletIds: ["1", "2"] },
        { locationId: "B", palletIds: ["3"] },
      ],
      [{ locationId: "B", palletIds: ["4", "5"] }],
    ]);
  });
});

describe("a stack that moves", () => {
  const seat = (id: string, l: number, more: Partial<SeatedPallet> = {}) => ({
    pallet: pallet(id),
    c: 0,
    l,
    state: "stored" as const,
    ...more,
  });
  const placed = (seats: readonly SeatedPallet[]) => {
    const at = spot("A", seats);
    return new Map(
      seats.map((one): [string, PlacedPallet] => [
        one.pallet.id,
        { pallet: one.pallet, at, seat: one },
      ]),
    );
  };

  it("takes along what stands on it, from the top", () => {
    const pallets = placed([seat("low", 0), seat("mid", 1), seat("top", 2)]);
    expect(
      withAllAbove([pallets.get("mid")!], pallets)?.map((one) => one.pallet.id),
    ).toEqual(["top", "mid"]);
  });

  it("stays when the place above is kept for another pallet", () => {
    const pallets = placed([
      seat("low", 0),
      seat("new", 1, { state: "reserved" }),
    ]);
    expect(withAllAbove([pallets.get("low")!], pallets)).toBeNull();
  });
});

describe("a spot for every pallet", () => {
  const states = [spot("A"), spot("B"), spot("C")];
  const five = ["1", "2", "3", "4", "5"].map((id) => pallet(id));

  it("goes on at the next spot when one is full", () => {
    expect(names(batchGroups(states, five, any, "SAME", []))).toEqual([
      "A 1 2 3 4",
      "B 5",
    ]);
  });

  it("sends a group where somebody chose, and nobody else there", () => {
    const pins = [{ palletIds: new Set(["1", "2", "3", "4"]), placeId: "B" }];
    expect(names(batchGroups(states, five, any, "SAME", pins))).toEqual([
      "B 1 2 3 4 own",
      "A 5",
    ]);
  });

  it("leaves the other groups where they are", () => {
    const tea = pallet("9", { productId: "tea" });
    const goods = [five[0]!, tea];
    const before = batchGroups(states, goods, any, "SAME", []);
    expect(names(before)).toEqual(["A 1", "B 9"]);
    const own = { palletIds: new Set(["1"]), placeId: "C" };
    const pins = [own, ...pinsOf(before)];
    expect(names(batchGroups(states, goods, any, "SAME", pins))).toEqual([
      "C 1 own",
      "B 9",
    ]);
  });

  it("forgets a choice that has no room any more", () => {
    const pins = [{ palletIds: new Set(["1"]), placeId: "B" }];
    const closed = [spot("A"), spot("B", [], "Leak")];
    const groups = batchGroups(closed, [five[0]!], any, "SAME", pins);
    expect(names(groups)).toEqual(["A 1"]);
    const now = new Map([["A", spot("A", [], "Leak")]]);
    expect(stillFits(groups, now, any)).toBe(false);
    expect(stillFits(groups, new Map([["A", spot("A")]]), any)).toBe(true);
  });
});

it("counts why no spot can take them, in one order", () => {
  expect(
    countNoRoom([
      { free: 0, refusal: { code: "CLOSED", reason: "" } },
      { free: 0, refusal: { code: "PALLET_TOO_WIDE", pallet: "1" } },
      { free: 0, refusal: { code: "FULL" } },
      { free: 0, refusal: { code: "TOO_SMALL" } },
      { free: 0, refusal: { code: "NOT_MEASURED", pallet: "1" } },
      { free: 3 },
    ]),
  ).toEqual([
    { reason: "full", count: 1 },
    { reason: "closed", count: 1 },
    { reason: "small", count: 2 },
  ]);
});
