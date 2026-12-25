import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  MapControls,
  MapLegend,
  type MapControlLabels,
  type MapLegendLabels,
} from "./MapControls";

const LABELS: MapControlLabels = {
  view: "View",
  flat: "2D",
  solid: "3D",
  floor: "Floor",
  allFloors: "All",
  camera: "Camera",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  rotate: "Turn",
  fit: "Fit",
  tools: "Tools",
  select: "Select",
  measure: "Measure",
};

function setUp(more: Partial<Parameters<typeof MapControls>[0]> = {}) {
  const camera = {
    zoomBy: vi.fn<(factor: number) => void>(),
    rotateBy: vi.fn(),
    fit: vi.fn(),
  };
  const props = {
    labels: LABELS,
    map: camera,
    view: "3d" as const,
    onViewChange: vi.fn(),
    floors: [
      { key: "1", label: "F1" },
      { key: "2", label: "F2" },
    ],
    floor: null,
    onFloorChange: vi.fn(),
    tool: null,
    onToolChange: vi.fn(),
    ...more,
  };
  render(<MapControls {...props} />);
  return { ...props, camera };
}

describe("MapControls", () => {
  it("changes the view and the floor", () => {
    const { onViewChange, onFloorChange } = setUp();
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "2D" }));
    expect(onViewChange).toHaveBeenCalledWith("2d");
    fireEvent.click(screen.getByRole("radio", { name: "F2" }));
    expect(onFloorChange).toHaveBeenCalledWith("2");
  });
  it("offers all floors in 3D only, and no floors when there is one", () => {
    setUp({ view: "2d", floor: "1" });
    expect(screen.queryByRole("radio", { name: "All" })).toBeNull();
    setUp({ floors: [{ key: "1", label: "Only" }] });
    expect(screen.queryByRole("radio", { name: "Only" })).toBeNull();
  });
  it("moves the camera", () => {
    const { camera } = setUp();
    for (const name of ["Zoom in", "Zoom out", "Turn", "Fit"])
      fireEvent.click(screen.getByRole("button", { name }));
    expect(camera.zoomBy.mock.calls.map(([factor]) => factor > 1)).toEqual([
      true,
      false,
    ]);
    expect(camera.rotateBy).toHaveBeenCalledWith();
    expect(camera.fit).toHaveBeenCalledOnce();
  });
  it("turns a tool on and off again", () => {
    const { onToolChange } = setUp({ tool: "measure" });
    const measure = screen.getByRole("button", { name: "Measure" });
    expect(measure).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(measure);
    expect(onToolChange).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(onToolChange).toHaveBeenLastCalledWith("select");
  });
});

describe("MapLegend", () => {
  const labels: MapLegendLabels = {
    mode: "Colour by",
    modes: { stock: "Stock", fullness: "Full", age: "Age", expiry: "Expiry" },
    only: "Show only",
    entry: (key) => key,
    count: String,
  };
  const setLegend = (more: Partial<Parameters<typeof MapLegend>[0]> = {}) => {
    const props = {
      labels,
      mode: "stock" as const,
      onModeChange: vi.fn(),
      entries: [
        { key: "empty" as const, count: 3 },
        { key: "stored" as const, count: 1200 },
      ],
      only: null,
      onOnlyChange: vi.fn(),
      ...more,
    };
    render(<MapLegend {...props} />);
    return props;
  };

  it("filters, and stops when it is pressed again", () => {
    const { onOnlyChange } = setLegend({ only: "stored" });
    const stored = screen.getByRole("button", { name: "stored 1200" });
    expect(stored).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(stored);
    expect(onOnlyChange).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "empty 3" }));
    expect(onOnlyChange).toHaveBeenLastCalledWith("empty");
  });
  it("changes the colours", () => {
    const { onModeChange } = setLegend();
    fireEvent.click(screen.getByRole("radio", { name: "Age" }));
    expect(onModeChange).toHaveBeenCalledWith("age");
  });
  it("makes room for a note", () => {
    setLegend({ note: "Tap a bright spot" });
    expect(screen.getByText("Tap a bright spot")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
