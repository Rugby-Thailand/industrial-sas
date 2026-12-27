/**
 * Stock from a spreadsheet: splits pasted or exported rows and checks what is
 * written in them. The browser and the server use the same rules, so both say
 * the same about a row.
 */
import { isIsoDate, type IsoDate } from "../hr/calendar";
import { amountOk, readNumber } from "./amounts";
import { MAX_LOT } from "./receiving";

/** Rows one check takes. */
export const MAX_IMPORT_ROWS = 200;
/** Pallets one change makes. */
export const MAX_IMPORT_PALLETS = 20;
/** The largest file the browser reads. */
export const MAX_IMPORT_BYTES = 2_000_000;
export const MAX_PIECES = 99_999;
const MAX_PALLETS = 60;

/** One row, with what could be read from it. */
export interface ImportRow {
  /** Its number in the spreadsheet. */
  readonly line: number;
  /** Name or code of the product. */
  readonly product: string;
  /** Pieces on each pallet. */
  readonly pieces: number;
  readonly pallets: number;
  /** Upper case, or "" to make one up. */
  readonly lot: string;
  readonly expiresOn?: IsoDate | undefined;
  /** Code of the place, or "" when they wait for one. */
  readonly place: string;
}
export interface RowProblem {
  /** `errors.<code>` of the message file. */
  readonly code: string;
  readonly values?: Readonly<Record<string, string | number>>;
}
/** What is known of a lot, or an earlier row said about it. */
export interface KnownLot {
  readonly productId: string;
  /** Its name. */
  readonly product?: string | undefined;
  readonly expiresOn?: string | undefined;
}

/** A lot is of one product and has one best-before day, or none. */
export function lotProblem(
  lot: string,
  before: KnownLot,
  row: KnownLot,
): RowProblem | null {
  if (before.productId !== row.productId)
    return {
      code: "LOT_OTHER_PRODUCT",
      values: { lot, product: before.product ?? "" },
    };
  if (!row.expiresOn || before.expiresOn === row.expiresOn) return null;
  return before.expiresOn
    ? { code: "LOT_OTHER_DATE", values: { lot, date: before.expiresOn } }
    : { code: "LOT_WITHOUT_DATE", values: { lot } };
}

type ReadRow =
  | { readonly row: ImportRow; readonly problem?: undefined }
  | {
      readonly line: number;
      /** As it is written, to find the row again. */
      readonly product: string;
      readonly problem: RowProblem;
    };

/**
 * The columns by their name in English or Thai. The number of pallets comes
 * first: "จำนวนพาเลท" also starts like the column with the pieces.
 */
const COLUMNS = {
  pallets: /^(pallets|pallet count|จำนวนพาเลท|พาเลท)/i,
  product: /^(product|item|name|สินค้า)/i,
  pieces: /^(pieces|pcs|qty|quantity|จำนวน)/i,
  lot: /^(lot|batch|ล็อต)/i,
  expiresOn: /^(best|exp|วันหมดอายุ)/i,
  place: /^(spot|location|place|ตำแหน่ง|ช่อง)/i,
} as const;
type Column = keyof typeof COLUMNS;
/** Without a header the columns are in this order. */
const ORDER: readonly Column[] = [
  "product",
  "pieces",
  "pallets",
  "lot",
  "expiresOn",
  "place",
];

/** The cells of one line; a quoted cell may hold the separator. */
export function cellsOf(line: string, separator: string) {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (quoted && char === '"' && line[i + 1] === '"') {
      cell += char;
      i++;
    } else if (char === '"') quoted = !quoted;
    else if (char === separator && !quoted) {
      cells.push(cell.trim());
      cell = "";
    } else cell += char;
  }
  return [...cells, cell.trim()];
}

/**
 * 2027-03-31, 31/03/2027 or 31.03.2027. Thai spreadsheets often write the
 * Buddhist year, which is 543 more.
 */
