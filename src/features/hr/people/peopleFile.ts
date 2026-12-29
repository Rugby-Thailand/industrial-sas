/**
 * Reads a people file in the browser and puts it into the words of the
 * server. What Excel in Thailand is known to do is undone here, and each kind
 * of change is counted with an example, so the page can show it. What could
 * mean two things is a problem to correct, never a guess.
 */
import { isIsoDate } from "../../../../convex/model/hr/calendar";
import { csvField } from "../../../../convex/model/hr/csv";
import {
  csvRecords,
  MAX_EMPLOYEE_ROWS,
  plain,
} from "../../../../convex/model/hr/employeeCsv";
import { validThaiNationalId } from "../../../../convex/model/hr/profile";
import type { TableEncoding } from "@/lib/tableFile";
import { choiceOf, columnOf, type PersonColumn } from "./peopleWords";

/** People in one file; it is sent in parts of `MAX_EMPLOYEE_ROWS`. */
export const MAX_PEOPLE = 2_000;
/** The code of the example in the template, which is never saved. */
export const EXAMPLE_CODE = "EXAMPLE";

export interface PersonLine {
  /** Its number in the spreadsheet; the column names are row 1. */
  readonly row: number;
  readonly code: string;
  readonly name: string;
  readonly cells: Readonly<Partial<Record<PersonColumn, string>>>;
}
export interface RowProblem {
  readonly row: number;
  readonly code: string;
  readonly column?: PersonColumn | undefined;
  /** The cell as it is written, or what is stored already. */
  readonly value?: string | undefined;
}
export const CHANGES = [
  "letters",
  "dates",
  "phones",
  "ids",
  "branches",
] as const;
export interface Change {
  readonly kind: (typeof CHANGES)[number];
  readonly count: number;
  readonly from: string;
  readonly to: string;
}
export interface PeopleFile {
  readonly columns: readonly PersonColumn[];
  /** Also those with a problem, without the cell that has it. */
  readonly people: readonly PersonLine[];
  readonly problems: readonly RowProblem[];
  readonly changes: readonly Change[];
  /** Names of columns that mean nothing here. */
  readonly ignored: readonly string[];
  /** The example of the template is still in it. */
  readonly example: boolean;
  /** Codes that Excel may have taken the first zeros from. */
  readonly bareCodes: readonly string[];
}
/** Why nothing of the file can be used. */
export type FileProblem =
  | {
      readonly code:
        "NO_CODE_COLUMN" | "OPEN_QUOTE" | "NOBODY" | "LOST_LETTERS";
    }
  | { readonly code: "TWO_COLUMNS"; readonly column: PersonColumn }
  | { readonly code: "TOO_MANY"; readonly count: number };

const DATES: ReadonlySet<PersonColumn> = new Set([
  "start_date",
  "end_date",
  "probation_end_date",
  "birth_date",
]);
const PHONES: ReadonlySet<PersonColumn> = new Set(["phone", "emergency_phone"]);
/** Columns where a long number loses digits when Excel shortens it. */
const NUMBERS: ReadonlySet<PersonColumn> = new Set([
  "employee_code",
  "supervisor_code",
  "branch_no",
  "national_id",
  "postal_code",
  "line_id",
  ...PHONES,
]);
/**
 * 1.10E+12, as Excel writes a number that is wider than its column. It always
 * has the plus, so a code such as 1E001 is not one.
 */
const SHORTENED = /^\d([.,]\d+)?e\+\d{2,}$/i;
/** Letters that were lost before the file came here. */
const LOST = /\?{3,}|\uFFFD/;
/** Excel on a Mac puts a line where it has no letter. */
const LOST_NAME = /\?{3,}|\uFFFD|^[_\s.-]{3,}$/;

const digits = (text: string) =>
  text.replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));

const monthNames = new Map(
  (["th-TH", "en-GB", "en-US"] as const).flatMap((locale) =>
    (["short", "long"] as const).flatMap((month) =>
      Array.from(
        { length: 12 },
        (_, index) =>
          [
            new Intl.DateTimeFormat(locale, { month, timeZone: "UTC" })
              .format(new Date(Date.UTC(2024, index, 1)))
              .toLowerCase()
              .replaceAll(".", ""),
            index + 1,
          ] as const,
      ),
    ),
  ),
);

/**
 * 2026-12-31, 31/12/2569, 31.12.2026 or 31 ธ.ค. 2569. The day is first, as
 * people here write it; a month above 12 shows it was not, and is refused.
 */
