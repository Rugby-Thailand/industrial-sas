import { axe } from "jest-axe";
import { fireEvent, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({
  useMutation: () => vi.fn(),
  useQuery: () => undefined,
}));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ children }: { readonly children: ReactNode }) => children,
  useRouter: () => ({ push: vi.fn() }),
}));

import { renderWithIntl } from "@tests/fixtures/intl-render";

import type { StorageZoneRow } from "@/lib/convex/storageLayoutApi";

import { FloorPlan, StorageZonesPanel } from "./StorageLayoutScreens";

it("exposes the offset editor as an accessible group with its unchanged keyboard movement", async () => {
  const onPlacementChange = vi.fn();
  const { container } = renderWithIntl(
    <FloorPlan
      widthMm={8000}
      depthMm={8000}
      heightMm={3000}
      baseWidthMm={10000}
      baseDepthMm={10000}
      baseLabel="Building footprint"
      floorNumber={1}
      offsetXMm={0}
      offsetYMm={0}
      offsetEditing
      onOffsetEditingChange={vi.fn()}
      onPlacementChange={onPlacementChange}
      blocks={[]}
    />,
    { locale: "en", workspace: false },
  );
  const volume = screen.getByRole("group", { name: "3D floor volume" });
  fireEvent.keyDown(
    within(volume).getByRole("button", { name: "Drag floor 1" }),
    { key: "ArrowRight" },
  );
  expect(onPlacementChange).toHaveBeenCalledExactlyOnceWith({
    xMm: 1000,
    yMm: 0,
  });
  expect(await axe(container)).toHaveNoViolations();
});

it("keeps the Thai area, exact-position, and operator controls accessible", async () => {
  const zone: StorageZoneRow = {
    zoneId: "zone-bulk",
    locationId: "location-default",
    code: "DEMO-F01-Z02",
    label: "BULK-A พื้นที่กองขนาดใหญ่",
    qrValue: "ISAS:LOCATION:1:location-default",
    mode: "FLOOR_POSITIONS",
    xMm: 0,
    yMm: 0,
    widthMm: 8_000,
    depthMm: 6_000,
    maxStackHeightMm: 4_000,
    positions: [
      {
        positionId: "position-p12",
        locationId: "location-p12",
        code: "DEMO-F01-Z02-P-12",
        label: "P-12",
        qrValue: "ISAS:LOCATION:1:location-p12",
        kind: "FLOOR",
        isDefault: false,
        xMm: 1_000,
        yMm: 1_000,
        widthMm: 2_000,
        depthMm: 2_000,
        breadcrumb: "Floor 1 › BULK-A › P-12",
        placements: [],
      },
    ],
    placements: [],
  };
  const { container } = renderWithIntl(
    <StorageZonesPanel
      warehouseId="warehouse-a"
      buildingId="building-a"
      floorNumber={1}
      floorWidthMm={20_000}
      floorDepthMm={12_000}
      floorHeightMm={4_000}
      zones={[zone]}
    />,
    { locale: "th", workspace: false },
  );

  expect(await axe(container)).toHaveNoViolations();
});
