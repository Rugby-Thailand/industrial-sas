"use client";
import { useState } from "react";
import { BatchManager } from "@/features/finishedGoods/BatchManager";
import { MeasureWorkspaceContext } from "./storageWorkspaceStub";

export function BatchMeasureFixture() {
  // Open after hydration, as the product page does after an operator action.
  const [open, setOpen] = useState(false);
  return (
    <MeasureWorkspaceContext.Provider value={true}>
      <h1>Batch measurement fixture</h1>
      {open ? (
        <BatchManager
          warehouseId="fixture-warehouse"
          batchId="fixture-batch"
          mode="view"
          onClose={() => setOpen(false)}
        />
      ) : (
        <button type="button" onClick={() => setOpen(true)}>
          Open batch
        </button>
      )}
    </MeasureWorkspaceContext.Provider>
  );
}
