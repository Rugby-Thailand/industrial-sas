/** Printable ASCII fixture with byte-accurate object offsets and optional padding. */
export function payslipPdf(label: string, size?: number) {
  const build = (padBytes: number) => {
    let content = "%PDF-1.7\n";
    const offsets = [0];
    const baseStream = `BT /F1 14 Tf 28 90 Td (${label}) Tj ET\n`;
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
    return content + trailer;
  };
  if (size === undefined) return build(0);
  const base = build(0);
  let pad = Math.max(0, size - base.length);
  let out = build(pad);
  while (out.length !== size && pad >= 0) {
    pad += size - out.length;
    out = build(pad);
  }
  return out;
}
