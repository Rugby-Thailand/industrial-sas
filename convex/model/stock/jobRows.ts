/**
 * Jobs as another system lists them: splits an exported table into rows and
 * reads what is written in them. The browser reads the file with it; the
 * server takes the rows and knows nothing about files.
 */
import type { IsoDate } from "../hr/calendar";
import { readNumber } from "./amounts";
import { cellsOf, readDate } from "./importRows";
import { numberKey } from "./packJobs";

/** Jobs of one import. */
export const MAX_JOB_ROWS = 1_000;
/** Rows one call checks or saves. */
export const JOB_ROWS_A_PART = 50;
export const MAX_ROWS_A_CALL = 100;

/**
 * One job as it is listed. What is left out stays as it is in a job that
 * exists; a new job may need it.
 */
export interface JobRow {
  /** Where it stands in what is imported, to find it again. */
  readonly ref: number;
  readonly number: string;
  readonly customer?: string | undefined;
  /** The product's name or SKU. */
  readonly product?: string | undefined;
  /** The customer's own number for the product, or its SKU. */
  readonly productCode?: string | undefined;
  readonly ordered?: number | undefined;
  readonly perPallet?: number | undefined;
  readonly deliveryOn?: IsoDate | undefined;
}

export type JobColumn = Exclude<keyof JobRow, "ref">;

/**
 * The columns by their name in Thai or English, tried in this order:
 * "จำนวนต่อพาเลท" also starts like the number of pieces, and "รหัสสินค้า"
 * holds the word for product.
 */
