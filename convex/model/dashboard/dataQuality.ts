/**
 * Inventory dashboard data quality: how much of what the alerts rely on is
 * actually there. Each figure is a share with its count.
 *
 * Jobs in stock:
 * - readable: the ticket's delivery date was read as a real date (`OK`);
 *   the rest are unreadable, missing on the ticket, or saved before ticket
 *   dates were read (no status: "not read yet");
 * - located: saved at a place on the warehouse layout (`mapped`), not as
 *   free text;
 * - AI accepted: saved from an AI read (`source: "AI"`) and never corrected
 *   afterwards (`correctedAt` absent). Edits made before saving are not
 *   recorded, so they count as accepted.
 *
 * Pallets not retired: measured, with a length, width and height.
 */
import { measured } from "../finishedGoods/placement";

export interface QualityScan {
  readonly deliveryDateStatus?: "OK" | "UNREADABLE" | "MISSING";
  readonly mapped: boolean;
  readonly source: "AI" | "BARCODE" | "MANUAL";
  readonly correctedAt?: number;
}

export function jobQuality(scans: readonly QualityScan[]) {
  const counts = {
    total: scans.length,
    dates: { readable: 0, unreadable: 0, missing: 0, notRead: 0 },
    located: 0,
    aiRead: 0,
    aiAccepted: 0,
  };
  for (const scan of scans) {
    const status = scan.deliveryDateStatus;
    if (status === "OK") counts.dates.readable += 1;
    else if (status === "UNREADABLE") counts.dates.unreadable += 1;
    else if (status === "MISSING") counts.dates.missing += 1;
    else counts.dates.notRead += 1;
    if (scan.mapped) counts.located += 1;
    if (scan.source === "AI") {
      counts.aiRead += 1;
      if (scan.correctedAt === undefined) counts.aiAccepted += 1;
    }
  }
  return counts;
}
export type JobQuality = ReturnType<typeof jobQuality>;

export function palletQuality(
  pallets: readonly Parameters<typeof measured>[0][],
) {
  return {
    total: pallets.length,
    measured: pallets.filter((pallet) => measured(pallet)).length,
  };
}
export type PalletQuality = ReturnType<typeof palletQuality>;
