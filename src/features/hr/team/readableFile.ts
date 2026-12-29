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
/** Written by people, so never a number, whatever it looks like. */
const TEXT: ReadonlySet<string> = new Set([
  "site_code",
  "department",
  "employee_code",
  "employee_name",
  "request_number",
]);

export interface FileWords {
  readonly column: (code: string) => string;
  readonly value: (kind: CodeKind, code: string) => string;
  /** 1 is Monday. */
  readonly weekday: (day: number) => string;
}

/** The longest text Excel takes inside a formula. */
const MAX_FORMULA_TEXT = 255;
const LOOKS_LIKE_VALUE = /^\s*[.\p{Nd}]|^\s*(?:true|false)\s*$/iu;

/**
 * A spreadsheet reads `00123` as 123 and `3-1` as a date. A formula that is
 * only that text keeps it. The value never leaves its quotes.
 */
const keptText = (value: string): string =>
  LOOKS_LIKE_VALUE.test(value) && value.length <= MAX_FORMULA_TEXT
    ? `="${value.replaceAll('"', '""')}"`
    : value;

const isCoded = (column: string): column is keyof typeof CODED =>
  Object.hasOwn(CODED, column);

/** The server's file has fixed codes, for whoever reads it by program. */
export function readableFile(csv: string, words: FileWords): string {
  const [columns = [], ...rows] = csvRecords(csv) ?? [];
  const cell = (column: string, value: string): string => {
    if (value === "") return value;
    if (TEXT.has(column)) return keptText(value);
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
