/**
 * The USD/THB reference rate from Frankfurter: the web's AI usage estimate
 * (src/lib/aiUsage/estimateSources.ts) and the daily rate Staff LINE agent
 * spend is priced at (convex/chat/usdThbRate.ts) read it with this one
 * parser. Pure: any value that fails validation is refused, never replaced.
 */
export const FX_SOURCE_URL = "https://api.frankfurter.dev/v2/rate/usd/thb";

export interface FxQuote {
  /** THB per 1 USD as published. */
  readonly rate: number;
  /** The publisher's rate date (YYYY-MM-DD); it can trail weekends. */
  readonly date: string;
  /** When this server fetched and validated it (epoch ms). */
  readonly fetchedAt: number;
}

const DAY_MS = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** A real calendar date, not after the day following `notAfter`. */
function validDate(value: unknown, notAfter: number): value is string {
  if (typeof value !== "string") return false;
  const match = DATE.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const time = Date.UTC(y, m - 1, d);
  const back = new Date(time);
  return (
    back.getUTCFullYear() === y &&
    back.getUTCMonth() === m - 1 &&
    back.getUTCDate() === d &&
    y >= 1999 &&
    time <= notAfter + DAY_MS
  );
}

/**
 * The Frankfurter `/v2/rate/usd/thb` answer, e.g.
 * `{"date":"2026-10-11","base":"USD","quote":"THB","rate":33.583}`.
 * Null unless it is exactly USD→THB with a finite, plausible rate and a
 * valid date.
 */
export function parseFxQuote(
  payload: unknown,
  fetchedAt: number,
): FxQuote | null {
  if (
    payload === null ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !finite(fetchedAt) ||
    !Number.isInteger(fetchedAt) ||
    fetchedAt <= 0
  )
    return null;
  const record = payload as Record<string, unknown>;
  if (record.base !== "USD" || record.quote !== "THB") return null;
  const rate = record.rate;
  if (!finite(rate) || rate <= 0 || rate >= 1000) return null;
  if (!validDate(record.date, fetchedAt)) return null;
  return Object.freeze({ rate, date: record.date, fetchedAt });
}

/** Re-validates a stored quote before it is trusted. */
export function revalidateFxQuote(value: unknown): FxQuote | null {
  if (value === null || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  return parseFxQuote(
    { base: "USD", quote: "THB", rate: record.rate, date: record.date },
    record.fetchedAt as number,
  );
}
