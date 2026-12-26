/** Money as people type and read it. Amounts are whole satang. */

/** What was typed, in satang; null while it is not an amount above zero. */
export function satangOf(text: string): number | null {
  const found = /^(\d{1,9})(?:\.(\d{0,2}))?$/u.exec(
    text.replace(/[\s,฿]/gu, ""),
  );
  if (found === null) return null;
  const satang =
    Number(found[1]) * 100 + Number((found[2] ?? "").padEnd(2, "0"));
  return satang > 0 ? satang : null;
}

/** An amount to write over: no sign and no separators. */
export const amountText = (satang: number): string =>
  satang % 100 === 0 ? String(satang / 100) : (satang / 100).toFixed(2);

/** `฿1,250`, or `฿1,250.50` where there are satang. */
export const baht = (satang: number): string =>
  `฿${(satang / 100).toLocaleString("en-US", {
    minimumFractionDigits: satang % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
