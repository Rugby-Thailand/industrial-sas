import { isIsoDate } from "./calendar";
/** Strict imported-source validation; no payroll calculations or inference. */
export const MAX_PDF_BYTES = 384 * 1024;
/** Rows of the original single-transaction `payslips:stage` command. */
export const MAX_IMPORT_ROWS = 20;
/**
 * Rows of one staged import (`payslipStaging`). Rows are written as metadata
 * first and their PDFs attached in bounded chunks, so this limit is set by the
 * one metadata-only publish transaction, not by PDF bytes.
 */
export const MAX_STAGED_IMPORT_ROWS = 500;
/** Documented exclusions one staged import may carry. */
export const MAX_STAGED_EXCLUSIONS = 100;
export const PAYSLIP_CSV_HEADER =
  "employee_code,period_from,period_to,payment_date,gross,deductions,net";
export type SourceRow = {
  code: string;
  from: string;
  to: string;
  paymentDate: string;
  gross: number;
  deductions: number;
  net: number;
};

export function satang(text: string): number | null {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const value = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(value) ? value : null;
}

/** Deliberately narrow canonical CSV contract: quoted names are not columns. */
export function parsePayslipCsv(
  csv: string,
  limit: number = MAX_IMPORT_ROWS,
): {
  rows: SourceRow[];
  errors: string[];
} {
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  const errors: string[] = [];
  if (lines[0] !== PAYSLIP_CSV_HEADER)
    return { rows: [], errors: ["CSV_HEADER_INVALID"] };
  if (lines.length < 2 || lines.length > limit + 1)
    return { rows: [], errors: ["CSV_ROW_LIMIT"] };
  const rows: SourceRow[] = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.slice(1).entries()) {
    const [
      code,
      from,
      to,
      paymentDate,
      grossText,
      deductionsText,
      netText,
      ...extra
    ] = line.split(",");
    if (
      !code ||
      code.length > 80 ||
      !isIsoDate(from) ||
      !isIsoDate(to) ||
      from > to ||
      !isIsoDate(paymentDate) ||
      extra.length ||
      grossText === undefined ||
      deductionsText === undefined ||
      netText === undefined
    ) {
      errors.push(`ROW_INVALID:${index + 2}`);
      continue;
    }
    const gross = satang(grossText),
      deductions = satang(deductionsText),
      net = satang(netText);
    if (
      gross === null ||
      deductions === null ||
      net === null ||
      gross - deductions !== net
    ) {
      errors.push(`AMOUNT_INVALID:${index + 2}`);
      continue;
    }
    if (seen.has(code)) {
      errors.push(`EMPLOYEE_DUPLICATE:${index + 2}`);
      continue;
    }
    seen.add(code);
    rows.push({ code, from, to, paymentDate, gross, deductions, net });
  }
  return { rows, errors };
}

export type PayslipExclusion = { rowNumber: number; reason: string };
/** Explicit exclusion never repairs bad data or silently skips a row. The
 * original source stays retained; only the documented included set is parsed. */
