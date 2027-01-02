"use client";

import type { ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { useEffectiveWarehouse } from "@/lib/workspace/useEffectiveWarehouse";

/**
 * A page that a link can open on something of another warehouse, which is
 * chosen then. Until it is, that would be looked for in the wrong one.
 */
export function LinkedWarehouse({
  children,
}: {
  readonly children: ReactNode;
}) {
  const { selectedWarehouseId = "" } = useWorkspace();
  const { search } = useBrowserQuery();
  const { warehouseId } = useEffectiveWarehouse(
    selectedWarehouseId,
    new URLSearchParams(search).get("warehouseId") ?? undefined,
  );
  return warehouseId === selectedWarehouseId ? children : null;
}