export function readDate(text: string): IsoDate | null {
  const iso = /^(\d{4})-(\d\d?)-(\d\d?)$/.exec(text);
  const local = /^(\d\d?)[/.](\d\d?)[/.](\d{4})$/.exec(text);
  const [year, month, day] = iso
    ? [iso[1]!, iso[2]!, iso[3]!]
    : local
      ? [local[3]!, local[2]!, local[1]!]
      : ["", "", ""];
  const common = Number(year) >= 2400 ? Number(year) - 543 : Number(year);
  const date = `${common}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isIsoDate(date) ? date : null;
}

/** What is wrong with a row whatever the stock is. */
export function rowProblem(row: ImportRow): RowProblem | null {
  const whole = (value: number, most: number) =>
    Number.isInteger(value) && value >= 1 && value <= most;
  if (!row.product) return { code: "ROW_NO_PRODUCT" };
  // The unit of the product is not known yet, so decimals may be right.
  if (!amountOk(row.pieces, "", MAX_PIECES))
    return { code: "ROW_PIECES", values: { most: MAX_PIECES } };
  if (!whole(row.pallets, MAX_PALLETS))
    return { code: "ROW_PALLETS", values: { most: MAX_PALLETS } };
  if (row.lot.length > MAX_LOT)
    return { code: "LOT_TOO_LONG", values: { most: MAX_LOT } };
  if (row.expiresOn !== undefined && !isIsoDate(row.expiresOn))
    return { code: "ROW_DATE", values: { text: row.expiresOn } };
  return null;
}

/** The filled lines, what separates their cells, and which cell is what. */
function tableOf(text: string) {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r\n|\r|\n/)
    .map((content, i) => ({ content, line: i + 1 }))
    .filter(({ content }) => content.trim());
  const first = lines[0];
  if (!first) return { lines, separator: ";", columns: ORDER };
  const separator =
    ["\t", ";", ","].find((mark) => first.content.includes(mark)) ?? ",";
  const header = cellsOf(first.content, separator).map((cell) =>
    (Object.keys(COLUMNS) as Column[]).find((name) => COLUMNS[name].test(cell)),
  );
  // One product may well be called "Item box", so one match is not a header.
  const named = header.filter(Boolean).length > 1;
  const columns: readonly (Column | undefined)[] = named ? header : ORDER;
  return { lines: lines.slice(named ? 1 : 0), separator, columns };
}

/** The rows of a pasted table or a CSV file, each read on its own. */
export function readRows(text: string): ReadRow[] {
  const { lines, separator, columns } = tableOf(text);
  return lines.map(({ content, line }): ReadRow => {
    const cells = cellsOf(content, separator);
    const cell = (name: Column) => cells[columns.indexOf(name)] ?? "";
    const product = cell("product");
    const typed = cell("expiresOn");
    // Unclear ones are asked about: "1,5" is not 15 pieces.
    const numbers = [cell("pieces"), cell("pallets") || "1"] as const;
    const [pieces, pallets] = numbers.map((text) => readNumber(text, false));
    const unclear = numbers.find(
      (text) => text && readNumber(text, false) === null,
    );
    if (unclear !== undefined)
      return {
        line,
        product,
        problem: { code: "ROW_NUMBER", values: { text: unclear } },
      };
    const row: ImportRow = {
      line,
      product,
      pieces: pieces ?? 0,
      pallets: pallets ?? 0,
      lot: cell("lot").toUpperCase(),
      ...(typed ? { expiresOn: readDate(typed) ?? typed } : {}),
      place: cell("place").toUpperCase(),
    };
    const problem = rowProblem(row);
    return problem ? { line, product, problem } : { row };
  });
}

/** The table without these rows, to go on with the others. */
export function rowsWithout(text: string, lines: ReadonlySet<number>) {
  const rest = text
    .split(/\r\n|\r|\n/)
    .filter((_, i) => !lines.has(i + 1))
    .join("\n");
  return readRows(rest).length ? rest : "";
}

/** The table with one more row at its end, in the columns it has. */
export function withRow(
  text: string,
  row: Partial<Omit<ImportRow, "line">> & Pick<ImportRow, "product">,
) {
  const { separator, columns } = tableOf(text);
  const cells = columns.map((name) => {
    const cell = String((name && row[name]) ?? "");
    return cell.includes(separator) || cell.includes('"')
      ? `"${cell.replaceAll('"', '""')}"`
      : cell;
  });
  const before = text.trimEnd();
  return `${before}${before ? "\n" : ""}${cells.join(separator)}`;
}

/** The lot of goods that came without one: initials, month and its half. */
export function lotFor(product: string, day: IsoDate) {
  const initials = product
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.slice(0, 1).toUpperCase())
    .join("");
  const half = Number(day.slice(8, 10)) < 16 ? "A" : "B";
  return `${initials}-${day.slice(2, 4)}${day.slice(5, 7)}${half}`;
}

/** As many as one table has rows: each may be of another product. */
const MOST_NAMES = 2_000;
/**
 * A name that was made up, and the ones after it: another product may have
 * the same initials, or the same product another date.
 */
export function* lotNames(lot: string) {
  yield lot;
  const [, first, number] = /^(.*?)(?:-(\d{1,4}))?$/.exec(lot)!;
  for (let i = Number(number ?? 1) + 1; i <= MOST_NAMES; i++)
    yield `${first}-${i}`;
}
/** May a row without a lot get this made-up one? Nobody said it is that lot. */
export const sameGoods = (lot: KnownLot, row: KnownLot) =>
  lot.productId === row.productId && lot.expiresOn === row.expiresOn;

/**
 * The changes an import is made in, each with few enough pallets. Make them
 * once and send each with its own request id: a change that is sent again
 * after a failure is then not made twice.
 */
export function importParts<
  T extends { readonly line: number; readonly pallets: number },
>(rows: readonly T[], most = MAX_IMPORT_PALLETS): T[][] {
  const parts: T[][] = [];
  let room = 0;
  for (const row of rows)
    for (let left = row.pallets; left > 0;) {
      if (!room) {
        parts.push([]);
        room = most;
      }
      const pallets = Math.min(left, room);
      parts.at(-1)!.push({ ...row, pallets });
      left -= pallets;
      room -= pallets;
    }
  return parts;
}
