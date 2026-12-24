/** Reads the file of a spreadsheet as text, whatever Excel saved it as. */
import { MAX_IMPORT_BYTES } from "../../../../convex/model/stock/importRows";

export type ReadFile =
  { readonly text: string } | { readonly problem: "tooLarge" | "notText" };

export function decodeTable(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Excel on a Thai Windows saves a plain CSV file this way.
    return new TextDecoder("windows-874").decode(bytes);
  }
}

/** A workbook is a ZIP file, and an old one starts with these bytes too. */
const isWorkbook = (bytes: Uint8Array) =>
  (bytes[0] === 0x50 && bytes[1] === 0x4b) ||
  (bytes[0] === 0xd0 && bytes[1] === 0xcf);

export async function readTable(file: File): Promise<ReadFile> {
  if (file.size > MAX_IMPORT_BYTES) return { problem: "tooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  return isWorkbook(bytes)
    ? { problem: "notText" }
    : { text: decodeTable(bytes) };
}
