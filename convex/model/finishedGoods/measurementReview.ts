/** Shared by the measurement commands and the browser recovery UI. */
export const DAY_MS = 24 * 60 * 60 * 1000;
/** Mirrors IDEMPOTENCY_RETENTION_MS (30 days); a test pins the equality. */
export const MEASUREMENT_RECEIPT_RETENTION_MS = 30 * DAY_MS;
/**
 * A review is replayable for retention minus one day, and may be up to one
 * day ahead of the server clock. Every accepted retry then falls inside the
 * lifetime of any receipt the first attempt could have left.
 */
export const MEASUREMENT_REVIEW_WINDOW_MS =
  MEASUREMENT_RECEIPT_RETENTION_MS - DAY_MS;
export const MEASUREMENT_REVIEW_SKEW_MS = DAY_MS;
export function reviewExpired(reviewedAt: number, now: number) {
  return (
    !Number.isSafeInteger(reviewedAt) ||
    reviewedAt > now + MEASUREMENT_REVIEW_SKEW_MS ||
    // At the boundary, the receipt for a maximally future-skewed review may expire.
    now - reviewedAt >= MEASUREMENT_REVIEW_WINDOW_MS
  );
}
