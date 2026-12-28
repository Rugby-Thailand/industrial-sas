/** The switch for paper sheets belongs to the warehouse that is chosen. */
import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const workspace = vi.hoisted(() => ({
  selectedWarehouseId: "a" as string | undefined,
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    selectedWarehouseId: workspace.selectedWarehouseId,
    warehouses: [{ id: "a" }, { id: "b", sheetsOff: true }],
    permissionsReady: true,
    navigationPermissions: [],
  }),
}));
vi.mock("@/components/providers/AiUsageAccessProvider", () => ({
  useAiUsageAccess: () => ({ status: "NONE", permissions: [] }),
}));
vi.mock("@/components/providers/CustomerNavigationAccessProvider", () => ({
  useCustomerNavigationAccess: () => ({ permissions: [] }),
}));
vi.mock("@/components/providers/HrAccessProvider", () => ({
  useHrAccess: () => ({ status: "NONE", permissions: [] }),
}));
vi.mock("@/components/providers/EffectiveGrantsContext", () => ({
  useEffectiveGrants: () => null,
}));

import { SHEETS_OFF } from "@/lib/navigation";
import { useGrantedPermissions } from "./useGrantedPermissions";

it("follows the chosen warehouse", () => {
  const view = renderHook(() => useGrantedPermissions());
  expect(view.result.current).not.toContain(SHEETS_OFF);
  workspace.selectedWarehouseId = "b";
  view.rerender();
  expect(view.result.current).toContain(SHEETS_OFF);
  workspace.selectedWarehouseId = "a";
  view.rerender();
  expect(view.result.current).not.toContain(SHEETS_OFF);
});
