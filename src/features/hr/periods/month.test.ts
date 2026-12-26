import { describe, expect, it } from "vitest";

import {
  dayInPeriod,
  groupMonths,
  monthToShow,
  periodName,
  placeToShow,
  type PeriodItem,
} from "./month";

const period = (
  siteCode: string,
  startDate: string,
  endDate: string,
  status: PeriodItem["status"] = "DRAFT",
): PeriodItem => ({
  id: `${siteCode}:${startDate}`,
  siteId: siteCode,
  siteCode,
  siteName: siteCode,
  siteActive: true,
  startDate,
  endDate,
  status,
  draftVersion: 1,
  latestClosedVersion: status === "CLOSED" ? 1 : 0,
});
const november = ["2026-11-01", "2026-11-30"] as const;
const december = ["2026-12-01", "2026-12-31"] as const;

describe("months", () => {
  it("puts workplaces with the same dates together, newest first", () => {
    const months = groupMonths([
      period("LK", ...december),
      period("LK", ...november),
      period("BN", ...december),
      period("BN", "2026-12-01", "2026-12-15"),
    ]);
    expect(months.map((month) => month.periods.map((one) => one.id))).toEqual([
      ["BN:2026-12-01", "LK:2026-12-01"],
      ["BN:2026-12-01"],
      ["LK:2026-11-01"],
    ]);
  });

  it("opens on the oldest month that has ended and is not closed", () => {
    const months = groupMonths([
      period("BN", ...december),
      period("BN", ...november, "CLOSED"),
      period("LK", ...november),
      period("BN", "2026-10-01", "2026-10-31", "CLOSED"),
    ]);
    const month = monthToShow(months, "2026-12-26");
    expect(month?.startDate).toBe("2026-11-01");
    expect(placeToShow(month!).siteCode).toBe("LK");
  });

  it("looks first at a workplace whose closing was started", () => {
    const [month] = groupMonths([
      period("BN", ...november),
      period("LK", ...november, "CLOSING"),
    ]);
    expect(placeToShow(month!).siteCode).toBe("LK");
  });

  it("opens on the month in progress when nothing waits, else on the newest", () => {
    const open = groupMonths([
      period("BN", ...december),
      period("BN", ...november, "CLOSED"),
    ]);
    expect(monthToShow(open, "2026-12-26")?.startDate).toBe("2026-12-01");
    const closed = groupMonths([
      period("BN", ...december, "CLOSED"),
      period("BN", ...november, "CLOSED"),
    ]);
    expect(monthToShow(closed, "2027-01-04")?.startDate).toBe("2026-12-01");
    expect(monthToShow([], "2027-01-04")).toBeUndefined();
  });
});

describe("a period's name", () => {
  const name = (start: string, end: string, today: string, locale = "th") =>
    periodName({ startDate: start, endDate: end }, locale, today);

  it("is the month alone while it is recent", () => {
    expect(name(...december, "2027-01-04")).toBe("ธันวาคม");
    expect(name(...december, "2027-01-04", "en")).toBe("December");
    expect(name("2028-02-01", "2028-02-29", "2028-03-01", "en")).toBe(
      "February",
    );
  });

  it("carries the year once the same month name comes round again", () => {
    expect(name(...december, "2027-12-02")).toBe("ธันวาคม 2569");
    expect(name(...december, "2027-12-02", "en")).toBe("December 2026");
  });

  it("is the dates when it is not one calendar month", () => {
    expect(name("2026-11-26", "2026-12-25", "2026-12-26")).toBe(
      "26 พ.ย. – 25 ธ.ค.",
    );
    expect(name("2026-12-01", "2026-12-15", "2026-12-26", "en")).toMatch(
      /^1\s*–\s*15 Dec$/,
    );
  });

  it("writes a day without its year", () => {
    expect(dayInPeriod("2026-12-25", "th")).toBe("25 ธ.ค.");
  });
});