const COLUMNS: readonly (readonly [JobColumn, RegExp])[] = [
  [
    "number",
    /^(เลขที่(ใบ)?(งาน|สั่ง)|เลข(ใบ)?งาน|ใบสั่ง(ผลิต|งาน)|job(\b|_)|work ?order|factory ?order|order ?(no|number|#)|fo(\b|_))/i,
  ],
  ["perPallet", /(ต่อ|\/) ?พาเลท|^(จำนวน)?ต่อพาเลท|per[ _]?pallet|\/ ?pallet/i],
  [
    "productCode",
    /^(รหัส(สินค้า|ชิ้นงาน)|part ?(no|number|#|code)|product ?code|item ?(code|no)|sku)/i,
  ],
  ["customer", /^(ชื่อ)?ลูกค้า|^customer/i],
  [
    "product",
    /^((ชื่อ)?(สินค้า|ชิ้นงาน)|ชื่องาน|product|part ?name|item|description)/i,
  ],
  [
    "deliveryOn",
    /^((วัน(ที่)?|กำหนด)(ส่ง|จัดส่ง|ส่งของ|ส่งมอบ)|deliver|due|ship)/i,
  ],
  [
    "ordered",
    /^(จำนวน(สั่ง|ผลิต|ชิ้น|ทั้งหมด)?|ยอด(สั่ง|ผลิต)|qty|quantity|ordered|order ?qty|pieces|pcs)/i,
  ],
];

const columnOf = (cell: string) =>
  COLUMNS.find(([, pattern]) => pattern.test(cell.trim()))?.[0];

/** ๐ to ๙ as 0 to 9. */
export const latinDigits = (text: string) =>
  text.replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));

/** Excel counts days from the end of 1899. These are 1982 to 2119. */
const EXCEL_DAYS = { first: 30_000, last: 80_000 };
const excelDate = (days: number) =>
  new Date(Date.UTC(1899, 11, 30 + days)).toISOString().slice(0, 10);

/**
 * A day as a spreadsheet writes it: 2026-12-31, 31/12/2569, 31-12-2026, with
 * or without a time, or the number Excel keeps. A year of two digits could be
 * either calendar, so it is not read.
 */
export function readDay(text: string): IsoDate | null {
  const plain = latinDigits(text)
    .trim()
    .replace(/[ T]\d\d?:\d\d(:\d\d)?(\.\d+)?Z?$/, "");
  const serial = /^(\d{5})(\.\d+)?$/.exec(plain);
  if (serial) {
    const days = Number(serial[1]);
    return days >= EXCEL_DAYS.first && days <= EXCEL_DAYS.last
      ? excelDate(days)
      : null;
  }
  return readDate(plain.replace(/^(\d\d?)-(\d\d?)-(\d{4})$/, "$1/$2/$3"));
}

export interface UnreadRow {
  readonly ref: number;
  readonly number: string;
  readonly problem: {
    readonly code: "ROW_NUMBER" | "ROW_DATE" | "IMPORT_NO_NUMBER";
    readonly values?: Readonly<Record<string, string>>;
  };
}
export interface JobTable {
  readonly rows: readonly JobRow[];
  /** Rows with a cell that cannot be read. */
  readonly unread: readonly UnreadRow[];
  /** The columns that were found. */
  readonly columns: readonly JobColumn[];
}

/** A title or two may stand above the names of the columns. */
const HEADER_WITHIN = 10;

/**
 * The rows of an exported table, or null when no line names a column with the
 * job numbers and one more: nothing is guessed from the order of the cells.
 */
export function readJobTable(text: string): JobTable | null {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r\n|\r|\n/)
    .map((content, i) => ({ content, line: i + 1 }))
    .filter(({ content }) => content.replace(/[\t;,"]/g, "").trim());
  for (const [at, { content }] of lines.slice(0, HEADER_WITHIN).entries()) {
    for (const separator of ["\t", ";", ","]) {
      if (!content.includes(separator)) continue;
      const header = cellsOf(content, separator).map(columnOf);
      if (!header.includes("number") || header.filter(Boolean).length < 2)
        continue;
      return read(lines.slice(at + 1), separator, header);
    }
  }
  return null;
}

function read(
  lines: readonly { readonly content: string; readonly line: number }[],
  separator: string,
  header: readonly (JobColumn | undefined)[],
): JobTable {
  const rows: JobRow[] = [];
  const unread: UnreadRow[] = [];
  for (const { content, line } of lines) {
    const cells = cellsOf(content, separator);
    // The first column of a name counts.
    const cell = (name: JobColumn) => cells[header.indexOf(name)] ?? "";
    const number = latinDigits(cell("number"));
    const refuse = (problem: UnreadRow["problem"]) =>
      unread.push({ ref: line, number, problem });
    if (!numberKey(number)) {
      // A line with a sum or a note under the table has no job on it.
      if (cell("customer") || cell("product") || cell("productCode"))
        refuse({ code: "IMPORT_NO_NUMBER" });
      continue;
    }
    const typed = cell("deliveryOn");
    const deliveryOn = typed ? readDay(typed) : undefined;
    if (deliveryOn === null) {
      refuse({ code: "ROW_DATE", values: { text: typed } });
      continue;
    }
    const numbers = [cell("ordered"), cell("perPallet")];
    const [ordered, perPallet] = numbers.map((text) =>
      text ? readNumber(text, false) : undefined,
    );
    const unclear = numbers.find(
      (text) => text && readNumber(text, false) === null,
    );
    if (unclear !== undefined) {
      refuse({ code: "ROW_NUMBER", values: { text: unclear } });
      continue;
    }
    rows.push({
      ref: line,
      number,
      ...(cell("customer") ? { customer: cell("customer") } : {}),
      ...(cell("product") ? { product: cell("product") } : {}),
      ...(cell("productCode") ? { productCode: cell("productCode") } : {}),
      ...(ordered == null ? {} : { ordered }),
      ...(perPallet == null ? {} : { perPallet }),
      ...(deliveryOn ? { deliveryOn } : {}),
    });
  }
  return { rows, unread, columns: header.filter((name) => name !== undefined) };
}

const sameRow = (a: JobRow, b: JobRow) =>
  (
    [
      "customer",
      "product",
      "productCode",
      "ordered",
      "perPallet",
      "deliveryOn",
    ] as const
  ).every((field) => a[field] === b[field]);

/**
 * One row for each job number. A number that stands twice with the same words
 * counts once; with other words nobody can tell which is right, so neither is
 * taken.
 */
export function oneEach(rows: readonly JobRow[]) {
  const groups = new Map<string, JobRow[]>();
  for (const row of rows) {
    const key = numberKey(row.number);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const single: JobRow[] = [];
  const twice: JobRow[] = [];
  let repeated = 0;
  for (const group of groups.values()) {
    const [first, ...others] = group;
    if (others.every((row) => sameRow(first!, row))) {
      single.push(first!);
      repeated += others.length;
    } else twice.push(...group);
  }
  return { rows: single, twice, repeated };
}
