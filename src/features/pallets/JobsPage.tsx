"use client";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { useEffectiveWarehouse } from "@/lib/workspace/useEffectiveWarehouse";
import { JobsScreen } from "./JobsScreen";

/** The jobs page. A link can name a job of another warehouse, and that one opens. */
export function JobsPage() {
  const { selectedWarehouseId = "" } = useWorkspace();
  const { search } = useBrowserQuery();
  const { warehouseId } = useEffectiveWarehouse(
    selectedWarehouseId,
    new URLSearchParams(search).get("warehouseId") ?? undefined,
  );
  // Until it is the chosen one, the job would be looked for in the wrong one.
  return warehouseId === selectedWarehouseId ? <JobsScreen /> : null;
}
