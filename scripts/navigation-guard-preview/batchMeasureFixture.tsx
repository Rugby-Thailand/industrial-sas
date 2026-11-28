"use client";
import { useState } from "react";
import { BatchManager } from "@/features/finishedGoods/BatchManager";
import { MeasureWorkspaceContext } from "./storageWorkspaceStub";

export function BatchMeasureFixture() {
  const [open, setOpen] = useState(true);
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
        <p>Batch closed</p>
      )}
    </MeasureWorkspaceContext.Provider>
  );
}
