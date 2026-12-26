import { isSatang } from "../../../../convex/model/hr/money";

/** "฿18,000" or "฿18,000.50", from satang. */
export const formatBaht = (satang: number, locale: string): string =>
  new Intl.NumberFormat(locale === "th" ? "th-TH" : "en-GB", {
    style: "currency",
    currency: "THB",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: satang % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(satang / 100);

const BAHT = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/** Typed baht as satang, or null when it is not an amount. */
export function parseBaht(text: string): number | null {
  const match = BAHT.exec(text.trim());
  if (match === null) return null;
  const satang =
    Number(match[1]!.replaceAll(",", "")) * 100 +
    Number((match[2] ?? "").padEnd(2, "0"));
  return isSatang(satang) ? satang : null;
}

/** Satang as it stands in a form field: "18000" or "18000.50". */
export const bahtInput = (satang: number | undefined): string =>
  satang === undefined
    ? ""
    : satang % 100 === 0
      ? String(satang / 100)
      : (satang / 100).toFixed(2);
