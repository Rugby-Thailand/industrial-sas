import { cleanup, screen } from "@testing-library/react";
import { useEffect, type ComponentProps } from "react";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { messagesFor } from "@/i18n/messages";
import type { StorageBuildingRow } from "@/lib/convex/storageLayoutApi";
import { StorageBuildingCatalogue } from "./StorageLayoutScreens";

const state = vi.hoisted(() => ({
  name: "",
  active: new Map<string, number>(),
  maximum: new Map<string, number>(),
}));
const building: StorageBuildingRow = {
  buildingId: "building-a",
  warehouseId: "warehouse-a",
  code: "LONG-BUILDING-LONG-BUILDING-LONG-BUILDING-0001",
  name: "",
  widthMm: 30000,
  depthMm: 20000,
  defaultFloorHeightMm: 4000,
  floorCount: 2,
  totalHeightMm: 8000,
  grossAreaSqMm: 1200000000,
  reservedAreaSqMm: 0,
  usableAreaSqMm: 1200000000,
  status: "DRAFT",
  version: 2,
};
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ userId: "user", orgId: "org" }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    readiness: { kind: "READY_TO_QUERY" },
    permissionsReady: true,
    selectedWarehouseId: "warehouse-a",
    warehouses: [],
    navigationPermissions: [
      "masterData.storageLayout.read",
      "masterData.storageLayout.activate",
    ],
  }),
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, ...props }: ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("convex/react", () => ({
  useMutation: () => vi.fn(),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(ref),
      skipped = args === "skip";
    useEffect(() => {
      if (skipped) return;
      const active = (state.active.get(name) ?? 0) + 1;
      state.active.set(name, active);
      state.maximum.set(name, Math.max(active, state.maximum.get(name) ?? 0));
      return () => {
        state.active.set(name, (state.active.get(name) ?? 0) - 1);
      };
    }, [name, skipped]);
    if (skipped) return undefined;
    const row = { ...building, name: state.name };
    if (name === "storageLayouts/catalogue:buildingOccupancy")
      return {
        ok: true,
        requestId: "test",
        value: { ...row, status: "ACTIVE", blocked: false },
      };
    return {
      ok: true,
      requestId: "test",
      value: {
        status: "ready",
        page:
          name === "storageLayouts/catalogue:listStorageBuildingsPage"
            ? [row]
            : [],
        isDone: true,
        continueCursor: "",
      },
    };
  },
}));
beforeEach(() => {
  localStorage.clear();
  window.history.replaceState({}, "", "/en/master-data/storage-layouts");
  state.active.clear();
  state.maximum.clear();
});
afterEach(() => {
  cleanup();
  expect([...state.active.values()].every((value) => value === 0)).toBe(true);
});
it.each(["th", "en"] as const)(
  "retains the complete long building identity and one shared occupancy subscription (%s)",
  (locale) => {
    state.name =
      locale === "th"
        ? "อาคารจัดเก็บสินค้าสำเร็จรูปฝั่งเหนือสำหรับคลังสินค้าหลัก"
        : "North warehouse annex for packaged finished goods and overflow stock";
    renderWithIntl(<StorageBuildingCatalogue />, { locale, workspace: false });
    const link = screen.getByRole("link", {
      name: `${building.code} ${state.name}`,
    });
    expect(link).toBeVisible();
    expect(link).toHaveAttribute(
      "href",
      "/master-data/storage-layouts/building-a",
    );
    expect(
      screen.getByRole("heading", { level: 2, name: state.name }),
    ).toBeVisible();
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true");
    expect(
      state.maximum.get("storageLayouts/catalogue:buildingOccupancy"),
    ).toBe(1);
    expect(
      state.maximum.get("storageLayouts/catalogue:buildingStatusControl") ?? 0,
    ).toBe(0);
    expect(
      screen.getByRole("textbox", {
        name: messagesFor(locale).StorageLayouts.search,
      }),
    ).toBeVisible();
  },
);
