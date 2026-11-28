/**
 * Attendance CSV v1 — the documented initial export contract.
 *
 * Status: implemented. UTF-8 with a byte-order mark so spreadsheet software
 * reads Thai text, RFC 4180 quoting with CRLF records, and spreadsheet-formula
 * neutralisation for user-supplied text. This is not a payroll provider
 * format; mapping to the company's payroll import is a launch decision.
 */
import { isoInstant } from "./calendar";

export const CSV_V1_COLUMNS = Object.freeze([
  "period_id",
  "period_version",
  "site_code",
  "employee_code",
  "employee_name",
  "business_date",
  "timezone",
  "planned_start",
  "planned_end",
  "actual_start",
  "actual_end",
  "worked_minutes",
  "outside_shift_minutes",
  "disposition",
  "correction_reason",
] as const);

export interface CsvRow {
  readonly employeeCode: string;
  readonly employeeName: string;
  readonly businessDate: string;
  readonly plannedStartAt?: number | undefined;
  readonly plannedEndAt?: number | undefined;
  readonly actualStartAt?: number | undefined;
  readonly actualEndAt?: number | undefined;
  readonly workedMinutes: number;
  readonly outsideShiftMinutes: number;
  readonly disposition: string;
  readonly correctionReason?: string | undefined;
}

export interface CsvVersion {
  readonly periodId: string;
  readonly version: number;
  readonly siteCode: string;
  readonly timezone: string;
  readonly startDate: string;
  readonly endDate: string;
}

