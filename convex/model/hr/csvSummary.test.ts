import { describe, expect, it } from "vitest";

import {
  attendanceSummaryFileName,
  parseCsv,
  renderAttendanceCsv,
  summarizeAttendanceCsv,
  type CsvRow,
} from "./csv";

/** UX-137: the per-employee summary equals the sums of the daily export. */
const version = {
  periodId: "p1",
  version: 3,
  siteCode: "HQ",
  timezone: "Asia/Bangkok",
  startDate: "2026-09-01",
  endDate: "2026-09-07",
};
const row = (
  code: string,
  name: string,
  date: string,
  disposition: string,
  worked = 0,
  outside = 0,
): CsvRow => ({
  employeeCode: code,
  employeeName: name,
  businessDate: date,
  workedMinutes: worked,
  outsideShiftMinutes: outside,
  disposition,
});

describe("attendance summary CSV", () => {
  const rows = [
    row("E1", "Somchai", "2026-09-01", "WORKED", 480, 10),
    row("E2", '=HYPERLINK("x"), Malee', "2026-09-01", "LEAVE"),
    row("E1", "Somchai", "2026-09-02", "ABSENT"),
    row("E1", "Somchai", "2026-09-03", "NONWORKING"),
    row("E2", '=HYPERLINK("x"), Malee', "2026-09-02", "WORKED", 470, 0),
  ];
  const daily = renderAttendanceCsv(version, rows);

  it("totals each employee from the exact daily file, in its order", () => {
    const [header, ...records] = parseCsv(summarizeAttendanceCsv(daily));
    expect(header).toEqual([
      "period_id",
      "period_version",
      "site_code",
      "employee_code",
      "employee_name",
      "days",
      "worked_days",
      "worked_minutes",
      "outside_shift_minutes",
      "absent_days",
      "leave_days",
      "nonworking_days",
    ]);
    expect(records).toEqual([
      ["p1", "3", "HQ", "E1", "Somchai", "3", "1", "480", "10", "1", "0", "1"],
      [
        "p1",
        "3",
        "HQ",
        "E2",
        // Still neutralised against spreadsheet formulas.
        `'=HYPERLINK("x"), Malee`,
        "2",
        "1",
        "470",
        "0",
        "0",
        "1",
        "0",
      ],
    ]);
    // The summary's sums equal the daily file's.
    const sum = (index: number) =>
      records.reduce((total, record) => total + Number(record[index]), 0);
    expect(sum(7)).toBe(480 + 470);
    expect(sum(5)).toBe(rows.length);
  });

  it("can name its columns in Thai and keeps the BOM and CRLF records", () => {
    const thai = summarizeAttendanceCsv(daily, { thaiHeaders: true });
    expect(thai.startsWith("﻿รหัสงวด,ฉบับ,สถานที่ทำงาน,รหัสพนักงาน")).toBe(
      true,
    );
    expect(thai.endsWith("\r\n")).toBe(true);
    expect(parseCsv(thai)).toHaveLength(3);
  });

  it("refuses anything that is not the daily export and names its file", () => {
    expect(() => summarizeAttendanceCsv("a,b\r\n1,2\r\n")).toThrow();
    expect(
      attendanceSummaryFileName("attendance_HQ_2026-09-01_2026-09-07_v3.csv"),
    ).toBe("attendance_summary_HQ_2026-09-01_2026-09-07_v3.csv");
  });
});
