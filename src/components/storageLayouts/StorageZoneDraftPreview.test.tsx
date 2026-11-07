import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { axe } from "jest-axe";
import { StorageZoneDraftPreview } from "./StorageZoneDraftPreview";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

describe("reserved draft color preview", () => {
  it("exposes the draggable control inside an accessible group and supports keyboard movement", async () => {
    const onPositionChange = vi.fn();
    const { container } = render(
      <StorageZoneDraftPreview
        floorWidthMm={10000}
        floorDepthMm={10000}
        floorHeightMm={3000}
        zoneX="2"
        zoneY="2"
        zoneWidth="2"
        zoneDepth="2"
        stackHeight="3"
        zones={[]}
        onPositionChange={onPositionChange}
      />,
    );
    expect(
      screen.getByRole("group", { name: "storageZonePreview" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("button", { name: "dragStorageZone" }), {
      key: "ArrowRight",
    });
    expect(onPositionChange).toHaveBeenCalledWith({ xMm: 2100, yMm: 2000 });
    expect(await axe(container)).toHaveNoViolations();
  });
  it("carries draft and surrounding area colors when switching views", () => {
    const { container } = render(
      <StorageZoneDraftPreview
        floorWidthMm={10000}
        floorDepthMm={10000}
        floorHeightMm={3000}
        zoneX="2"
        zoneY="2"
        zoneWidth="2"
        zoneDepth="2"
        stackHeight="3"
        zones={[]}
        variant="reserved"
        selectedColor="#123456"
        selectedLabel="Office"
        reservedBlocks={[
          {
            id: "walkway",
            label: "Walkway",
            color: "#FFFFCC",
            xMm: 0,
            yMm: 0,
            widthMm: 1000,
            depthMm: 1000,
          },
        ]}
        onPositionChange={vi.fn()}
      />,
    );
    const expectColors = () => {
      expect(
        container.querySelector('[data-area-color="#123456"] text'),
      ).toHaveTextContent("Office");
      expect(
        container.querySelector('[data-area-color="#FFFFCC"] title'),
      ).toHaveTextContent("Walkway");
      expect(container.querySelector("ul")).toHaveTextContent("Office");
      expect(container.querySelector("ul")).toHaveTextContent("Walkway");
    };
    expectColors();
    // Context names stay in the tooltip and full visible legend; only the 3D
    // floating copy is omitted so it cannot obscure the selected draft.
    expect(
      container.querySelector('[data-area-color="#FFFFCC"] text'),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "planView" }));
    expectColors();
    expect(
      container.querySelector('[data-area-color="#FFFFCC"] text'),
    ).toHaveTextContent("Walkway");
  });
});
