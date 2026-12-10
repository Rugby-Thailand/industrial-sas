import { getTestMutation } from "@tests/fixtures/convex-mutation";
import { fireEvent, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { renderWithIntl } from "@tests/fixtures/intl-render";

import {
  BUILDING_PERMISSION,
  NAVIGATION_PERMISSION,
} from "../../../convex/model/authorization/navigationPermissions";

import { BuildingSettingsDialog } from "./StorageBuildingEditor";
import { NewBuildingAction } from "./StorageLocationCatalogue";
import { BuildingStatusToggle } from "./BuildingStatusToggle";

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/master-data/storage-layouts",
  Link: ({ href, children, ...rest }: ComponentProps<"a">) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({
    authenticated: true,
    readiness: { kind: "READY_TO_QUERY" },
    organization: { id: "org-1", name: "Demo Co" },
    warehouses: [{ id: "wh-1", code: "BN", name: "Bang Na" }],
    selectedWarehouseId: "wh-1",
    selectable: true,
    complete: true,
    loading: false,
    failed: false,
    denied: false,
    navigationPermissions: [NAVIGATION_PERMISSION.storageLayouts],
    permissionsReady: true,
    selectWarehouse: vi.fn(),
  }),
}));

vi.mock("convex/react", () => ({
  useMutation: getTestMutation,
  useQuery: () => undefined,
}));

const SAMPLE_BUILDING = {
  buildingId: "b-1",
  warehouseId: "wh-1",
  code: "B1",
  name: "Building 1",
  status: "DRAFT" as const,
  version: 1,
  widthMm: 20_000,
  depthMm: 10_000,
  defaultFloorHeightMm: 4_000,
  floorCount: 1,
  totalHeightMm: 4_000,
  grossAreaSqMm: 200_000_000,
  reservedAreaSqMm: 0,
  usableAreaSqMm: 200_000_000,
};

const R = NAVIGATION_PERMISSION.storageLayouts;
const C = BUILDING_PERMISSION.create;
const U = BUILDING_PERMISSION.update;
const D = BUILDING_PERMISSION.archive;
const ACTIVATE = NAVIGATION_PERMISSION.storageLayoutActivate;

describe("Buildings granular action gating (E3.2, Q2)", () => {
  it.each([
    {
      label: "R (read only)",
      grantedCodes: [R],
      expectCreate: false,
      expectUpdate: false,
      expectArchive: false,
      expectActivate: false,
    },
    {
      label: "R+C",
      grantedCodes: [R, C],
      expectCreate: true,
      expectUpdate: false,
      expectArchive: false,
      expectActivate: false,
    },
    {
      label: "R+U",
      grantedCodes: [R, U],
      expectCreate: false,
      expectUpdate: true,
      expectArchive: false,
      expectActivate: false,
    },
    {
      label: "R+D (archive only, no activate)",
      grantedCodes: [R, D],
      expectCreate: false,
      expectUpdate: false,
      expectArchive: true,
      expectActivate: false,
    },
    {
      label: "R+Activate (activate only, no archive)",
      grantedCodes: [R, ACTIVATE],
      expectCreate: false,
      expectUpdate: false,
      expectArchive: false,
      expectActivate: true,
    },
    {
      label: "R+C+U+D+Activate",
      grantedCodes: [R, C, U, D, ACTIVATE],
      expectCreate: true,
      expectUpdate: true,
      expectArchive: true,
      expectActivate: true,
    },
  ])(
    "shows exact granted actions for $label",
    ({
      grantedCodes,
      expectCreate,
      expectUpdate,
      expectArchive,
      expectActivate,
    }) => {
      renderWithIntl(
        <EffectiveGrantsProvider
          value={{
            ready: true,
            permissionMode: "granular",
            grantedCodes,
            switchedOffKeys: [],
          }}
        >
          <div>
            <NewBuildingAction />
            <BuildingSettingsDialog
              warehouseId="wh-1"
              building={SAMPLE_BUILDING}
            />
            <BuildingStatusToggle
              warehouseId="wh-1"
              buildingId="b-1"
              code="B1"
              status="DRAFT"
              sharedControl={{
                loaded: true,
                value: { status: "DRAFT", version: 1, blocked: false },
              }}
            />
          </div>
        </EffectiveGrantsProvider>,
        { locale: "en" },
      );

      // Create
      const newBuilding = screen.queryByTestId("new-building-action");
      if (expectCreate) expect(newBuilding).toBeVisible();
      else expect(newBuilding).toBeNull();

      // Activate / Return to Draft toggle
      const statusToggle = screen.queryByRole("switch");
      if (expectActivate) expect(statusToggle).toBeVisible();
      else expect(statusToggle).toBeNull();

      // Update & Archive inside settings dialog
      const settingsButton = screen.queryByRole("button", {
        name: /building settings|dimensions/i,
      });
      if (expectUpdate || expectArchive) {
        expect(settingsButton).toBeVisible();
        fireEvent.click(settingsButton!);
        const archiveBtn = screen.queryByRole("button", {
          name: /Archive building/i,
        });
        const saveDimsBtn = screen.queryByRole("form", {
          name: /building settings|dimensions/i,
        });
        if (expectUpdate) expect(saveDimsBtn).toBeVisible();
        else expect(saveDimsBtn).toBeNull();
        if (expectArchive) expect(archiveBtn).toBeVisible();
        else expect(archiveBtn).toBeNull();
      } else {
        expect(settingsButton).toBeNull();
      }
    },
  );
});
