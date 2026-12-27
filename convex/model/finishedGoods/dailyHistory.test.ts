import { describe, expect, it } from "vitest";
import { fromLocal } from "../hr/calendar";
import {
  businessDate,
  jobFacts,
  oldStockBefore,
  palletFacts,
  tallyStock,
  zoneDayAfterChange,
  zoneLevel,
  type StockCounts,
} from "./dailyHistory";

const BANGKOK = 420;
const TZ = "Asia/Bangkok";
const at = (date: string, hour: number, minute = 0) =>
  fromLocal(date, hour * 60 + minute, BANGKOK);
const scan = {
  warehouseId: "w1",
  customerId: "c1",
  createdAt: at("2026-12-10", 9),
};

describe("businessDate", () => {
  it("splits days at Bangkok midnight, not UTC midnight", () => {
    expect(businessDate(TZ, at("2026-12-10", 23, 59))).toBe("2026-12-10");
    expect(businessDate(TZ, at("2026-12-11", 0, 1))).toBe("2026-12-11");
    // 00:01 Bangkok is still the previous day in UTC.
    expect(new Date(at("2026-12-11", 0, 1)).toISOString()).toMatch(
      /^2026-12-10T17:01/,
    );
  });

  it("uses the organisation's fixed offset and falls back to Bangkok", () => {
    const instant = Date.UTC(2026, 11, 10, 16, 30);
    expect(businessDate("Asia/Tokyo", instant)).toBe("2026-12-11");
    expect(businessDate("UTC", instant)).toBe("2026-12-10");
    expect(businessDate("Europe/London", instant)).toBe("2026-12-10");
    expect(businessDate(undefined, Date.UTC(2026, 11, 10, 17, 0))).toBe(
      "2026-12-11",
    );
  });
});

describe("jobFacts", () => {
  it("counts a job in on its scan date", () => {
    expect(jobFacts(scan, TZ)).toEqual([
      {
        warehouseId: "w1",
        customerId: "c1",
        businessDate: "2026-12-10",
        at: scan.createdAt,
        counts: { jobsIn: 1 },
      },
    ]);
  });

  it("counts nothing for a voided or missing scan", () => {
    expect(jobFacts({ ...scan, voided: true }, TZ)).toEqual([]);
    expect(jobFacts(null, TZ)).toEqual([]);
  });

  it("leaves out the customer of an unlinked job", () => {
    expect(
      jobFacts({ warehouseId: "w1", createdAt: scan.createdAt }, TZ)[0],
    ).not.toHaveProperty("customerId");
  });

  it("counts a shipment on time on or before the delivery date", () => {
    const shippedAt = at("2026-12-12", 23, 59);
    const facts = jobFacts(
      { ...scan, deliveryOn: "2026-12-12", shippedAt },
      TZ,
    );
    // The shipment happened when it shipped, whenever the job was scanned.
    expect(facts[1]).toEqual({
      warehouseId: "w1",
      customerId: "c1",
      businessDate: "2026-12-12",
      at: shippedAt,
      counts: { jobsShipped: 1, daysInStockSum: 2, shippedOnTime: 1 },
    });
  });

  it("counts days late from the delivery date to the Bangkok ship date", () => {
    // 00:01 on the 14th Bangkok is 17:01 UTC on the 13th: two days late.
    const facts = jobFacts(
      { ...scan, deliveryOn: "2026-12-12", shippedAt: at("2026-12-14", 0, 1) },
      TZ,
    );
    expect(facts[1]?.counts).toEqual({
      jobsShipped: 1,
      daysInStockSum: 4,
      shippedLate: 1,
      daysLateSum: 2,
    });
  });

  it("counts a job without a readable delivery date as neither on time nor late", () => {
    for (const deliveryOn of [undefined, "2026-02-30"])
      expect(
        jobFacts(
          {
            ...scan,
            ...(deliveryOn ? { deliveryOn } : {}),
            shippedAt: at("2026-12-10", 15),
          },
          TZ,
        )[1]?.counts,
      ).toEqual({ jobsShipped: 1, daysInStockSum: 0 });
  });
});

