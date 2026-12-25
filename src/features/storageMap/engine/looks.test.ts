import { describe, expect, it } from "vitest";
import type {
  BoardPallet,
  PlaceState,
  SeatedPallet,
} from "../../../../convex/model/stock/board";
import {
  ageStep,
  daysInStock,
  daysLeft,
  expiryStep,
  fullnessStep,
  legendOf,
  lookOf,
  palletMatches,
  placeMatches,
  strongest,
  type LookRules,
} from "./looks";
import type { MapMode } from "./types";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 25);
const rules = (mode: MapMode, more: Partial<LookRules> = {}): LookRules => ({
  mode,
  now: NOW,
  today: "2026-12-25",
  fullPercent: 95,
  oldDays: 90,
  soonDays: 30,
  ...more,
});

let last = 0;
const seat = (
  pallet: Partial<BoardPallet> = {},
  state: SeatedPallet["state"] = "stored",
): SeatedPallet => ({
  pallet: {
    id: `p${++last}`,
    code: "P",
    productId: "x",
    lot: "A",
    pieces: 1,
    w: 1_100,
    d: 1_000,
    h: 1_200,
    since: NOW - DAY,
    rev: 1,
    ...pallet,
  },
  state,
  c: 0,
  l: 0,
});
/** Room for eight: two across, two deep, two high. */
const place = (
  seats: readonly SeatedPallet[] = [],
  more: Partial<PlaceState> = {},
): PlaceState => ({
  place: {
    id: "id",
    zoneId: "z",
    positionId: "p",
    code: "A-1",
    group: "A",
    floor: 1,
    x: 0,
    y: 0,
    z: 0,
    w: 2_500,
    d: 2_300,
    h: 3_000,
    level: 0,
    bay: "",
    load: { w: 1_100, d: 1_000, h: 1_400, high: 2 },
    condition: "",
  },
  settings: {},
  seats,
  ...more,
});

describe("steps", () => {
  it("sorts places by how full they are", () => {
    expect(
      [0, 0.1, 0.5, 0.84, 0.85, 0.94, 0.95, 1].map((s) => fullnessStep(s)),
    ).toEqual([0, 1, 2, 2, 3, 3, 4, 4]);
  });
  it("follows a lower setting for full", () => {
    expect([0.69, 0.7].map((share) => fullnessStep(share, 70))).toEqual([2, 4]);
  });
  it("counts age in thirds of the old setting", () => {
    expect(
      [0, 29, 30, 59, 60, 89, 90].map((days) => ageStep(days, 90)),
    ).toEqual([0, 0, 1, 1, 2, 2, 3]);
  });
  it("knows expired, soon, later and no date", () => {
    expect([-1, 0, 30, 31, null].map((left) => expiryStep(left, 30))).toEqual([
      3, 2, 2, 1, 0,
    ]);
  });
  it("counts days", () => {
    expect(daysInStock(NOW - 2.5 * DAY, NOW)).toBe(2);
    expect(daysInStock(NOW + DAY, NOW)).toBe(0);
    expect(daysLeft("2027-01-01", "2026-12-25")).toBe(7);
    expect(daysLeft(undefined, "2026-12-25")).toBeNull();
  });
  it("lets the strongest colour win", () => {
    expect(strongest(["age-0", "age-3", "age-1"])).toBe("age-3");
    expect(strongest(["stored", "hold"])).toBe("none");
  });
});

describe("lookOf", () => {
  it("counts stored, reserved and leaving pallets", () => {
    const look = lookOf(
      place([
        seat(),
        seat({ shipmentId: "s" }),
        seat({ hold: "Check", shipmentId: "s" }),
        seat({}, "reserved"),
        seat({}, "target"),
      ]),
      rules("stock"),
      { issue: true },
    );
    expect(look).toMatchObject({
      capacity: 8,
      stored: 3,
      planned: 2,
      waiting: 2,
      held: true,
      issue: true,
      tone: "none",
    });
    expect(look.pallets.map((pallet) => pallet.tone)).toEqual([
      "stored",
      "out",
      "hold",
      "reserved",
      "reserved",
    ]);
  });
  it("gives a place its fullness, with what is on the way", () => {
    const look = lookOf(
      place([seat(), seat(), seat(), seat({}, "reserved")]),
      rules("fullness"),
    );
    expect(look.tone).toBe("full-2");
    expect(look.pallets[0]!.tone).toBe("full-2");
  });
  it("colours a place by its oldest and its first to expire", () => {
    const seats = [
      seat({ since: NOW - 100 * DAY, expires: "2027-06-01" }),
      seat({ expires: "2026-12-24" }),
    ];
    expect(lookOf(place(seats), rules("age")).tone).toBe("age-3");
    expect(lookOf(place(seats), rules("expiry")).tone).toBe("expiry-3");
  });
  it("uses the pallet size that was set for the place", () => {
    const look = lookOf(
      place([], { settings: { high: 1, closed: "Repair" } }),
      rules("stock"),
    );
    expect(look).toMatchObject({ capacity: 4, closed: true, name: "A-1" });
  });
});

describe("legend", () => {
  const looks = [
    lookOf(place(), rules("stock")),
    lookOf(place([seat(), seat({}, "reserved")]), rules("stock")),
    lookOf(place([seat({ hold: "Check" })]), rules("stock")),
  ];
  it("leaves out what nobody has", () => {
    expect(legendOf(looks, "stock")).toEqual([
      { key: "empty", count: 1 },
      { key: "stored", count: 2 },
      { key: "reserved", count: 1 },
      { key: "hold", count: 1 },
    ]);
  });
  it("counts each place once in fullness", () => {
    const entries = legendOf(
      [
        lookOf(place(), rules("fullness")),
        lookOf(place([seat()]), rules("fullness")),
      ],
      "fullness",
    );
    expect(entries.map(({ count }) => count)).toEqual([1, 1, 0, 0, 0]);
  });
  it("picks the pallets that are meant", () => {
    const [held] = looks[2]!.pallets;
    expect(placeMatches(looks[2]!, "hold")).toBe(true);
    expect(palletMatches(held!, "hold")).toBe(true);
    expect(palletMatches(held!, "out")).toBe(false);
    expect(palletMatches(held!, "stored")).toBe(true);
  });

  it("hides blind-counted places from the legend except when closed", () => {
    const open = lookOf(
      place([
        seat({ hold: "Check", expires: "2026-12-20", since: NOW - 100 * DAY }),
      ]),
      rules("stock"),
      { hidden: true },
    );
    const closed = lookOf(
      place([], { settings: { closed: "Repair" } }),
      rules("stock"),
      {
        hidden: true,
      },
    );
    expect(placeMatches(open, "stored")).toBe(false);
    expect(placeMatches(open, "hold")).toBe(false);
    expect(placeMatches(open, "empty")).toBe(false);
    expect(placeMatches(open, "closed")).toBe(false);
    expect(placeMatches(closed, "closed")).toBe(true);
    expect(placeMatches(closed, "empty")).toBe(false);
    expect(legendOf([open, closed], "stock")).toEqual([
      { key: "empty", count: 0 },
      { key: "stored", count: 0 },
      { key: "reserved", count: 0 },
      { key: "closed", count: 1 },
    ]);
    for (const mode of ["fullness", "age", "expiry"] as const) {
      const hidden = lookOf(
        place([seat({ expires: "2026-12-20", since: NOW - 100 * DAY })]),
        rules(mode),
        { hidden: true },
      );
      expect(legendOf([hidden], mode).every(({ count }) => count === 0)).toBe(
        true,
      );
    }
  });
});
