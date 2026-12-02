/** Printable ASCII fixture with byte-accurate object offsets and optional padding. */
export function payslipPdf(label: string, size?: number) {
  let content = "%PDF-1.7\n";
  const offsets = [0];
  const stream = `BT /F1 14 Tf 28 90 Td (${label}) Tj ET\n`;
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
  return (
    content +
    " ".repeat(
      size === undefined ? 0 : size - content.length - trailer.length,
    ) +
    trailer
  );
}
