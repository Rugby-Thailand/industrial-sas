/** Fewer digits than this end too many numbers to find one among them. */
export const FEWEST_DIGITS = 3;

/**
 * The digits of what somebody typed of a pallet number, with Thai digits as
 * any others. Empty while there are too few.
 */
export function palletDigits(text: string): string {
  const digits = text
    .replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50))
    .replace(/\D/g, "")
    // Longer than any number there is.
    .slice(-9);
  return digits.length < FEWEST_DIGITS ? "" : digits;
}
