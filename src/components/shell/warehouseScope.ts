"use client";

import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { usePathname } from "@/i18n/navigation";
import {
  activeNavigationHref,
  ROUTES,
  STATIC_DESTINATIONS,
} from "@/lib/navigation";

/**
 * Where a warehouse may change: Home and the Warehouse module's own menu
 * destinations, never their tasks or records.
 */
const WAREHOUSE_HUBS: readonly string[] = Object.freeze([
  ROUTES.dashboard,
  ...STATIC_DESTINATIONS.filter(
    (entry) => entry.module === "planner" && entry.parent === undefined,
  ).map((entry) => entry.href),
]);

/**
 * Where the warehouse may change. Only on a Warehouse module hub; a task or
 * record page keeps the warehouse it opened with read-only, and names the
 * hub that changes it: the most specific hub its path is under, else Home.
 */
export function useWarehouseScopeSwitch() {
  const pathname = usePathname();
  const workspace = useWorkspace();
  const hub = WAREHOUSE_HUBS.includes(pathname)
    ? pathname
    : (activeNavigationHref(pathname, WAREHOUSE_HUBS) ?? ROUTES.dashboard);
  const atHub = hub === pathname;

  /**
   * The provider's store already routes every choice through the shell's
   * unsaved-work owner: a dirty draft needs consent, a pending write blocks,
   * and a newer choice supersedes an approved older one. This only adds
   * where a change may start.
   */
  function choose(warehouseId: string) {
    if (!atHub || warehouseId === workspace.selectedWarehouseId) return;
    workspace.selectWarehouse(warehouseId);
  }

  return { atHub, hub, choose };
}
