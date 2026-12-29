/** CSV files of the time reports: fixed columns, joinable parts. */
import { csvText } from "./csv";
import { TIME_ISSUES } from "./timeStatus";

const person = [
  "site_code",
  "department",
  "employee_code",
  "employee_name",
] as const;

export const TIME_CSV_COLUMNS = Object.freeze({
  TIME: [
    ...person,
    "date",
    "weekday",
    "shift_start",
    "shift_end",
    "day_off",
    "clock_in",
    "clock_out",
    "counted_start",
    "counted_end",
    "worked",
    "late",
    "early_leave",
    "overtime",
    "leave",
    "leave_pay_percent",
    "points",
    "status",
  ],
  /** One row a person, for whoever pays them. */
  SUMMARY: [
    ...person,
    "worked_days",
    "worked",
    "overtime",
    "late_days",
    "late",
    "early_leave_days",
    "early_leave",
    "absent_days",
    "leave_whole_days",
    "leave_part_days",
    "leave_part_time",
    "to_fix_days",
    "points",
  ],
  DEPARTMENTS: [
    "department",
    "employees",
    "days",
    "worked",
    "overtime",
    "late",
    "early_leave",
    "points",
    "on_time_days",
    "late_days",
    "very_late_days",
    "absent_days",
    "leave_days",
    "missing_record_days",
    "missing_end_days",
  ],
  PROBLEMS: ["issue", "rank", ...person, "times", "time"],
  PROBLEMS_BY_EMPLOYEE: [
    ...person,
    ...TIME_ISSUES.map((issue) => `${issue.toLowerCase()}_times`),
    ...TIME_ISSUES.map((issue) => `${issue.toLowerCase()}_time`),
  ],
  HISTORY: [
    ...person,
    "date",
    "time",
    "punch",
    "method",
    "source",
    "place",
    "distance_m",
    "device",
    "photo",
  ],
  OVERTIME: [
    ...person,
    "date",
    "request_number",
    "request_status",
    "source",
    "requested",
    "actual",
    "payable",
    "rate_class",
    "rate",
    "mismatch",
    "paid",
  ],
  LEAVE: [
    ...person,
    "leave_type",
    "entitled_days",
    "used_days",
    "reserved_days",
    "left_days",
    "dates_in_range",
    "leave_whole_days",
    "leave_part_days",
    "leave_part_time",
  ],
} as const);
export type TimeCsvReport = keyof typeof TIME_CSV_COLUMNS;
export type TimeUnit = "MINUTES" | "HOURS";

/** Whole minutes, or hours and minutes such as 7:05. */
export const duration = (minutes: number, unit: TimeUnit): string =>
  unit === "MINUTES"
    ? String(minutes)
    : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

/** The first part carries the byte-order mark and header; later ones rows. */
export function timeCsv(
  report: TimeCsvReport,
  rows: readonly (readonly (string | number | null)[])[],
  first: boolean,
): string {
  const columns = TIME_CSV_COLUMNS[report];
  const lines = rows.map((row) => {
    if (row.length !== columns.length)
      throw new Error(`Wrong column count for ${report}`);
    return row
      .map((value) =>
        typeof value === "number" ? String(value) : csvText(value ?? ""),
      )
      .join(",");
  });
  return `${first ? "\uFEFF" : ""}${(first
    ? [columns.join(","), ...lines]
    : lines
  )
    .map((line) => `${line}\r\n`)
    .join("")}`;
}
