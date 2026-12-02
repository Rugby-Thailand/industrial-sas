import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFStream,
  ParseSpeeds,
} from "pdf-lib";

/** Validate imported bytes without rewriting a signed or incremental source. */
export async function hasPayslipPage(bytes: Uint8Array): Promise<boolean> {
  // The parser can repair a missing trailer. A replacement must be a complete save.
  const trailer = String.fromCharCode(...bytes.slice(-1024));
  const lastSave = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(trailer);
  if (!lastSave || Number(lastSave[1]) >= bytes.length) return false;
  try {
    const document = await PDFDocument.load(bytes, {
      updateMetadata: false,
      throwOnInvalidObject: true,
      parseSpeed: ParseSpeeds.Fastest,
    });
    return document.getPages().some((page) => {
      const contents = page.node.get(PDFName.of("Contents"));
      if (contents) {
        const streams = document.context.lookup(contents);
        if (streams instanceof PDFArray) {
          for (let i = 0; i < streams.size(); i++) streams.lookup(i, PDFStream);
        } else if (!(streams instanceof PDFStream)) return false;
      }
      const { width, height } = page.getSize();
      return (
        Number.isFinite(width) &&
        Number.isFinite(height) &&
        width > 0 &&
        height > 0
      );
    });
  } catch {
    return false;
  }
}
