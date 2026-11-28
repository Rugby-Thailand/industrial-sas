"use client";

import { PackageScanScreen } from "@/features/finishedGoods/PackageScanScreen";
import { BatchLabelSheet } from "@/features/finishedGoods/BatchLabelSheet";
import { PalletScreen } from "@/features/finishedGoods/PalletScreens";
import {
  finishedGoodProduct,
  measuredPalletDetail,
  querySuccess,
  reservedPalletDetail,
} from "@tests/fixtures/finished-goods-ui";
import {
  PackingBatchFixtureContext,
  PackingReadFixtureContext,
} from "./storageConvexStub";
import { CatalogueWorkspaceContext } from "./storageWorkspaceStub";

const storedId = "fixture-intake-stored";
const nextId = "fixture-intake-next";
const batchId = "fixture-intake-batch";

function query(name: string, args: unknown, simplePacking = false) {
  const palletId = (args as { palletId?: string }).palletId;
  const stored = palletId === storedId;
  if (name === "finishedGoods/workflow:getPallet") {
    const detail = stored ? reservedPalletDetail : measuredPalletDetail;
    return querySuccess({
      ...detail,
      pallet: {
        ...detail.pallet,
        _id: palletId,
        preparationBatchId: batchId,
        status: stored ? "STORED" : "AWAITING_PLACEMENT",
        code: stored ? "P-002" : "P-003",
      },
    });
  }
  if (name === "finishedGoods/intake:batchIntakeProgress") {
    return querySuccess({
      batchId,
      total: 6,
      row: stored ? 2 : 3,
      measured: 6,
      stored: 2,
      simplePacking,
      currentStored: stored,
      next: stored
        ? {
            palletId: nextId,
            code: "P-003",
            status: "AWAITING_PLACEMENT",
            needsDimensions: false,
            row: 3,
          }
        : null,
    });
  }
  if (name === "finishedGoods/workflow:recommend") {
    return querySuccess({ candidates: [], reasons: [] });
  }
  if (name === "finishedGoods/scanning:resolvePackageCode") {
    const code = (args as { code: string }).code;
    return querySuccess({
      ok: true,
      unit: {
        id: code === "P-002" ? storedId : nextId,
        code,
        productId: finishedGoodProduct._id,
        productName: finishedGoodProduct.name,
        batchId: code === "OTHER" ? "fixture-other-batch" : batchId,
        storageFormat: "PALLET",
        status: "AWAITING_PLACEMENT",
        version: 1,
      },
    });
  }
  if (name === "finishedGoods/scanning:resolveLocationCode") {
    return querySuccess({
      ok: true,
      location: {
        zoneId: "fixture-intake-zone",
        locationId: "fixture-intake-location",
        buildingId: "fixture-intake-building",
        floorId: "fixture-intake-floor",
        code: "ZONE-02",
        name: "Staging A",
        version: "v1",
      },
    });
  }
  if (name === "finishedGoods/scanning:confirmScanAssignment") {
    return querySuccess({
      written: true,
      documentId: "fixture-intake-receipt",
    });
  }
  if (name === "finishedGoods/scanning:getScanAssignment") {
    return querySuccess({
      locationCode: "ZONE-02",
      orderedUnitIds: [storedId],
    });
  }
  return undefined;
}

export function IntakeFixture({ stored }: { stored: boolean }) {
  return (
    <CatalogueWorkspaceContext.Provider value={true}>
      <PackingReadFixtureContext.Provider value={query}>
        <PalletScreen
          palletId={stored ? storedId : nextId}
          view={stored ? "detail" : "storage"}
        />
      </PackingReadFixtureContext.Provider>
    </CatalogueWorkspaceContext.Provider>
  );
}

const querySimple = (name: string, args: unknown) => query(name, args, true);

export function IntakeScanFixture({ unitId }: { unitId?: string | undefined }) {
  return (
    <CatalogueWorkspaceContext.Provider value={true}>
      <PackingReadFixtureContext.Provider value={querySimple}>
        <PackageScanScreen batchId={batchId} {...(unitId ? { unitId } : {})} />
      </PackingReadFixtureContext.Provider>
    </CatalogueWorkspaceContext.Provider>
  );
}

const savedBatch = querySuccess({
  batch: { _id: batchId, simplePacking: true, revision: 3 },
  product: finishedGoodProduct,
  units: Array.from({ length: 6 }, (_, i) => ({
    ...measuredPalletDetail.pallet,
    _id: i === 2 ? nextId : `fixture-intake-label-${i + 1}`,
    code: `P-00${i + 1}`,
    _creationTime: i + 1,
    status: i < 2 ? "STORED" : "AWAITING_PLACEMENT",
  })),
});

export function IntakeLabelsFixture() {
  return (
    <CatalogueWorkspaceContext.Provider value={true}>
      <PackingBatchFixtureContext.Provider value={savedBatch}>
        <BatchLabelSheet batchId={batchId} />
      </PackingBatchFixtureContext.Provider>
    </CatalogueWorkspaceContext.Provider>
  );
}
