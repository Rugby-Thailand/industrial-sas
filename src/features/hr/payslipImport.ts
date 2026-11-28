import {
  MAX_PDF_BYTES,
  MAX_STAGED_EXCLUSIONS,
  MAX_STAGED_IMPORT_ROWS,
  parsePayslipLineItems,
  pdfBytes,
  pdfHash,
  selectPayslipSource,
  type PayslipExclusion,
  type PayslipLineItem,
  type SourceRow,
} from "../../../convex/model/hr/payslip";
import { PayslipAccessError } from "./payslipClient";

/** Matches `payslipStaging` attach limits. */
export const ATTACH_DOCUMENTS = 8;
const ATTACH_ENCODED_BYTES = 4 * 1024 * 1024;
const MAX_CSV_BYTES = 150_000;
const MAX_LINE_ITEMS_BYTES = 500_000;

export interface PreparedPayslipImport {
  readonly csv: string;
  readonly lineItemsCsv?: string;
  readonly sourceHash: string;
  readonly rows: readonly SourceRow[];
  readonly lineItems: ReadonlyMap<string, readonly PayslipLineItem[]>;
  readonly exclusions: readonly {
    rowNumber: number;
    employeeCode: string;
    reason: string;
  }[];
  /** Hash and size per included row; the bytes stay in `files` until sent. */
  readonly documents: readonly {
    employeeCode: string;
    expectedHash: string;
    byteLength: number;
  }[];
  readonly files: ReadonlyMap<string, File>;
}

/**
 * Bind each original PDF to an exact employee code by its SHA-256, without
 * holding every file's bytes: they are re-read and re-checked per upload
 * chunk, and the server re-hashes them against the staged row.
 */
export async function preparePayslipImport(
  csvFile: File,
  files: readonly File[],
  from: string,
  to: string,
  exclusions: readonly PayslipExclusion[] = [],
  lineItemsFile: File | null = null,
): Promise<PreparedPayslipImport> {
  if (csvFile.size > MAX_CSV_BYTES)
    throw new PayslipAccessError("PAYSLIP_SOURCE_INVALID");
  const csv = await csvFile.text();
  const parsed = selectPayslipSource(
    csv,
    exclusions,
    MAX_STAGED_IMPORT_ROWS,
    MAX_STAGED_EXCLUSIONS,
  );
  if (parsed.exclusions.length && parsed.errors.includes("CSV_ROW_LIMIT"))
    throw new PayslipAccessError("CSV_EXCLUSIONS_INVALID");
  if (parsed.errors.length)
    throw new PayslipAccessError(
      parsed.errors.includes("CSV_HEADER_INVALID")
        ? "CSV_HEADER_INVALID"
        : parsed.errors.includes("CSV_ROW_LIMIT")
          ? "CSV_ROW_LIMIT"
          : parsed.errors.includes("CSV_EXCLUSIONS_INVALID")
            ? "CSV_EXCLUSIONS_INVALID"
            : "PAYSLIP_CSV_INVALID",
    );
  if (parsed.rows.some((row) => row.from !== from || row.to !== to))
    throw new PayslipAccessError("PAYSLIP_PERIOD_MISMATCH");
  let lineItemsCsv: string | undefined;
  let lineItems = new Map<string, PayslipLineItem[]>();
  if (lineItemsFile) {
    if (lineItemsFile.size > MAX_LINE_ITEMS_BYTES)
      throw new PayslipAccessError("PAYSLIP_SOURCE_INVALID");
    lineItemsCsv = await lineItemsFile.text();
    const lines = parsePayslipLineItems(
      lineItemsCsv,
      parsed.rows,
      new Set(parsed.exclusions.map((row) => row.employeeCode)),
    );
    if (lines.errors.length)
      throw new PayslipAccessError("PAYSLIP_LINE_ITEMS_INVALID");
    lineItems = lines.items;
  }
  const codes = new Set([
    ...parsed.rows.map((row) => row.code),
    ...parsed.exclusions.map((row) => row.employeeCode),
  ]);
  if (
    files.length > MAX_STAGED_IMPORT_ROWS + MAX_STAGED_EXCLUSIONS ||
    new Set(files.map((file) => file.name)).size !== files.length ||
    files.some(
      (file) =>
        !file.name.endsWith(".pdf") || !codes.has(file.name.slice(0, -4)),
    )
  )
    throw new PayslipAccessError("PAYSLIP_DOCUMENT_MAPPING_INVALID");
  const documents = [];
  const byCode = new Map<string, File>();
  for (const row of parsed.rows) {
    const file = files.find(
      (candidate) => candidate.name === `${row.code}.pdf`,
    );
    if (!file || file.size > MAX_PDF_BYTES)
      throw new PayslipAccessError("PAYSLIP_DOCUMENT_MAPPING_INVALID");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!pdfBytes(encode(bytes)))
      throw new PayslipAccessError("PAYSLIP_PDF_INVALID");
    documents.push({
      employeeCode: row.code,
      expectedHash: await pdfHash(bytes),
      byteLength: bytes.length,
    });
    byCode.set(row.code, file);
  }
  return {
    csv,
    ...(lineItemsCsv === undefined ? {} : { lineItemsCsv }),
    sourceHash: await pdfHash(new TextEncoder().encode(csv)),
    rows: parsed.rows,
    lineItems,
    exclusions: parsed.exclusions,
    documents,
    files: byCode,
  };
}

function encode(bytes: Uint8Array): string {
  let binary = "";
  for (const part of bytes) binary += String.fromCharCode(part);
  return btoa(binary);
}

/**
 * The next upload chunk: PDFs for still-missing rows, re-read and re-hashed
 * so a file changed on disk since validation is refused before sending.
 */
export async function nextPayslipChunk(
  missing: readonly { employeeCode: string; hash: string }[],
  files: ReadonlyMap<string, File>,
): Promise<{ employeeCode: string; base64: string }[]> {
  const chunk = [];
  let encoded = 0;
  for (const row of missing) {
    if (chunk.length === ATTACH_DOCUMENTS) break;
    const file = files.get(row.employeeCode);
    if (!file || file.size > MAX_PDF_BYTES)
      throw new PayslipAccessError("PAYSLIP_DOCUMENT_MAPPING_INVALID");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if ((await pdfHash(bytes)) !== row.hash)
      throw new PayslipAccessError("PAYSLIP_HASH_MISMATCH");
    const base64 = encode(bytes);
    if (chunk.length && encoded + base64.length > ATTACH_ENCODED_BYTES) break;
    encoded += base64.length;
    chunk.push({ employeeCode: row.employeeCode, base64 });
  }
  return chunk;
}

/** Map chosen PDFs by employee code (EMPLOYEE_CODE.pdf). */
export const payslipFilesByCode = (files: readonly File[]) =>
  new Map(
    files
      .filter((file) => file.name.endsWith(".pdf"))
      .map((file) => [file.name.slice(0, -4), file] as const),
  );

/**
 * Files validated for a staged import, kept in memory only for this tab so
 * the batch card can upload them. A reload clears it; the card then asks
 * for the same PDFs again and resumes with the rows still missing.
 */
export const stagedPayslipFiles = new Map<string, ReadonlyMap<string, File>>();
