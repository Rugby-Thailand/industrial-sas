/** HR amounts are integer satang (THB × 100); rates are integer basis points. */
export const MAX_SATANG = 1_000_000_000_000;
export const BASIS_POINTS = 10_000;

export const isSatang = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= MAX_SATANG;

/** amount × numerator ÷ denominator, rounded half up once, in exact arithmetic. */
export function mulDiv(
  amount: number,
  numerator: number,
  denominator: number,
): number {
  if (
    ![amount, numerator, denominator].every(Number.isSafeInteger) ||
    numerator < 0 ||
    denominator <= 0
  )
    throw new RangeError("mulDiv expects integers and a positive denominator");
  const sign = amount < 0 ? -1n : 1n;
  const exact = BigInt(Math.abs(amount)) * BigInt(numerator);
  const divisor = BigInt(denominator);
  const result = Number(((exact * 2n + divisor) / (divisor * 2n)) * sign);
  if (!Number.isSafeInteger(result)) throw new RangeError("Amount overflow");
  return result;
}

export const percentOf = (amount: number, basisPoints: number) =>
  mulDiv(amount, basisPoints, BASIS_POINTS);

export const sumSatang = (amounts: readonly number[]): number => {
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  if (!Number.isSafeInteger(total)) throw new RangeError("Amount overflow");
  return total;
};

/** "1234.50" without grouping, as files and reports print it. */
export function bahtText(satang: number): string {
  const digits = String(Math.abs(satang)).padStart(3, "0");
  return `${satang < 0 ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
