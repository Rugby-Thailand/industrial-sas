"use client";

import { useEffect, useState } from "react";
import { PackingScreen } from "@/features/finishedGoods/PackingScreen";
import { finishedGoodProduct } from "@tests/fixtures/finished-goods-ui";
import { PackingBatchFixtureContext } from "./storageConvexStub";
import { CatalogueWorkspaceContext } from "./storageWorkspaceStub";

const initialBatch = {
  _id: "fixture-packing",
  warehouseId: "fixture-warehouse",
  productId: finishedGoodProduct._id,
  status: "DRAFT",
  revision: 1,
  lot: "LOT-INITIAL",
  totalQuantity: 100,
  storageFormat: "PALLET",
  splitMode: "MANUAL",
  packages: [{ quantity: 100, dimensionsChecked: false }],
};

export function PackingFixture() {
  const [batch, setBatch] = useState(initialBatch);
  useEffect(() => {
    const update = () =>
      setBatch({ ...initialBatch, revision: 2, lot: "LOT-REMOTE" });
    window.addEventListener("packing-fixture-live-revision", update);
    return () =>
      window.removeEventListener("packing-fixture-live-revision", update);
  }, []);
  return (
    <CatalogueWorkspaceContext.Provider value={true}>
      <PackingBatchFixtureContext.Provider
        value={{
          ok: true,
          value: {
            batch,
            editable: true,
            units: [],
            product: {
              ...finishedGoodProduct,
              warehouseId: initialBatch.warehouseId,
            },
          },
        }}
      >
        <PackingScreen batchId={initialBatch._id} />
      </PackingBatchFixtureContext.Provider>
    </CatalogueWorkspaceContext.Provider>
  );
}
