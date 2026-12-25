import { describe, expect, it } from "vitest";

import type { BoardPlace } from "./board";
import {
  flowSince,
  isShort,
  lastingOf,
  lossesOf,
  lossMonths,
  morningOf,
  piecesHere,
  dailyUse,
  valueOf,
  weeksOf,
  withoutPlace,
  type DayRow,
  type MorningFacts,
} from "./reporting";

const TODAY = "2026-12-25";
const row = (more: Partial<DayRow>): DayRow => ({
  day: TODAY,
  productId: "film",
  kind: "SHIPPED",
  reason: "",
  pieces: -100,
  value: -200,
  ...more,
});

describe("losses", () => {
  it("covers six calendar months, also over the new year", () => {
    expect(lossMonths(TODAY)).toEqual([
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(lossMonths("2027-02-01")[0]).toBe("2026-09");
    expect(lossMonths("2027-02-01").at(-2)).toBe("2027-01");
  });

  it("adds up what was written off, lost on the way or not found", () => {
    const report = lossesOf(
      [
        row({
          kind: "WRITTEN_OFF",
          reason: "DAMAGED",
          pieces: -30,
          value: -60,
        }),
        row({
          kind: "WRITTEN_OFF",
          reason: "LOST_ON_THE_WAY",
          day: "2026-07-01",
          pieces: -10,
          value: -20,
        }),
        row({ kind: "COUNTED", pieces: -5, value: -10, productId: "lid" }),
        row({ kind: "COUNTED", reason: "USED_INSIDE", pieces: -1, value: -2 }),
        // Not losses: too long ago, shipped, corrected, or undone again.
        row({ kind: "WRITTEN_OFF", day: "2026-06-30" }),
        row({ kind: "SHIPPED" }),
        row({ kind: "WRITTEN_OFF", pieces: 0, value: 0 }),
        row({ kind: "FOUND", pieces: 4, value: 8 }),
      ],
      TODAY,
    );
    expect(report.since).toBe("2026-07-01");
    expect(report.lost).toMatchObject({ pieces: 46, value: 92 });
    expect(report.unpriced).toBe(0);
    expect(
      lossesOf([row({ kind: "COUNTED", pieces: -5, value: 0 })], TODAY),
    ).toMatchObject({ lost: { pieces: 5 }, unpriced: 5 });
    // Shown, not taken off.
    expect(report.foundAgain).toMatchObject({ pieces: 4, value: 8 });
    expect(report.months.map(({ pieces }) => pieces)).toEqual([
      10, 0, 0, 0, 0, 36,
    ]);
    expect(report.reasons.map(({ key, pieces }) => [key, pieces])).toEqual([
      ["DAMAGED", 30],
      ["LOST_ON_THE_WAY", 10],
      ["MISSING_AT_COUNT", 5],
      ["USED_INSIDE", 1],
    ]);
    expect(report.products.map(({ key }) => key)).toEqual(["film", "lid"]);
  });

  it("is zero when nothing was lost", () => {
    expect(lossesOf([], TODAY)).toMatchObject({
      lost: { pieces: 0, value: 0 },
      reasons: [],
    });
  });
});

describe("in and out", () => {
  it("puts twelve weeks next to each other, the last one ending today", () => {
    expect(flowSince(TODAY)).toBe("2026-10-03");
    const weeks = weeksOf(
      [
        row({ pieces: -7 }),
        row({ day: "2026-12-19", kind: "USED", pieces: -3 }),
        row({ day: "2026-12-18", kind: "RECEIVED", pieces: 40 }),
        row({ day: "2026-10-03", kind: "CAME_FROM_BUILDING", pieces: 9 }),
        row({ day: "2026-10-02", kind: "RECEIVED", pieces: 1 }),
        // Moved, lost or put right: neither came nor went.
        row({ kind: "WRITTEN_OFF" }),
        row({ kind: "CORRECTED", pieces: 5 }),
      ],
      TODAY,
    );
    expect(weeks).toHaveLength(12);
    expect(weeks[0]).toEqual({ from: "2026-10-03", in: 9, out: 0 });
    expect(weeks[10]).toEqual({ from: "2026-12-12", in: 40, out: 0 });
    expect(weeks[11]).toEqual({ from: "2026-12-19", in: 0, out: 10 });
  });

  it("works out how long the stock lasts from eight weeks", () => {
    const use = dailyUse(
      [
        row({ pieces: -560 }),
        row({ day: "2026-10-30", pieces: -1_000 }),
        row({ day: "2026-10-31", productId: "lid", pieces: -14 }),
      ],
      TODAY,
    );
    expect(use.get("film")).toBe(10);
    const here = piecesHere([
      { productId: "film", pieces: 60 },
      { productId: "film", pieces: 35 },
      { productId: "lid", pieces: 500 },
      { productId: "bag", pieces: 900 },
    ]);
    expect(lastingOf(here, use)).toEqual([
      { productId: "film", pieces: 95, perDay: 10, days: 9 },
      // Under half a piece a day is as good as nothing.
      { productId: "bag", pieces: 900, perDay: 0, days: null },
      { productId: "lid", pieces: 500, perDay: 0.25, days: null },
    ]);
  });
});

describe("what the stock is worth and how old it is", () => {
  const pallets = [
    { productId: "film", lot: "A", pieces: 100, since: "2026-09-26" },
    { productId: "film", lot: "A", pieces: 50, since: "2026-12-24" },
    {
      productId: "lid",
      lot: "B",
      pieces: 10,
      since: "2026-12-01",
      expires: "2026-12-24",
    },
    { productId: "lid", lot: "C", pieces: 5, since: TODAY },
  ];

  it("uses the cost of the lot and lists lots without one", () => {
    const cost = new Map([
      ["A", 2],
      ["B", 30],
    ]);
    const report = valueOf(pallets, (lot) => cost.get(lot), TODAY, 90);
    expect(report).toMatchObject({ value: 600, old: 200, expired: 300 });
    expect(report.products).toEqual([
      { productId: "film", pieces: 150, value: 300, share: 0.5 },
      { productId: "lid", pieces: 15, value: 300, share: 0.5 },
    ]);
    expect(report.lots.find(({ lot }) => lot === "A")).toMatchObject({
      pallets: 2,
      unitCost: 2,
      value: 300,
    });
    const without = report.lots.filter((lot) => lot.unitCost === undefined);
    expect(without).toMatchObject([{ lot: "C", pieces: 5, value: 0 }]);
  });

  it("counts stock that is old and expired only as expired", () => {
    const both = {
      productId: "film",
      lot: "A",
      pieces: 10,
      since: "2020-01-01",
      expires: "2020-06-01",
    };
    expect(valueOf([both], () => 1, TODAY, 90)).toMatchObject({
      value: 10,
      old: 0,
      expired: 10,
    });
  });
});

describe("the set-up check", () => {
  const place = (w: number, h: number): BoardPlace => ({
    id: "a",
    zoneId: "z",
    positionId: "p",
    code: "A01",
    group: "A",
    floor: 1,
    x: 0,
    y: 0,
    w,
    d: 1_200,
    z: 0,
    h,
    level: 0,
    bay: "",
    load: { w: 1_100, d: 1_000, h: 1_500, high: 1 },
    condition: "DRY",
  });
  it("finds products whose usual pallet fits nowhere", () => {
    const places = [place(1_300, 2_000), place(1_300, 1_600)].map((p) => ({
      place: p,
      settings: { closed: "Repair" },
    }));
    const products = [
      { id: "fits", size: [1_100, 1_000, 1_900] as const },
      { id: "high", size: [1_100, 1_000, 2_100] as const },
      { id: "unknown" },
    ];
    expect(withoutPlace(products, places).map(({ id }) => id)).toEqual([
      "high",
    ]);
  });
});

describe("the morning summary", () => {
  const facts: MorningFacts = {
    today: TODAY,
    expirySoonDays: 30,
    shipments: [],
    deliveries: [],
    transfers: 0,
    waiting: 0,
    lots: [],
    low: [],
    toApprove: 0,
  };
  it("says nothing on a day without anything to do", () => {
    expect(
      morningOf({
        ...facts,
        shipments: [{ leavesOn: "2026-12-26", short: false }],
        deliveries: [{ expectedOn: "2026-12-26", from: "Thai Paper" }],
        lots: [{ code: "Z", expires: "2027-01-25" }],
      }),
    ).toEqual([]);
  });
  it("names what has to be done today, the oldest lots first", () => {
    expect(
      morningOf({
        ...facts,
        shipments: [
          { leavesOn: "2026-12-24", short: true },
          { leavesOn: TODAY, short: false },
          { leavesOn: "2026-12-30", short: true },
        ],
        deliveries: [
          { expectedOn: TODAY, from: "Thai Paper" },
          { expectedOn: "2026-12-20", from: "Thai Paper" },
        ],
        transfers: 1,
        waiting: 4,
        lots: [
          { code: "C", expires: "2026-12-24" },
          { code: "A", expires: "2026-11-01" },
          { code: "B", expires: "2026-12-01" },
          { code: "D", expires: TODAY },
          { code: "E", expires: "2027-01-24" },
        ],
        low: ["Film", "Lid"],
        toApprove: 2,
      }),
    ).toEqual([
      { key: "toLoad", values: { count: 2, late: 1 } },
      { key: "short", values: { count: 2 } },
      { key: "deliveries", values: { count: 2, from: "Thai Paper" } },
      { key: "transfers", values: { count: 1 } },
      { key: "waiting", values: { count: 4 } },
      { key: "expired", values: { count: 3, lots: "A, B" } },
      { key: "expiring", values: { count: 2, days: 30 } },
      { key: "low", values: { count: 2, products: "Film, Lid" } },
      { key: "toApprove", values: { count: 2 } },
    ]);
  });
  it("knows a shipment that is short", () => {
    const line = (unit: "PALLETS" | "PIECES", quantity: number) => [
      { productId: "film", unit, quantity },
    ];
    const booked = [
      { productId: "film", pieces: 100, byHand: false },
      { productId: "film", pieces: 100, byHand: true },
    ];
    expect(isShort(line("PALLETS", 1), booked)).toBe(false);
    expect(isShort(line("PALLETS", 2), booked)).toBe(true);
    expect(isShort(line("PIECES", 100), booked)).toBe(false);
    expect(isShort(line("PIECES", 101), booked)).toBe(true);
    // Three times 4.1 is a little less than 12.3 for a computer.
    const weighed = [1, 2, 3].map(() => ({ ...booked[0]!, pieces: 4.1 }));
    expect(isShort(line("PIECES", 12.3), weighed)).toBe(false);
  });
});