export function selectPayslipSource(
  csv: string,
  exclusions: readonly PayslipExclusion[] = [],
  limit: number = MAX_IMPORT_ROWS,
  exclusionLimit: number = limit,
) {
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  if (lines[0] !== PAYSLIP_CSV_HEADER)
    return { rows: [], errors: ["CSV_HEADER_INVALID"], exclusions: [] };
  if (lines.length < 2 || lines.length > limit + 1)
    return { rows: [], errors: ["CSV_ROW_LIMIT"], exclusions: [] };
  if (
    exclusions.length > exclusionLimit ||
    new Set(exclusions.map((row) => row.rowNumber)).size !==
      exclusions.length ||
    exclusions.some(
      (row) =>
        !Number.isSafeInteger(row.rowNumber) ||
        row.rowNumber < 2 ||
        row.rowNumber > lines.length ||
        row.reason.trim().length < 3 ||
        row.reason.trim().length > 500,
    )
  )
    return { rows: [], errors: ["CSV_EXCLUSIONS_INVALID"], exclusions: [] };
  const excluded = new Set(exclusions.map((row) => row.rowNumber));
  const included = lines
    .slice(1)
    .map((line, index) => ({ line, rowNumber: index + 2 }))
    .filter((row) => !excluded.has(row.rowNumber));
  const parsed = parsePayslipCsv(
    [PAYSLIP_CSV_HEADER, ...included.map((row) => row.line)].join("\n"),
    limit,
  );
  return {
    rows: parsed.rows,
    errors: parsed.errors.map((error) => {
      const [code, number] = error.split(":");
      return number === undefined
        ? error
        : `${code}:${included[Number(number) - 2]?.rowNumber ?? number}`;
    }),
    exclusions: exclusions.map((row) => ({
      rowNumber: row.rowNumber,
      employeeCode: (lines[row.rowNumber - 1]?.split(",")[0] ?? "").slice(
        0,
        80,
      ),
      reason: row.reason.trim(),
    })),
  };
}
export function inspectPayslipSource(
  csv: string,
  limit: number = MAX_IMPORT_ROWS,
) {
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  if (
    lines[0] !== PAYSLIP_CSV_HEADER ||
    lines.length < 2 ||
    lines.length > limit + 1
  )
    return [];
  return lines.slice(1).map((line, index) => ({
    rowNumber: index + 2,
    employeeCode: (line.split(",")[0] ?? "").slice(0, 80),
    valid:
      parsePayslipCsv(`${PAYSLIP_CSV_HEADER}\n${line}`).errors.length === 0,
  }));
}

export const utf8Bytes = (text: string) =>
  new TextEncoder().encode(text).length;
/** UTF-8 bytes of the staged payroll CSV the import document retains. */
export const MAX_STAGED_CSV_BYTES = 150 * 1024;
/** UTF-8 bytes of the optional line-items CSV the import document retains. */
export const MAX_LINE_ITEMS_CSV_BYTES = 512 * 1024;
/**
 * Every retained source field of one staged import together. Convex caps a
 * document at 1 MiB; this leaves room for field names, hashes and metadata.
 */
export const MAX_STAGED_SOURCE_BYTES = 768 * 1024;
/**
 * The shared byte budget the browser, the dry run and `begin` all apply, so a
 * source the check accepts can always be stored. Null when within budget.
 */
export function stagedSourceBudget(source: {
  sourceName: string;
  csv: string;
  lineItemsCsv?: string | undefined;
  exclusions?: readonly { rowNumber: number; reason: string }[] | undefined;
}): "PAYSLIP_SOURCE_TOO_LARGE" | null {
  const csv = utf8Bytes(source.csv);
  const lines =
    source.lineItemsCsv === undefined ? 0 : utf8Bytes(source.lineItemsCsv);
  const total =
    utf8Bytes(source.sourceName) +
    csv +
    lines +
    utf8Bytes(JSON.stringify(source.exclusions ?? []));
  return csv > MAX_STAGED_CSV_BYTES ||
    lines > MAX_LINE_ITEMS_CSV_BYTES ||
    total > MAX_STAGED_SOURCE_BYTES
    ? "PAYSLIP_SOURCE_TOO_LARGE"
    : null;
}

/**
 * Optional organization-supplied statement lines (UX-171). Labels and amounts
 * are copied from the employer's own payroll output; nothing here classifies,
 * computes or names a line. The only rule is reconciliation: an employee's
 * EARNING lines sum exactly to the row's gross and DEDUCTION lines exactly to
 * its deductions, in integer satang, or the whole source is refused.
 */
