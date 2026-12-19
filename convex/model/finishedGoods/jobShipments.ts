/** The AI search's filters. They all mean "in stock". */
export const JOB_SCAN_FILTERS = ["ALL", "UNMAPPED", "MAPPED"] as const;

/**
 * Records-list filters: the AI search's, plus `SHIPPED`. Shipped jobs are
 * hidden by default and shown only under `SHIPPED`. This module stays free of
 * `jobScans.ts` so the records screens do not ship its AI schema and parsers.
 */
export const JOB_SCAN_LIST_FILTERS = [...JOB_SCAN_FILTERS, "SHIPPED"] as const;
export type JobScanListFilter = (typeof JOB_SCAN_LIST_FILTERS)[number];

/** A shipped job can return to stock for this long after it left. */
export const RETURN_TO_STOCK_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_SHIPMENT_REF_LENGTH = 100;

export function canReturnToStock(shippedAt: number, now: number) {
  return now < shippedAt + RETURN_TO_STOCK_WINDOW_MS;
}

/**
 * Whether a scan, or its search row, belongs under a records-list filter.
 * Voided scans are never listed; search rows carry no `voided`, so the scan
 * itself is checked again before it is shown.
 */
export function inJobScanListFilter(
  scan: {
    readonly mapped: boolean;
    readonly shippedAt?: number | undefined;
    readonly voided?: true | undefined;
  },
  filter: JobScanListFilter,
) {
  if (scan.voided) return false;
  if (filter === "SHIPPED") return scan.shippedAt !== undefined;
  if (scan.shippedAt !== undefined) return false;
  return filter === "ALL" || scan.mapped === (filter === "MAPPED");
}
