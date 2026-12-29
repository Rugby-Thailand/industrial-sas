/** A time file for people: words for the codes, and text that stays text. */
import { csvField } from "../../../../convex/model/hr/csv";
import { csvRecords } from "../../../../convex/model/hr/employeeCsv";

/** Columns whose cells hold codes, several in one cell apart by a space. */
export const CODED = {
  day_off: "dayOff",
  status: "status",
  request_status: "requestStatus",
  source: "source",
  rate_class: "rateClass",
  leave_type: "leaveType",
  mismatch: "yesNo",
  paid: "yesNo",
} as const;
export type CodeKind = (typeof CODED)[keyof typeof CODED];
/** Codes: text, whatever a spreadsheet would make of them. */
const IDS: ReadonlySet<string> = new Set([
  "site_code",
  "employee_code",
  "request_number",
]);
/** Words that people wrote, which now and then look like a value. */
const NAMES: ReadonlySet<string> = new Set(["department", "employee_name"]);

export interface FileWords {
  readonly column: (code: string) => string;
  readonly value: (kind: CodeKind, code: string) => string;
  /** 1 is Monday. */
  readonly weekday: (day: number) => string;
}

/** The longest text Excel takes inside a formula. */
const MAX_FORMULA_TEXT = 255;
/** Numbers, dates and times all have a digit in them. */
const LOOKS_LIKE_VALUE = /\p{Nd}|^\s*(?:true|false)\s*$/iu;

/**
 * A spreadsheet reads `00123` as 123, `1E5` as 100000 and `MAR-1` or `DEC01`
 * as a date. A formula that is only that text keeps it. The value never
 * leaves its quotes, so it is never a formula of its own.
 */
const keptText = (value: string): string =>
  value.length <= MAX_FORMULA_TEXT
    ? `="${value.replaceAll('"', '""')}"`
    : value;

const isCoded = (column: string): column is keyof typeof CODED =>
  Object.hasOwn(CODED, column);

/** The server's file has fixed codes, for whoever reads it by program. */
export function readableFile(csv: string, words: FileWords): string {
  const [columns = [], ...rows] = csvRecords(csv) ?? [];
  const cell = (column: string, value: string): string => {
    if (value === "") return value;
    if (IDS.has(column) || (NAMES.has(column) && LOOKS_LIKE_VALUE.test(value)))
      return keptText(value);
    if (column === "weekday") return words.weekday(Number(value));
    if (!isCoded(column)) return value;
    return value
      .split(" ")
      .map((code) => words.value(CODED[column], code))
      .join(", ");
  };
  return `\uFEFF${[
    columns.map((column) => words.column(column)),
    ...rows.map((row) =>
      row.map((value, index) => cell(columns[index] ?? "", value)),
    ),
  ]
    .map((row) => `${row.map(csvField).join(",")}\r\n`)
    .join("")}`;
}
