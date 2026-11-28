"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { ScopedWarehouseGate } from "@/components/system/ScopedWarehouseGate";
import { warehouseScopeParam } from "@/lib/workspace/warehouseScopeParam";

/**
 * Warehouse-scope fixtures. They run below the real WorkspaceProvider and
 * warehouse store (see Shell), with synthetic warehouses FX-A/B/C from the
 * Convex stub. The only write posts to the synthetic /fixture-save.
 */
export function ScopeHubFixture() {
  const { selectedWarehouseId } = useWorkspace();
  return (
    <main className="space-y-2 p-4">
      <h1>Fixture warehouse hub</h1>
      <output data-testid="shared-warehouse">
        {selectedWarehouseId ?? "none"}
      </output>
    </main>
  );
}

export function ScopeTaskFixture() {
  const values = useSearchParams().getAll("warehouseId");
  const requested = warehouseScopeParam(
    values.length === 0 ? undefined : values.length === 1 ? values[0] : values,
  );
  return (
    <ScopedWarehouseGate requestedWarehouseId={requested}>
      {({ warehouseId }) => <ScopeTaskForm warehouseId={warehouseId} />}
    </ScopedWarehouseGate>
  );
}

function ScopeTaskForm({ warehouseId }: { readonly warehouseId: string }) {
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<string>();
  useNavigationDraft({
    dirty: note !== "",
    pending,
    discard: () => setNote(""),
  });
  async function save() {
    setPending(true);
    try {
      await fetch("/fixture-save", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "scope-task", warehouseId, note }),
      });
      setNote("");
      setSaved(warehouseId);
    } finally {
      setPending(false);
    }
  }
  return (
    <main className="space-y-2 p-4">
      <h1>Fixture scoped task</h1>
      <output data-testid="bound-warehouse">{warehouseId}</output>
      <input
        aria-label="Fixture note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <button type="button" disabled={pending} onClick={() => void save()}>
        Save fixture
      </button>
      {saved ? <p role="status">Saved in {saved}</p> : null}
    </main>
  );
}
