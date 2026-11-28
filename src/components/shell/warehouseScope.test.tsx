import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pathname: "/finished-goods",
  selectWarehouse: vi.fn(),
}));
vi.mock("@/i18n/navigation", () => ({ usePathname: () => state.pathname }));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    selectedWarehouseId: "wh-1",
    selectWarehouse: state.selectWarehouse,
  }),
}));

import { useWarehouseScopeSwitch } from "./warehouseScope";

const at = (pathname: string) => {
  state.pathname = pathname;
  return renderHook(() => useWarehouseScopeSwitch()).result.current;
};

beforeEach(() => {
  state.selectWarehouse.mockReset();
});

describe("useWarehouseScopeSwitch", () => {
  it.each(["/dashboard", "/finished-goods", "/master-data/storage-layouts"])(
    "lets the Warehouse hub %s start a guarded change",
    (hub) => {
      const scope = at(hub);
      expect(scope.atHub).toBe(true);
      scope.choose("wh-1");
      expect(state.selectWarehouse).not.toHaveBeenCalled();
      scope.choose("wh-2");
      // The provider's store owns the draft/pending guard from here.
      expect(state.selectWarehouse).toHaveBeenCalledExactlyOnceWith("wh-2");
    },
  );

  it.each([
    ["/finished-goods/pallets/p-1/move", "/finished-goods"],
    ["/finished-goods/new", "/finished-goods"],
    ["/finished-goods/scan", "/finished-goods"],
    ["/finished-goods/scan/records", "/finished-goods"],
    ["/master-data/storage-layouts/b-1", "/master-data/storage-layouts"],
    ["/master-data/customers", "/dashboard"],
    ["/master-data/customers/c-1/edit", "/dashboard"],
    ["/setup", "/dashboard"],
  ])("keeps task or record %s read-only and names hub %s", (path, hub) => {
    const scope = at(path);
    expect(scope.atHub).toBe(false);
    expect(scope.hub).toBe(hub);
    scope.choose("wh-2");
    expect(state.selectWarehouse).not.toHaveBeenCalled();
  });

  it("sends pages outside any Warehouse hub to Home", () => {
    expect(at("/ai-usage")).toMatchObject({ atHub: false, hub: "/dashboard" });
    expect(at("/hr/today")).toMatchObject({ atHub: false, hub: "/dashboard" });
  });
});
