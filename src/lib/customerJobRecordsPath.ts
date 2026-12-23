import { ROUTES } from "./navigation";

/**
 * Scanned records for one customer. With `dueBy`, only what is due by that
 * day in one warehouse, ticked and ready to ship out.
 */
export function customerJobRecordsPath({
  customerId,
  warehouseId,
  dueBy,
}: {
  readonly customerId: string;
  /** The warehouse to show; the current one when left out. */
  readonly warehouseId?: string | undefined;
  /** A business date, `YYYY-MM-DD`. */
  readonly dueBy?: string;
}): string {
  const query = new URLSearchParams({
    scans: JSON.stringify({
      filter: "ALL",
      search: "",
      customerId,
      ...(dueBy ? { dueBy, pick: true } : {}),
    }),
    ...(warehouseId ? { warehouseId } : {}),
  });
  return `${ROUTES.jobScanRecords}?${query}`;
}
