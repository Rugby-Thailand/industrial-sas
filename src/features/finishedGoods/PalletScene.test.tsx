import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PalletScene } from "./PalletScene";

const dimensions = { widthMm: 1_200, depthMm: 1_000, heightMm: 1_400 };
const area = { widthMm: 3_000, depthMm: 3_000, heightMm: 3_000 };
const placement = { xMm: 0, yMm: 0, rotation: 0 } as const;

describe("PalletScene", () => {
  it("bounds zoom and resets the complete camera", () => {
    const { container } = render(
      <PalletScene
        dimensions={dimensions}
        area={area}
        placement={placement}
        locale="en"
      />,
    );
    const svg = container.querySelector("svg[data-view]")!;
    const fitted = svg.getAttribute("viewBox");
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeDisabled();
    for (let step = 0; step < 8; step++) {
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    }
    expect(svg).toHaveAttribute("data-camera-zoom", "2.5");
    expect(svg.getAttribute("viewBox")).not.toBe(fitted);
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(svg).toHaveAttribute("data-camera-zoom", "2.25");
    fireEvent.click(screen.getByRole("button", { name: "Rotate view" }));
    fireEvent.click(screen.getByRole("button", { name: "2D plan" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset view" }));
    expect(svg).toHaveAttribute("data-camera-zoom", "1");
    expect(svg).toHaveAttribute("data-camera-rotation", "0");
    expect(svg).toHaveAttribute("data-view", "3d");
    expect(svg).toHaveAttribute("viewBox", fitted);
  });

  it("keeps the camera frame steady when the pallet moves within a location", () => {
    const { container, rerender } = render(
      <PalletScene
        dimensions={dimensions}
        area={area}
        placement={placement}
        locale="en"
      />,
    );
    const originalViewBox = container
      .querySelector("svg[data-view]")
      ?.getAttribute("viewBox");
    rerender(
      <PalletScene
        dimensions={dimensions}
        area={area}
        placement={{ ...placement, xMm: 1_800, yMm: 2_000 }}
        locale="en"
      />,
    );
    expect(container.querySelector("svg[data-view]")).toHaveAttribute(
      "viewBox",
      originalViewBox,
    );
  });

  it("renders invalid measurements safely and explains the correction", () => {
    const { container } = render(
      <PalletScene
        dimensions={{ widthMm: NaN, depthMm: 0, heightMm: Infinity }}
        locale="en"
      />,
    );
    expect(
      screen.getByText("Enter valid dimensions to preview the pallet."),
    ).toBeInTheDocument();
    expect(container.querySelector("svg[data-view]")?.outerHTML).not.toMatch(
      /NaN|Infinity/,
    );
    expect(container.querySelector("svg[data-view]")).toHaveAccessibleName(
      "Pallet preview",
    );
    expect(container.querySelector("svg[data-view]")?.textContent).not.toMatch(
      /1 m|Origin/,
    );
  });

  it("shows reservation collisions with a visible error and distinct occupancy", () => {
    const { container } = render(
      <PalletScene
        dimensions={dimensions}
        area={area}
        placement={placement}
        locale="en"
        occupied={[
          {
            ...dimensions,
            xMm: 0,
            yMm: 0,
            id: "P1",
            label: "P-001",
            status: "RESERVED",
          },
        ]}
      />,
    );
    expect(
      screen.getByText("This position overlaps a stored or reserved pallet"),
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-occupancy="RESERVED"]'),
    ).toBeInTheDocument();
  });

  it("renders tiny and large dimensions with finite bounded SVG coordinates", () => {
    const { container, rerender } = render(
      <PalletScene
        dimensions={{ widthMm: 1, depthMm: 1, heightMm: 1 }}
        locale="th"
      />,
    );
    expect(container.querySelector("svg[data-view]")?.outerHTML).not.toMatch(
      /NaN|Infinity/,
    );
    rerender(
      <PalletScene
        dimensions={{
          widthMm: 100_000_000,
          depthMm: 100_000_000,
          heightMm: 100_000_000,
        }}
        locale="th"
      />,
    );
    expect(container.querySelector("svg[data-view]")?.outerHTML).not.toMatch(
      /NaN|Infinity/,
    );
  });
  it("distinguishes held and physically stored pallets", () => {
    const show = (status: "RESERVED" | "STORED") => (
      <PalletScene
        dimensions={dimensions}
        area={area}
        placement={placement}
        locale="en"
        status={status}
      />
    );
    const { container, rerender } = render(show("RESERVED"));
    expect(
      screen.getByText("Reserved · Awaiting physical storage"),
    ).toBeVisible();
    expect(
      screen.getByRole("group", { name: "Reserved pallet" }),
    ).toBeInTheDocument();
    expect(
      container.querySelector(
        '[data-pallet-status="RESERVED"] [stroke-dasharray]',
      ),
    ).not.toBeNull();
    rerender(show("STORED"));
    expect(screen.getByText("Stored at this position")).toBeVisible();
    expect(
      screen.getByRole("group", { name: "Stored pallet" }),
    ).toBeInTheDocument();
    expect(
      container.querySelector(
        '[data-pallet-status="STORED"] [stroke-dasharray]',
      ),
    ).toBeNull();
  });
  it("draws what a raised pallet stands on", () => {
    const show = (zMm: number) => (
      <PalletScene
        dimensions={dimensions}
        area={area}
        placement={{ ...placement, zMm }}
        locale="en"
      />
    );
    const { container, rerender } = render(show(0));
    const boxes = () => container.querySelectorAll("svg[data-view] > g").length;
    const onFloor = boxes();
    rerender(show(1_500));
    expect(boxes()).toBe(onFloor + 1);
  });
  it("keeps measurement previews as measurement previews when no location is supplied", () => {
    render(<PalletScene dimensions={dimensions} locale="en" />);
    expect(
      screen.getByRole("group", { name: "This pallet" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Stored at this position"),
    ).not.toBeInTheDocument();
  });
});