describe("palletFacts", () => {
  const base = { warehouseId: "w1", status: "RESERVED" };
  const now = at("2026-12-10", 10);

  it("counts a pallet in the first time it is stored", () => {
    expect(
      palletFacts(base, { ...base, status: "STORED", storedAt: now }, TZ),
    ).toEqual([
      {
        warehouseId: "w1",
        businessDate: "2026-12-10",
        at: now,
        counts: { palletsIn: 1 },
      },
    ]);
    const stored = { ...base, status: "STORED", storedAt: now - 1 };
    expect(palletFacts(stored, { ...stored, status: "STORED" }, TZ)).toEqual(
      [],
    );
  });

  it("counts a stored or shipped pallet out when it retires", () => {
    const stored = { ...base, status: "STORED", storedAt: now - 1 };
    const out = [
      {
        warehouseId: "w1",
        businessDate: "2026-12-10",
        at: now,
        counts: { palletsOut: 1 },
      },
    ];
    expect(
      palletFacts(
        stored,
        {
          ...base,
          status: "AWAITING_PLACEMENT",
          retiredAt: now,
          retirementKind: "SHIPPED",
        },
        TZ,
      ),
    ).toEqual(out);
    // A label repacked before it was ever stored moves nothing.
    expect(
      palletFacts(
        { ...base, status: "AWAITING_PLACEMENT" },
        { ...base, retiredAt: now, retirementKind: "REPACKED" },
        TZ,
      ),
    ).toEqual([]);
    expect(palletFacts(stored, null, TZ)).toEqual([]);
  });

  it("counts a shipped pallet in that never had a spot, on the day it leaves", () => {
    const waiting = { ...base, status: "AWAITING_PLACEMENT" };
    const shipped = { ...waiting, retiredAt: now, retirementKind: "SHIPPED" };
    const both = (count: 1 | -1) => [
      { palletsIn: count },
      { palletsOut: count },
    ];
    const counts = (...facts: Parameters<typeof palletFacts>) =>
      palletFacts(...facts).map((fact) => {
        expect(fact).toMatchObject({ businessDate: "2026-12-10", at: now });
        return fact.counts;
      });
    expect(counts(waiting, shipped, TZ)).toEqual(both(1));
    // The truck had not left: it is as if it never went.
    expect(counts(shipped, waiting, TZ)).toEqual(both(-1));
    // One that stands on a spot was counted in, or was here before the charts.
    for (const storedAt of [now - 1, undefined]) {
      const stored = {
        ...base,
        status: "STORED",
        ...(storedAt === undefined ? {} : { storedAt }),
      };
      expect(counts(stored, shipped, TZ)).toEqual([{ palletsOut: 1 }]);
      expect(counts(shipped, stored, TZ)).toEqual([{ palletsOut: -1 }]);
    }
  });

  it("takes the arrival of an undone pallet off its own day", () => {
    const stored = {
      ...base,
      status: "STORED",
      storedAt: at("2026-12-09", 9),
    };
    const undone = { ...base, retiredAt: now, retirementKind: "UNDONE" };
    expect(palletFacts(stored, undone, TZ)).toEqual([
      {
        warehouseId: "w1",
        businessDate: "2026-12-09",
        at: at("2026-12-09", 9),
        counts: { palletsIn: -1 },
      },
    ]);
    expect(palletFacts(base, undone, TZ)).toEqual([]);
  });

  it("counts a pallet that came back in on that day, and out where it was", () => {
    const left = at("2026-12-08", 9);
    const packed = { ...base, packedAt: at("2026-12-07", 9) };
    const out = { ...packed, retiredAt: left, retirementKind: "SHIPPED" };
    const back = { ...packed, cameBackAt: now };
    const day = (...facts: Parameters<typeof palletFacts>) =>
      palletFacts(...facts).map(({ businessDate, counts }) => [
        businessDate,
        counts,
      ]);
    expect(day(out, back, TZ)).toEqual([["2026-12-10", { palletsIn: 1 }]]);
    // It was not brought back after all: the day it left stays as it is.
    expect(day(back, out, TZ)).toEqual([["2026-12-10", { palletsIn: -1 }]]);
    // It leaves again, comes back again, and that is undone.
    const later = at("2026-12-12", 9);
    const again = { ...back, retiredAt: later, retirementKind: "SHIPPED" };
    expect(day(back, again, TZ)).toEqual([["2026-12-12", { palletsOut: 1 }]]);
    expect(day(again, back, TZ)).toEqual([["2026-12-12", { palletsOut: -1 }]]);
    const twice = { ...packed, cameBackAt: at("2026-12-14", 9) };
    expect(day(again, twice, TZ)).toEqual([["2026-12-14", { palletsIn: 1 }]]);
    expect(day(twice, again, TZ)).toEqual([["2026-12-14", { palletsIn: -1 }]]);
    // One from before pallets were packed here gets no second day by a place.
    const old = { ...base, status: "AWAITING_PLACEMENT", cameBackAt: now };
    const stored = { ...old, status: "STORED", storedAt: later };
    expect(day(old, stored, TZ)).toEqual([]);
    expect(day(stored, { ...stored, retiredAt: later }, TZ)).toEqual([
      ["2026-12-12", { palletsOut: 1 }],
    ]);
  });

  describe("of a pallet that was packed here", () => {
    const packedAt = at("2026-12-08", 15);
    const waiting = { ...base, status: "AWAITING_PLACEMENT", packedAt };
    const stored = { ...waiting, status: "STORED", storedAt: now };
    const gone = (retirementKind: string) => ({
      ...waiting,
      retiredAt: now,
      retirementKind,
    });
    /** What a write counts, by day. */
    type Facts = Parameters<typeof palletFacts>;
    const counts = (before: Facts[0], after: Facts[1]) =>
      palletFacts(before, after, TZ).map((fact) => [
        fact.businessDate,
        fact.counts,
      ]);

    it("counts it in on the day it was packed, and not again when it is stored", () => {
      expect(counts(null, waiting)).toEqual([["2026-12-08", { palletsIn: 1 }]]);
      expect(counts(waiting, stored)).toEqual([]);
      // Taken off its spot by an undo, it is still in the warehouse.
      expect(counts(stored, waiting)).toEqual([]);
    });

    it("counts it out however it ends, also without a spot", () => {
      for (const kind of ["SHIPPED", "WRITTEN_OFF", "MISSING", "REPACKED"])
        for (const before of [waiting, stored]) {
          const out = [["2026-12-10", { palletsOut: 1 }]];
          expect(counts(before, gone(kind))).toEqual(out);
          // And back in again when that is undone, or when it is found.
          expect(counts(gone(kind), before)).toEqual([
            ["2026-12-10", { palletsOut: -1 }],
          ]);
        }
      // A missing pallet that is given up left the numbers before.
      expect(counts(gone("MISSING"), gone("WRITTEN_OFF"))).toEqual([]);
    });

    it("takes it off the day it was packed when that is undone", () => {
      expect(counts(waiting, gone("UNDONE"))).toEqual([
        ["2026-12-08", { palletsIn: -1 }],
      ]);
    });
  });
});

