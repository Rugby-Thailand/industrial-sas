/** Reads the file of a spreadsheet as text, whatever Excel saved it as. */

/** The largest file the browser reads. */
const MAX_BYTES = 2_000_000;

/** How the letters were written; Thai Windows has a code page of its own. */
export type TableEncoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-874";
export type ReadFile =
  | { readonly text: string; readonly encoding: TableEncoding }
  | { readonly problem: "tooLarge" | "notText" };

function decode(bytes: Uint8Array) {
  const as = (encoding: TableEncoding) => ({
    text: new TextDecoder(encoding).decode(bytes),
    encoding,
  });
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return as("utf-16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return as("utf-16be");
  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      encoding: "utf-8" as const,
    };
  } catch {
    // Excel on a Thai Windows saves a plain CSV file this way.
    return as("windows-874");
  }
}

export const decodeTable = (bytes: Uint8Array): string => decode(bytes).text;

/** A workbook is a ZIP file, and an old one starts with these bytes too. */
const isWorkbook = (bytes: Uint8Array) =>
  (bytes[0] === 0x50 && bytes[1] === 0x4b) ||
  (bytes[0] === 0xd0 && bytes[1] === 0xcf);

export async function readTable(file: File): Promise<ReadFile> {
  if (file.size > MAX_BYTES) return { problem: "tooLarge" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  return isWorkbook(bytes) ? { problem: "notText" } : decode(bytes);
}