export function readPersonDate(
  text: string,
): { readonly date: string } | { readonly code: string } {
  const clean = digits(text).replace(/[ T]\d\d?:\d\d(:\d\d)?$/, "");
  if (/^\d{5}$/.test(clean)) return { code: "DATE_NUMBER" };
  const iso = /^(\d{4})[-/](\d\d?)[-/](\d\d?)$/.exec(clean);
  const local = /^(\d\d?)[-/. ](\d\d?)[-/. ](\d+)$/.exec(clean);
  const named = /^(\d\d?)[-/ ]+([^\d\s/-][^\d/-]*?)[-/ ]+(\d+)$/.exec(clean);
  const [year, month, day] = iso
    ? [iso[1]!, Number(iso[2]), Number(iso[3])]
    : local
      ? [local[3]!, Number(local[2]), Number(local[1])]
      : named
        ? [
            named[3]!,
            monthNames.get(
              named[2]!.toLowerCase().replaceAll(".", "").trim(),
            ) ?? 0,
            Number(named[1]),
          ]
        : ["", 0, 0];
  if (year.length === 2) return { code: "DATE_SHORT_YEAR" };
  if (local && month > 12 && day <= 12) return { code: "DATE_MONTH_FIRST" };
  // A year of the Buddhist calendar is 543 more.
  const common = Number(year) >= 2400 ? Number(year) - 543 : Number(year);
  const two = (value: number) => String(value).padStart(2, "0");
  const date = `${common}-${two(month)}-${two(day)}`;
  return isIsoDate(date) && common < 2200 ? { date } : { code: "DATE_UNREAD" };
}

/** A Thai number without its first zero has 9 digits, or 8 for a landline. */
function phoneWithZero(text: string): string {
  return /^[689]\d{8}$/.test(text) || /^[2-57]\d{7}$/.test(text)
    ? `0${text}`
    : text;
}

/** Zeros go back before an ID number only when its check digit agrees. */
function idWithZeros(text: string): string {
  const full = text.padStart(13, "0");
  return /^\d{10,12}$/.test(text) && validThaiNationalId(full) ? full : text;
}

/** The separator that finds most of the known names in the first line. */
function separatorOf(text: string): string {
  const line = text.slice(0, text.indexOf("\n") >>> 0);
  const known = (separator: string) =>
    line
      .split(separator)
      .filter(
        (name) => columnOf(name.replace(/^\uFEFF?"?|"$/g, "")) !== undefined,
      ).length;
  return [",", ";", "\t"].reduce((best, next) =>
    known(next) > known(best) ? next : best,
  );
}

export interface Workplace {
  readonly code: string;
  readonly name: string;
}

