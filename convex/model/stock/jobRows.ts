/**
 * Jobs as another system lists them: splits an exported table into rows and
 * reads what is written in them. The browser reads the file with it; the
 * server takes the rows and knows nothing about files.
 */
import type { IsoDate } from "../hr/calendar";
import { readNumber } from "./amounts";
import { readDate } from "./importRows";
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

/** The end of a name, or something in brackets behind it: "Qty (pcs)". */
const END = String.raw`\.? *([([/].*)?$`;
const named = (names: string, end = END) =>
  new RegExp(`^(${names})${end}`, "i");
const NO = "(#|(no|number|num|id|code)(?![a-z]))";

/**
 * The columns by their name in Thai or English, tried in this order, the
 * clearest name first: "จำนวนต่อพาเลท" also starts like the number of pieces,
 * and "Job date", "Customer code" and "Ship to" are something else.
 */
const COLUMNS: readonly (readonly [JobColumn, readonly RegExp[]])[] = [
  [
    "number",
    [
      new RegExp(
        `^(job|work ?order|(factory|production) ?order|fo|wo)[ _.-]*${NO}`,
        "i",
      ),
      /^(เลขที่(ใบ)?(งาน|สั่ง)|เลข(ใบ)?งาน)/,
      named("job|work ?order|(factory|production) ?order|fo|wo"),
      named("ใบสั่ง(ผลิต|งาน)?|ใบงาน"),
      new RegExp(`^order[ _.-]*${NO}`, "i"),
    ],
  ],
  ["perPallet", [/(ต่อ|\/) ?พาเลท|per[ _]?pallet|\/ ?pallet/i]],
  [
    "productCode",
    [
      /^รหัส(สินค้า|ชิ้นงาน)/,
      new RegExp(`^(customer'?s? ?)?(part|product|item)[ _.-]*${NO}`, "i"),
      /^sku/i,
    ],
  ],
  [
    "customer",
    [named("ชื่อลูกค้า|customer[ _]?name"), named("ลูกค้า|customer")],
  ],
  [
    "product",
    [
      named("ชื่อ(สินค้า|ชิ้นงาน|งาน)|(part|product|item)[ _]?name"),
      named("สินค้า|ชิ้นงาน|product([ _]?description)?|part"),
      named("(item[ _]?)?description|รายละเอียด(สินค้า)?"),
      named("item|รายการ"),
    ],
  ],
  [
    "deliveryOn",
    [
      /^((วัน(ที่)?|กำหนด)(ส่ง|จัดส่ง)|กำหนดวันส่ง)/,
      /^(deliver\w*|due|ship\w*)[ _.-]*(date|day|on|by)\b/i,
      named("delivery|due"),
    ],
  ],
  [
    "ordered",
    [
      /^(จำนวน(ที่)?(สั่ง|ผลิต)|ยอด(สั่ง|ผลิต))/,
      named("order(ed)?[ _]?(qty|quantity|pieces|pcs)|ordered"),
      named(
        "จำนวน(ชิ้น|ทั้งหมด)?|qty|quantity|pieces|pcs",
        String.raw`(?!.*(พาเลท|pallet))${END}`,
      ),
    ],
  ],
];

/** Which column each cell of a header is; one that nobody knows is left out. */
function columnsOf(cells: readonly string[]) {
  const header: (JobColumn | undefined)[] = cells.map(() => undefined);
  for (const [name, patterns] of COLUMNS)
    for (const pattern of patterns) {
      const at = cells.findIndex(
        (cell, i) => header[i] === undefined && pattern.test(cell),
      );
      if (at < 0) continue;
      header[at] = name;
      break;
    }
  return header;
}

/** ๐ to ๙ as 0 to 9. */
export const latinDigits = (text: string) =>
  text.replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));

/** Excel counts days from the end of 1899. These are 1982 to 2119. */
const EXCEL_DAYS = { first: 30_000, last: 80_000 };
const excelDate = (days: number) =>
  new Date(Date.UTC(1899, 11, 30 + days)).toISOString().slice(0, 10);

const MONTHS = [
  ["jan", "ม.ค.", "มกราคม"],
  ["feb", "ก.พ.", "กุมภาพันธ์"],
  ["mar", "มี.ค.", "มีนาคม"],
  ["apr", "เม.ย.", "เมษายน"],
  ["may", "พ.ค.", "พฤษภาคม"],
  ["jun", "มิ.ย.", "มิถุนายน"],
  ["jul", "ก.ค.", "กรกฎาคม"],
  ["aug", "ส.ค.", "สิงหาคม"],
  ["sep", "ก.ย.", "กันยายน"],
  ["oct", "ต.ค.", "ตุลาคม"],
  ["nov", "พ.ย.", "พฤศจิกายน"],
  ["dec", "ธ.ค.", "ธันวาคม"],
] as const;
const monthOf = (word: string) =>
  1 +
  MONTHS.findIndex(
    ([english, short, long]) =>
      new RegExp(`^${english}[a-z]*\\.?$`, "i").test(word) ||
      word === short ||
      word === long,
  );

