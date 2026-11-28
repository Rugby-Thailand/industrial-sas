"use client";

import { useState } from "react";

import { JobScanLinkDialog } from "@/features/finishedGoods/jobScan/JobScanLinkDialog";
import { querySuccess } from "@tests/fixtures/finished-goods-ui";
import { PackingReadFixtureContext } from "./storageConvexStub";

/**
 * The ticket link dialog with synthetic suggestions whose SKU, name and lot
 * are long unbroken codes, for real-browser wrapping checks. Nothing is
 * written: the dialog's link and unlink mutations are not wired here.
 */
const LONG_SKU = "FG-PACKAGING-TRAY-ASSEMBLY-0000000000000001";
const record = {
  id: "fixture-scan-link",
  factoryOrder: "FO-FIXTURE-0001",
  productBarcodeText: LONG_SKU,
  locationText: "Dock",
  mapped: false,
  source: "MANUAL",
  createdAt: 0,
  version: 1,
};
const batch = (id: string, lot: string, quantity: number) => ({
  batchId: id,
  updatedAt: 1,
  revision: 1,
  lot,
  status: "CREATED",
  totalQuantity: quantity,
  lotMatches: id.endsWith("1"),
  linkedElsewhere: false,
});
const candidates = querySuccess({
  version: 1,
  linked: null,
  products: [
    {
      productId: "fixture-product",
      updatedAt: 1,
      sku: LONG_SKU,
      name: "SyntheticTrayWithAVeryLongUnbrokenProductNameForWrapping",
      batches: [
        batch("fixture-batch-000001", "LOT-FO-FIXTURE-0001-REWORK-A", 120),
        batch("fixture-batch-000002", "LOT-FO-FIXTURE-0001-REWORK-B", 80),
      ],
    },
  ],
});
const read = (name: string) =>
  name === "finishedGoods/jobScans:jobScanLinkCandidates"
    ? candidates
    : undefined;

export function JobScanLinkFixture() {
  const [open, setOpen] = useState(true);
  return (
    <PackingReadFixtureContext.Provider value={read}>
      {open ? (
        <JobScanLinkDialog
          record={record as never}
          warehouseId="fixture-warehouse"
          onClose={() => setOpen(false)}
        />
      ) : (
        <p>Closed</p>
      )}
    </PackingReadFixtureContext.Provider>
  );
}