export function readPeopleFile(
  source: string,
  encoding: TableEncoding,
  sites: readonly Workplace[],
): PeopleFile | FileProblem {
  const text = source.replace(/\r\n?/g, "\n");
  const records = csvRecords(text, separatorOf(text));
  if (records === null) return { code: "OPEN_QUOTE" };
  const names = records[0] ?? [];
  const header = names.map(columnOf);
  if (!header.includes("employee_code"))
    return {
      code: names.some((name) => LOST_NAME.test(name))
        ? "LOST_LETTERS"
        : "NO_CODE_COLUMN",
    };
  const twice = header.find(
    (column, index) => column !== undefined && header.indexOf(column) !== index,
  );
  if (twice !== undefined) return { code: "TWO_COLUMNS", column: twice };
  const body = records
    .map((cells, index) => ({ cells: cells.map(plain), row: index + 1 }))
    .slice(1)
    .filter(({ cells }) => cells.some((cell) => cell !== ""));
  if (body.length > MAX_PEOPLE) return { code: "TOO_MANY", count: body.length };

  // The name of a workplace does as well, unless two have the same.
  const siteCodes = new Map(
    [
      ...sites
        .filter(
          ({ name }) => sites.filter((site) => site.name === name).length === 1,
        )
        .map(({ name, code }) => [name, code] as const),
      ...sites.map(({ code }) => [code, code] as const),
    ].map(([word, code]) => [word.trim().toLowerCase(), code]),
  );
  const changes = new Map<Change["kind"], Change>();
  const changed = (kind: Change["kind"], from: string, to: string) => {
    const before = changes.get(kind);
    // 03/04 says more about which is the day than 31/12 does.
    const telling = kind === "dates" && /^(0?\d|1[0-2])\D/.test(from);
    const example =
      before && !(telling && !/^(0?\d|1[0-2])\D/.test(before.from))
        ? before
        : { from, to };
    changes.set(kind, {
      kind,
      count: (before?.count ?? 0) + 1,
      from: example.from,
      to: example.to,
    });
  };
  const problems: RowProblem[] = [];
  const people: PersonLine[] = [];
  const seen = new Set<string>();
  const used = new Set<PersonColumn>();
  let example = false;
  for (const { cells, row } of body) {
    const problem = (code: string, column?: PersonColumn, value?: string) =>
      problems.push({ row, code, column, value });
    const at = (column: PersonColumn) => cells[header.indexOf(column)] ?? "";
    if (at("employee_code").toUpperCase() === EXAMPLE_CODE) {
      example = true;
      continue;
    }
    if (cells.slice(header.length).some((cell) => cell !== "")) {
      problem("TOO_MANY_CELLS");
      continue;
    }
    const read: Partial<Record<PersonColumn, string>> = {};
    let right = true;
    for (const [index, column] of header.entries()) {
      const cell = cells[index] ?? "";
      if (column === undefined || column === "status" || cell === "") continue;
      used.add(column);
      if ((column === "display_name" ? LOST_NAME : LOST).test(cell)) {
        // Without the cell, so many such rows are one line to read.
        problem("LETTERS_LOST", column);
        right = false;
        continue;
      }
      let value = cell;
      if (NUMBERS.has(column)) {
        value = digits(cell);
        if (SHORTENED.test(value)) {
          problem("NUMBER_SHORTENED", column, cell);
          right = false;
          continue;
        }
      }
      if (DATES.has(column)) {
        const date = readPersonDate(cell);
        if ("code" in date) {
          problem(date.code, column, cell);
          right = false;
          continue;
        }
        value = date.date;
        if (value !== cell) changed("dates", cell, value);
      } else if (PHONES.has(column)) {
        value = phoneWithZero(value);
        if (value !== cell) changed("phones", cell, value);
      } else if (column === "national_id") {
        value = idWithZeros(value);
        if (value !== cell) changed("ids", cell, value);
      } else if (column === "branch_no" && /^\d{1,4}$/.test(value)) {
        value = value.padStart(5, "0");
        changed("branches", cell, value);
      } else if (column === "site_code")
        value = siteCodes.get(cell.toLowerCase()) ?? cell;
      else value = choiceOf(column, value);
      read[column] = value;
    }
    const code = (read.employee_code ?? "").toUpperCase();
    if (code === "") {
      if (right) problem("VALUE_REQUIRED", "employee_code");
      continue;
    }
    if (seen.has(code)) {
      problem("CSV_CODE_TWICE", "employee_code", code);
      continue;
    }
    seen.add(code);
    if (encoding === "windows-874" && /[ก-๙]/.test(read.display_name ?? ""))
      changed("letters", "", read.display_name!);
    people.push({
      row,
      code,
      name: read.display_name ?? "",
      cells: { ...read, employee_code: code },
    });
  }
  if (people.length === 0 && problems.length === 0) return { code: "NOBODY" };
  const bare = people.filter(({ code }) => /^[1-9]\d*$/.test(code));
  return {
    // A column nobody filled says nothing, and may need a permission.
    columns: header.flatMap((column) =>
      column !== undefined && used.has(column) ? [column] : [],
    ),
    people,
    problems,
    changes: CHANGES.flatMap((kind) => changes.get(kind) ?? []),
    ignored: names.filter(
      (name, index) =>
        header[index] === undefined &&
        (name.trim() !== "" || body.some(({ cells }) => cells[index])),
    ),
    example,
    bareCodes:
      bare.length === people.length &&
      new Set(bare.map(({ code }) => code.length)).size > 1
        ? bare.slice(0, 3).map(({ code }) => code)
        : [],
  };
}

/** A LINE ID that is a phone number, without its first zero. */
export const isBareLineId = (text: string | undefined) =>
  text !== undefined && /^[1-9]\d{8}$/.test(text);

export interface FilePart<Person extends PersonLine = PersonLine> {
  readonly csv: string;
  readonly people: readonly Person[];
}

/** The people as files the server takes, one after the other. */
export function partsOf<Person extends PersonLine>(
  columns: readonly PersonColumn[],
  people: readonly Person[],
): readonly FilePart<Person>[] {
  const line = (cells: readonly string[]) => cells.map(csvField).join(",");
  return Array.from(
    { length: Math.ceil(people.length / MAX_EMPLOYEE_ROWS) },
    (_, index) => {
      const part = people.slice(
        index * MAX_EMPLOYEE_ROWS,
        (index + 1) * MAX_EMPLOYEE_ROWS,
      );
      return {
        people: part,
        csv: [
          line(columns),
          ...part.map(({ cells }) =>
            line(columns.map((column) => cells[column] ?? "")),
          ),
        ].join("\n"),
      };
    },
  );
}
