import { describe, expect, it } from "vitest";
import { periodName, type DashboardPeriod } from "./period";

// Intl puts thin spaces around range dashes; compare words, not spacing.
const short = (period: DashboardPeriod, locale: string, today: string) =>
  periodName(period, 25, locale, today, "short").replace(/\s+/gu, " ");

describe("short period names for the toolbar chip", () => {
  it.each([
    ["th", "ธ.ค. 69"],
    ["en", "Dec 2026"],
  ])("gives a month its short name and year (%s)", (locale, name) => {
    expect(
      short({ mode: "month", year: 2026, month: 12 }, locale, "2026-12-12"),
    ).toBe(name);
  });

  it.each([
    ["th", "26 ธ.ค. – 25 ม.ค."],
    ["en", "26 Dec – 25 Jan"],
  ])(
    "drops the years of a cycle that crosses New Year (%s)",
    (locale, name) => {
      // 26 Dec 2026 – 25 Jan 2027, started this week.
      expect(
        short({ mode: "cycle", year: 2027, month: 1 }, locale, "2026-12-27"),
      ).toBe(name);
    },
  );

  it.each([
    ["th", "1 – 12 ธ.ค."],
    ["en", "1 – 12 Dec"],
  ])("drops the year of a recent custom range (%s)", (locale, name) => {
    expect(
      short(
        { mode: "custom", from: "2026-12-01", to: "2026-12-12" },
        locale,
        "2026-12-12",
      ),
    ).toBe(name);
  });

  it.each([
    ["th", "26 ธ.ค. – 25 ม.ค. 68", "1 – 31 มี.ค. 68"],
    ["en", "26 Dec – 25 Jan 2025", "1 – 31 Mar 2025"],
  ])(
    "adds the year once at the end of a range from over 12 months ago (%s)",
    (locale, acrossYears, inOneYear) => {
      expect(
        short(
          { mode: "custom", from: "2024-12-26", to: "2025-01-25" },
          locale,
          "2026-12-12",
        ),
      ).toBe(acrossYears);
      expect(
        short(
          { mode: "custom", from: "2025-03-01", to: "2025-03-31" },
          locale,
          "2026-12-12",
        ),
      ).toBe(inOneYear);
    },
  );

  it.each([
    ["th", "26 ธ.ค. – 25 ม.ค. 69", "26 ธ.ค. – 25 ม.ค.", "1 – 31 ธ.ค. 68"],
    ["en", "26 Dec – 25 Jan 2026", "26 Dec – 25 Jan", "1 – 31 Dec 2025"],
  ])(
    "adds the year to a past period that began in an earlier year (%s)",
    (locale, lastJanuary, comingJanuary, lastDecember) => {
      // On 12 Dec 2026, last January's cycle must not read as the coming one.
      expect(
        short({ mode: "cycle", year: 2026, month: 1 }, locale, "2026-12-12"),
      ).toBe(lastJanuary);
      expect(
        short({ mode: "cycle", year: 2027, month: 1 }, locale, "2026-12-12"),
      ).toBe(comingJanuary);
      expect(
        short(
          { mode: "custom", from: "2025-12-01", to: "2025-12-31" },
          locale,
          "2026-12-12",
        ),
      ).toBe(lastDecember);
    },
  );

  it.each([
    ["th", "26 ธ.ค. – 25 ม.ค."],
    ["en", "26 Dec – 25 Jan"],
  ])(
    "leaves the year off an ongoing period that began last year (%s)",
    (locale, name) => {
      // 26 Dec 2026 – 25 Jan 2027, seen on 3 Jan 2027.
      expect(
        short({ mode: "cycle", year: 2027, month: 1 }, locale, "2027-01-03"),
      ).toBe(name);
    },
  );

  it("keeps the long name for the period sheet and screen readers", () => {
    expect(
      periodName(
        { mode: "cycle", year: 2027, month: 1 },
        25,
        "en",
        "2026-12-27",
      ),
    ).toMatch(/^26 Dec 2026\s–\s25 Jan 2027$/u);
  });
});
