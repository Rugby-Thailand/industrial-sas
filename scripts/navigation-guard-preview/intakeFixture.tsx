"use client";

import { PalletScreen } from "@/features/finishedGoods/PalletScreens";
import {
  measuredPalletDetail,
  querySuccess,
  reservedPalletDetail,
} from "@tests/fixtures/finished-goods-ui";
import { PackingReadFixtureContext } from "./storageConvexStub";
import { CatalogueWorkspaceContext } from "./storageWorkspaceStub";

const storedId = "fixture-intake-stored";
const nextId = "fixture-intake-next";
const batchId = "fixture-intake-batch";

function query(name: string, args: unknown) {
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
      simplePacking: false,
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