describe("zone days", () => {
  const zone = { widthMm: 2000, depthMm: 1000 };

  it("measures stored and reserved floor as a share of the zone", () => {
    expect(
      zoneLevel(
        { storedFootprintAreaSqMm: 1e6, heldFootprintAreaSqMm: 2.5e5, held: 3 },
        zone,
      ),
    ).toEqual({ pct: 62.5, held: 3 });
    expect(
      zoneLevel(
        { storedFootprintAreaSqMm: 3e6, heldFootprintAreaSqMm: 0, held: 9 },
        zone,
      ).pct,
    ).toBe(100);
    expect(
      zoneLevel(
        { storedFootprintAreaSqMm: 1, heldFootprintAreaSqMm: 0, held: 1 },
        { widthMm: 0, depthMm: 0 },
      ).pct,
    ).toBe(0);
  });

  it("keeps the day's peak and its last level", () => {
    const first = zoneDayAfterChange(
      null,
      { pct: 80, held: 8 },
      { pct: 40, held: 4 },
    );
    // The zone sat at 80% since midnight before the first change today.
    expect(first).toEqual({
      peakPct: 80,
      lastPct: 40,
      peakHeldCount: 8,
      lastHeldCount: 4,
    });
    const second = zoneDayAfterChange(
      first,
      { pct: 40, held: 4 },
      { pct: 90, held: 6 },
    );
    expect(second).toEqual({
      peakPct: 90,
      lastPct: 90,
      peakHeldCount: 8,
      lastHeldCount: 6,
    });
  });
});

describe("end-of-day stock", () => {
  it("counts a scan as old stock once it has been in stock the limit's days", () => {
    // On the 10th, a 3-day limit reaches back to scans before the 8th.
    const cutoff = oldStockBefore(TZ, "2026-12-10", 3);
    expect(cutoff).toBe(at("2026-12-08", 0));
    expect(at("2026-12-07", 23, 59) < cutoff).toBe(true);
    expect(at("2026-12-08", 0) < cutoff).toBe(false);
  });

  it("tallies every job into the total and each customer across pages", () => {
    const cutoff = at("2026-12-01", 0);
    const tally = new Map<string, StockCounts>();
    tallyStock(
      tally,
      [
        { customerId: "c1", createdAt: at("2026-11-01", 9) },
        { createdAt: at("2026-11-02", 9) },
      ],
      cutoff,
    );
    tallyStock(
      tally,
      [{ customerId: "c1", createdAt: at("2026-12-05", 9) }],
      cutoff,
    );
    expect(Object.fromEntries(tally)).toEqual({
      "": { stockJobs: 3, oldStockJobs: 2 },
      c1: { stockJobs: 2, oldStockJobs: 1 },
    });
  });
});