const FORMULA_PREFIX = /^[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/;

/** Neutralise a user-supplied value a spreadsheet would evaluate as a formula. */
export function formulaSafe(value: string): string {
  return FORMULA_PREFIX.test(value) ? `'${value}` : value;
}

export function csvField(value: string): string {
  return /[",\r\n]/.test(value) || value !== value.trim()
    ? `"${value.replaceAll('"', '""')}"`
    : value;
}

const instant = (value: number | undefined) =>
  value === undefined ? "" : isoInstant(value);

const text = (value: string | undefined) => csvField(formulaSafe(value ?? ""));

export function renderAttendanceCsv(
  version: CsvVersion,
  rows: readonly CsvRow[],
): string {
  const lines = [CSV_V1_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(
      [
        csvField(version.periodId),
        String(version.version),
        text(version.siteCode),
        text(row.employeeCode),
        text(row.employeeName),
        row.businessDate,
        csvField(version.timezone),
        instant(row.plannedStartAt),
        instant(row.plannedEndAt),
        instant(row.actualStartAt),
        instant(row.actualEndAt),
        String(row.workedMinutes),
        String(row.outsideShiftMinutes),
        row.disposition,
        text(row.correctionReason),
      ].join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * One part of a multi-part export: the first part is a complete file start
 * (byte-order mark and header); later parts carry only records, so joining
 * every part in order equals `renderAttendanceCsv` over all rows.
 */
export function renderAttendanceCsvPart(
  version: CsvVersion,
  rows: readonly CsvRow[],
  first: boolean,
): string {
  const whole = renderAttendanceCsv(version, rows);
  if (first) return whole;
  const records = whole.slice(whole.indexOf("\r\n") + 2);
  return rows.length === 0 ? "" : records;
}

export function attendanceCsvFileName(version: CsvVersion): string {
  const site = version.siteCode.replace(/[^A-Za-z0-9_-]/g, "_") || "site";
  return `attendance_${site}_${version.startDate}_${version.endDate}_v${version.version}.csv`;
}

/* Per-employee summary (UX-137) ------------------------------------------- */

/** Machine headers of the per-employee summary; Thai names are optional. */
export const CSV_SUMMARY_COLUMNS = Object.freeze([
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
] as const);
export const CSV_SUMMARY_THAI_COLUMNS: Readonly<
  Record<(typeof CSV_SUMMARY_COLUMNS)[number], string>
> = Object.freeze({
  period_id: "รหัสงวด",
  period_version: "ฉบับ",
  site_code: "สถานที่ทำงาน",
  employee_code: "รหัสพนักงาน",
  employee_name: "ชื่อพนักงาน",
  days: "จำนวนวัน",
  worked_days: "วันทำงาน",
  worked_minutes: "นาทีทำงาน",
  outside_shift_minutes: "นาทีนอกกะ",
  absent_days: "วันขาดงาน",
  leave_days: "วันลา",
  nonworking_days: "วันไม่ทำงาน",
});

/** RFC 4180 records of a CSV text (BOM and a trailing CRLF tolerated). */
export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let quoted = false;
  const body = text.startsWith("﻿") ? text.slice(1) : text;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index]!;
    if (quoted) {
      if (char === '"' && body[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\r" && body[index + 1] === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      index += 1;
    } else field += char;
  }
  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
}

/**
 * The per-employee summary of one exported version, computed from that
 * exact daily CSV, so its totals always equal the sums of the daily file
 * (and the version's stored totals). Employees keep the daily file's order.
 * Text stays formula-safe; `thaiHeaders` swaps only the header names.
 */
export function summarizeAttendanceCsv(
  daily: string,
  options: { readonly thaiHeaders?: boolean } = {},
): string {
  const [header, ...rows] = parseCsv(daily);
  if (header === undefined || header.join(",") !== CSV_V1_COLUMNS.join(","))
    throw new Error("Not an attendance CSV v1 export");
  const at = (name: (typeof CSV_V1_COLUMNS)[number]) =>
    CSV_V1_COLUMNS.indexOf(name);
  const totals = new Map<
    string,
    {
      period: string;
      version: string;
      site: string;
      code: string;
      name: string;
      days: number;
      workedDays: number;
      worked: number;
      outside: number;
      absent: number;
      leave: number;
      nonworking: number;
    }
  >();
  for (const row of rows) {
    if (row.length !== CSV_V1_COLUMNS.length) continue;
    const code = row[at("employee_code")]!;
    const entry = totals.get(code) ?? {
      period: row[at("period_id")]!,
      version: row[at("period_version")]!,
      site: row[at("site_code")]!,
      code,
      name: row[at("employee_name")]!,
      days: 0,
      workedDays: 0,
      worked: 0,
      outside: 0,
      absent: 0,
      leave: 0,
      nonworking: 0,
    };
    const disposition = row[at("disposition")];
    const worked = Number(row[at("worked_minutes")]) || 0;
    entry.days += 1;
    entry.worked += worked;
    entry.outside += Number(row[at("outside_shift_minutes")]) || 0;
    if (disposition === "WORKED" || (disposition === "" && worked > 0))
      entry.workedDays += 1;
    if (disposition === "ABSENT") entry.absent += 1;
    if (disposition === "LEAVE") entry.leave += 1;
    if (disposition === "NONWORKING") entry.nonworking += 1;
    totals.set(code, entry);
  }
  // Values were read back from an already formula-safe file: quote again.
  const cell = (value: string) => csvField(value);
  const lines = [
    (options.thaiHeaders
      ? CSV_SUMMARY_COLUMNS.map((name) => CSV_SUMMARY_THAI_COLUMNS[name])
      : CSV_SUMMARY_COLUMNS
    ).join(","),
    ...[...totals.values()].map((entry) =>
      [
        cell(entry.period),
        entry.version,
        cell(entry.site),
        cell(entry.code),
        cell(entry.name),
        String(entry.days),
        String(entry.workedDays),
        String(entry.worked),
        String(entry.outside),
        String(entry.absent),
        String(entry.leave),
        String(entry.nonworking),
      ].join(","),
    ),
  ];
  return `﻿${lines.join("\r\n")}\r\n`;
}

export const attendanceSummaryFileName = (dailyFileName: string) =>
  dailyFileName.replace(/^attendance_/, "attendance_summary_");
