import { describe, expect, it } from "vitest";

import { parseTicketDate, ticketDateStatus } from "./ticketDates";

// 2026-10-20 10:00 in Bangkok, inside the saved Top Gold scan range.
const scannedAt = Date.UTC(2026, 9, 20, 3);

describe("parseTicketDate", () => {
  it.each([
    // Saved Top Gold formats: day/month/Buddhist year and ISO.
    ["15/9/2569", "2026-09-15"],
    ["6/6/2569", "2026-06-06"],
    ["26/10/2569", "2026-10-26"],
    ["2026-11-26", "2026-11-26"],
    // Fixture formats: two-digit years, dashes, spaced digits, Thai numerals.
    ["29/12/69", "2026-12-29"],
    ["07-10-2569", "2026-10-07"],
    ["2 9 / 1 2 / 6 9", "2026-12-29"],
    [" 0 7 - 1 0 - 2 5 6 9 ", "2026-10-07"],
    ["๖/๗/๒๕๖๙", "2026-07-06"],
    ["23/6/2538", "1995-06-23"],
    ["15/02/2564", "2021-02-15"],
    ["15.9.2569", "2026-09-15"],
    // Gregorian years, written in full or as 20YY.
    ["15/9/2026", "2026-09-15"],
    ["15/9/26", "2026-09-15"],
    ["29/2/2567", "2024-02-29"],
  ])("reads %j as %s", (text, date) => {
    expect(parseTicketDate(text, scannedAt)).toEqual({ date });
  });

  it.each([
    // Mixed separators, month names, times, ranges and other layouts.
    ["15/9-2569", "FORMAT"],
    ["15 ก.ย. 2569", "FORMAT"],
    ["15 Sep 2026", "FORMAT"],
    ["15/9/2569 10:30", "FORMAT"],
    ["15-16/9/2569", "FORMAT"],
    ["2569/9/15", "FORMAT"],
    ["15/9/569", "FORMAT"],
    ["2026-9-15", "FORMAT"],
    ["15/9/2569.", "FORMAT"],
    // Impossible dates; day and month are never swapped to make one fit.
    ["31/2/2569", "NOT_A_DATE"],
    ["29/2/2569", "NOT_A_DATE"],
    ["0/1/2569", "NOT_A_DATE"],
    ["15/13/2569", "NOT_A_DATE"],
    ["9/15/2569", "NOT_A_DATE"],
    ["2026-02-30", "NOT_A_DATE"],
    // Years that cannot be placed.
    ["15/9/40", "YEAR"],
    ["2569-11-26", "YEAR"],
  ])("refuses %j as %s", (text, reason) => {
    expect(parseTicketDate(text, scannedAt)).toEqual({ unreadable: reason });
  });

  it.each([undefined, null, "", "   ", "​"])(
    "reports %j as missing",
    (text) => {
      expect(parseTicketDate(text, scannedAt)).toEqual({ missing: true });
    },
  );

  it("places a two-digit year within five years of the scan", () => {
    expect(parseTicketDate("1/1/31", scannedAt)).toEqual({
      date: "2031-01-01",
    });
    expect(parseTicketDate("1/1/21", scannedAt)).toEqual({
      date: "2021-01-01",
    });
    expect(parseTicketDate("1/1/32", scannedAt)).toEqual({
      unreadable: "YEAR",
    });
    expect(parseTicketDate("1/1/20", scannedAt)).toEqual({
      unreadable: "YEAR",
    });
    // 64 is 2021 in the Buddhist era, but 2064 in the Gregorian one.
    expect(parseTicketDate("15/2/64", scannedAt)).toEqual({
      date: "2021-02-15",
    });
  });

  it("uses the scan's Bangkok year, not its UTC year", () => {
    // 2030-12-31 17:30 UTC is already 2031-01-01 in Bangkok.
    const newYear = Date.UTC(2030, 11, 31, 17, 30);
    expect(parseTicketDate("1/1/36", newYear)).toEqual({
      date: "2036-01-01",
    });
    expect(parseTicketDate("1/1/36", newYear - 60 * 60_000)).toEqual({
      unreadable: "YEAR",
    });
  });
});

describe("ticketDateStatus", () => {
  it("tracks each outcome", () => {
    expect(ticketDateStatus(parseTicketDate("15/9/2569", scannedAt))).toBe(
      "OK",
    );
    expect(ticketDateStatus(parseTicketDate("15 Sep", scannedAt))).toBe(
      "UNREADABLE",
    );
    expect(ticketDateStatus(parseTicketDate(undefined, scannedAt))).toBe(
      "MISSING",
    );
  });
});