export const PAYSLIP_LINE_ITEMS_HEADER = "employee_code,kind,label,amount";
export const MAX_LINE_ITEMS_PER_ROW = 40;
export const MAX_LINE_ITEM_LABEL = 80;
/** Labels are also bounded in stored UTF-8 bytes (Thai is 3 bytes a char). */
export const MAX_LINE_ITEM_LABEL_BYTES = 240;
export type PayslipLineItem = {
  kind: "EARNING" | "DEDUCTION";
  label: string;
  amount: number;
};
const LINE_KIND: Record<string, PayslipLineItem["kind"]> = {
  earning: "EARNING",
  deduction: "DEDUCTION",
};
/** Lines bind to included rows; lines of explicitly excluded rows are dropped. */
export function parsePayslipLineItems(
  csv: string,
  rows: readonly SourceRow[],
  excludedCodes: ReadonlySet<string> = new Set(),
): { items: Map<string, PayslipLineItem[]>; errors: string[] } {
  const lines = csv.replace(/^﻿/, "").trim().split(/\r?\n/);
  if (lines[0] !== PAYSLIP_LINE_ITEMS_HEADER)
    return { items: new Map(), errors: ["LINE_ITEMS_HEADER_INVALID"] };
  const byCode = new Map(rows.map((row) => [row.code, row]));
  const items = new Map<string, PayslipLineItem[]>();
  const errors: string[] = [];
  for (const [index, line] of lines.slice(1).entries()) {
    const rowNumber = index + 2;
    const [code = "", kindText = "", rawLabel = "", amountText = "", ...extra] =
      line.split(",");
    const kind = Object.hasOwn(LINE_KIND, kindText)
      ? LINE_KIND[kindText]
      : undefined;
    const label = rawLabel.trim();
    const amount = satang(amountText);
    if (
      extra.length ||
      !kind ||
      !label ||
      label.length > MAX_LINE_ITEM_LABEL ||
      utf8Bytes(label) > MAX_LINE_ITEM_LABEL_BYTES ||
      // Plain-text labels only; quoting is not part of this narrow contract.
      /["\u0000-\u001f\u007f]/.test(label) ||
      amount === null
    ) {
      errors.push(`LINE_ITEM_INVALID:${rowNumber}`);
      continue;
    }
    if (!byCode.has(code)) {
      if (!excludedCodes.has(code))
        errors.push(`LINE_ITEM_EMPLOYEE_UNKNOWN:${rowNumber}`);
      continue;
    }
    const list = items.get(code) ?? [];
    if (list.length >= MAX_LINE_ITEMS_PER_ROW) {
      errors.push(`LINE_ITEM_LIMIT:${rowNumber}`);
      continue;
    }
    list.push({ kind, label, amount });
    items.set(code, list);
  }
  for (const [code, list] of items) {
    const row = byCode.get(code)!;
    const sum = (kind: PayslipLineItem["kind"]) =>
      list
        .filter((item) => item.kind === kind)
        .reduce((total, item) => total + item.amount, 0);
    if (sum("EARNING") !== row.gross || sum("DEDUCTION") !== row.deductions)
      errors.push(`LINE_ITEMS_TOTAL_MISMATCH:${code}`);
  }
  return { items: errors.length ? new Map() : items, errors };
}
const lineKey = (items: readonly PayslipLineItem[] | undefined) =>
  JSON.stringify((items ?? []).map((i) => [i.kind, i.label, i.amount]));
export const sameLineItems = (
  a: readonly PayslipLineItem[] | undefined,
  b: readonly PayslipLineItem[] | undefined,
) => lineKey(a) === lineKey(b);

export function pdfBytes(base64: string): Uint8Array | null {
  if (
    !base64 ||
    base64.length > Math.ceil(MAX_PDF_BYTES / 3) * 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      base64,
    )
  )
    return null;
  try {
    const binary = atob(base64);
    if (!binary.startsWith("%PDF-") || binary.length > MAX_PDF_BYTES)
      return null;
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function pdfHash(bytes: Uint8Array): Promise<string> {
  const owned = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", owned);
  return [...new Uint8Array(digest)]
    .map((part) => part.toString(16).padStart(2, "0"))
    .join("");
}

/** Only verified provider JWT claims enter this function; never request args. */
export function freshUntil(
  identity: Record<string, unknown>,
  minutes: number,
  now: number,
): number | null {
  const age = identity.fva;
  const issued = identity.iat;
  if (
    !Array.isArray(age) ||
    age.length !== 2 ||
    !Number.isInteger(age[0]) ||
    age[0] < 0 ||
    !Number.isInteger(age[1]) ||
    age[1] < -1 ||
    !Number.isInteger(minutes) ||
    minutes < 2 ||
    minutes > 15 ||
    typeof issued !== "number" ||
    !Number.isSafeInteger(issued) ||
    issued * 1000 > now + 5000 ||
    typeof identity.sid !== "string" ||
    !identity.sid
  )
    return null;
  // fva is quantized in minutes. Use the oldest possible verification time,
  // and account for time since token issuance, rather than refreshing on reads.
  const expiry = (issued - (age[0] + 1) * 60) * 1000 + minutes * 60_000;
  return expiry > now ? expiry : null;
}