const BANGKOK = 7 * 60 * 60 * 1_000;

/**
 * A day as a spreadsheet writes it: 2026-12-31, 31/12/2569, 31-Dec-2026,
 * 31 ธ.ค. 2569, with or without a time, or the number Excel keeps. A time
 * with its zone is the day it is in Thailand. A year of two digits could be
 * either calendar, so it is not read.
 */
export function readDay(text: string): IsoDate | null {
  const typed = latinDigits(text).trim();
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(Z|[+-]\d\d:?\d\d)$/.test(typed)) {
    const at = Date.parse(typed);
    return Number.isNaN(at)
      ? null
      : readDate(new Date(at + BANGKOK).toISOString().slice(0, 10));
  }
  const plain = typed.replace(
    /[ T]+\d\d?:\d\d(:\d\d)?(\.\d+)?( ?(am|pm|น\.))?$/i,
    "",
  );
  const serial = /^(\d{5})(\.\d+)?$/.exec(plain);
  if (serial) {
    const days = Number(serial[1]);
    return days >= EXCEL_DAYS.first && days <= EXCEL_DAYS.last
      ? excelDate(days)
      : null;
  }
  const worded = /^(\d\d?)[ -]+([^\d\s-]+)[ -]+(\d{4})$/.exec(plain);
  if (worded) {
    const month = monthOf(worded[2]!);
    return month ? readDate(`${worded[1]}/${month}/${worded[3]}`) : null;
  }
  return readDate(
    plain
      .replace(/^(\d\d?)-(\d\d?)-(\d{4})$/, "$1/$2/$3")
      .replace(/^(\d{4})[/.](\d\d?)[/.](\d\d?)$/, "$1-$2-$3"),
  );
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

interface Line {
  readonly cells: readonly string[];
  /** Its row in the spreadsheet. */
  readonly line: number;
}

/**
 * The rows of a table with their cells. Quotes hold a cell together only when
 * they stand around all of it, so 2" stays an inch; a cell in quotes may have
 * lines of its own.
 */
function linesOf(text: string, separator: string): Line[] {
  const quoted = new RegExp(
    `"([^"]*(?:""[^"]*)*)" *(?=${separator}|\\r|\\n|$)`,
    "y",
  );
  const plain = new RegExp(`[^${separator}\\r\\n]*`, "y");
  const lines: Line[] = [];
  let cells: string[] = [];
  for (let at = 0, line = 1; ;) {
    quoted.lastIndex = plain.lastIndex = at;
    const inside = quoted.exec(text);
    const cell = inside ?? plain.exec(text)!;
    cells.push(
      (inside ? inside[1]!.replaceAll('""', '"') : cell[0])
        .replace(/\s+/g, " ")
        .trim(),
    );
    at += cell[0].length;
    if (text[at] === separator) {
      at += 1;
      continue;
    }
    if (cells.some(Boolean)) lines.push({ cells, line });
    if (at >= text.length) return lines;
    cells = [];
    line += 1;
    at += text.startsWith("\r\n", at) ? 2 : 1;
  }
}

/**
 * The rows of an exported table, or null when no line names a column with the
 * job numbers and one more: nothing is guessed from the order of the cells.
 */
export function readJobTable(text: string): JobTable | null {
  const content = text.replace(/^\uFEFF/, "");
  let best: { table: Line[]; header: (JobColumn | undefined)[] } | undefined;
  const found = (header: readonly unknown[]) => header.filter(Boolean).length;
  for (const separator of ["\t", ";", ","]) {
    if (!content.includes(separator)) continue;
    const lines = linesOf(content, separator);
    for (const [at, { cells }] of lines.slice(0, HEADER_WITHIN).entries()) {
      const header = columnsOf(cells);
      if (!header.includes("number") || found(header) < 2) continue;
      if (!best || found(header) > found(best.header))
        best = { table: lines.slice(at + 1), header };
      break;
    }
  }
  return best ? read(best.table, best.header) : null;
}

function read(
  lines: readonly Line[],
  header: readonly (JobColumn | undefined)[],
): JobTable {
  const rows: JobRow[] = [];
  const unread: UnreadRow[] = [];
  for (const { cells, line } of lines) {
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
