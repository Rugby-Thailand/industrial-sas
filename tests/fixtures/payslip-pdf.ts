/** Printable ASCII fixture with byte-accurate object offsets and optional padding. */
export function payslipPdf(label: string, size?: number) {
  const baseStream = `BT /F1 14 Tf 28 90 Td (${label}) Tj ET\n`;
  const build = (padBytes: number) => {
    let content = "%PDF-1.7\n";
    const offsets = [0];
    const stream =
      padBytes >= 2
        ? `${baseStream}%${" ".repeat(padBytes - 2)}\n`
        : padBytes === 1
          ? `${baseStream} `
          : baseStream;
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 280 180] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    ];
    for (const [index, object] of objects.entries()) {
      offsets.push(content.length);
      content += `${index + 1} 0 obj\n${object}\nendobj\n`;
    }
    const xref = content.length;
    content += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
    for (const position of offsets.slice(1))
      content += `${String(position).padStart(10, "0")} 00000 n \n`;
    const trailer = `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return { pdf: content + trailer, xref };
  };
  const base = build(0);
  if (size === undefined || size === base.pdf.length) return base.pdf;
  if (!Number.isSafeInteger(size) || size < base.pdf.length)
    throw new RangeError(
      `PDF size must be an integer of at least ${base.pdf.length} bytes`,
    );

  const budget = size - base.pdf.length;
  const digits = (value: number) => String(value).length;
  // Reserve room for decimal widths using the maximum possible stream length
  // and xref offset. A byte left over at a boundary is just PDF whitespace.
  const lengthGrowth =
    digits(baseStream.length + budget) - digits(baseStream.length);
  const xrefGrowth =
    digits(base.xref + budget + lengthGrowth) - digits(base.xref);
  const { pdf } = build(Math.max(0, budget - lengthGrowth - xrefGrowth));
  return pdf + " ".repeat(size - pdf.length);
}
