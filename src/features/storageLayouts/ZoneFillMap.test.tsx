import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZoneFillMap, type OccupancyStep, type ZoneFill } from "./ZoneFillMap";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
});

const BUILDING = { widthMm: 10_000, depthMm: 10_000 };
const FLOOR = { ...BUILDING, offsetXMm: 0, offsetYMm: 0 };

const zone = (
  code: string,
  step: OccupancyStep | null,
  extra: Partial<ZoneFill> = {},
): ZoneFill => ({
  id: `zone-${code}`,
  code,
  xMm: 0,
  yMm: 0,
  widthMm: 2_000,
  depthMm: 2_000,
  step,
  valueLabel: step === null ? "—" : `${step * 20}%`,
  ariaLabel: `${code}: ${step === null ? "unknown" : `step ${step}`}`,
  ...extra,
});

function draw(zones: readonly ZoneFill[], selectedId?: string) {
  const onSelect = vi.fn();
  render(
    <ZoneFillMap
      label="Floor plan"
      building={BUILDING}
      floor={FLOOR}
      zones={zones}
      selectedId={selectedId}
      onSelect={onSelect}
    />,
  );
  return onSelect;
}

const button = (name: string) => screen.getByRole("button", { name });
const fill = (target: Element) => target.querySelector("rect");
const edge = (target: Element) => target.querySelector("rect[data-edge]");
const texts = (target: Element) => [...target.querySelectorAll("text")];

/** Make the map measure as `width` × `height` CSS pixels. */
function measure(width: number, height = width) {
  vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue({
    width,
    height,
  } as DOMRect);
}

describe("ZoneFillMap", () => {
  it("colours each whole zone by its step with that step's label ink", () => {
    const zones = ([0, 1, 2, 3, 4] as const).map((step) =>
      zone(`Z${step}`, step),
    );
    draw([...zones, zone("Z9", null)]);
    for (const step of [0, 1, 2, 3, 4]) {
      const target = button(`Z${step}: step ${step}`);
      expect(target).toHaveAttribute("data-step", String(step));
      expect(fill(target)).toHaveClass(`fill-occupancy-${step}`);
      expect(fill(target)).toHaveAttribute("height", "2000");
      for (const text of texts(target))
        expect(text).toHaveClass(`fill-occupancy-${step}-contrast`);
    }
    const unknown = button("Z9: unknown");
    expect(unknown).not.toHaveAttribute("data-step");
    expect(fill(unknown)).toHaveClass("fill-raised");
    expect(texts(unknown).map((text) => text.textContent)).toContain("—");
  });

  it("gives every zone a strong edge, dashed only when under-used", () => {
    draw([zone("Z0", 0), zone("Z2", 2), zone("Z4", 4)]);
    for (const name of ["Z0: step 0", "Z2: step 2", "Z4: step 4"])
      expect(edge(button(name))).toHaveClass("stroke-border-strong");
    expect(edge(button("Z0: step 0"))).toHaveAttribute(
      "stroke-dasharray",
      "4 3",
    );
    expect(edge(button("Z2: step 2"))).not.toHaveAttribute("stroke-dasharray");
  });

  it("marks nearly full and full zones with an icon in a disc", () => {
    draw([zone("Z2", 2), zone("Z3", 3), zone("Z4", 4)]);
    expect(button("Z2: step 2").querySelector("[data-marker]")).toBeNull();
    const nearly = button("Z3: step 3").querySelector("[data-marker]");
    expect(nearly).toHaveAttribute("data-marker", "warning");
    expect(nearly?.querySelector("circle")).toHaveClass("fill-surface");
    expect(nearly?.querySelector("svg")).toHaveClass("text-warning");
    const full = button("Z4: step 4").querySelector("[data-marker]");
    expect(full).toHaveAttribute("data-marker", "danger");
    expect(full?.querySelector("svg")).toHaveClass("text-danger");
  });

  it("outlines the selected zone", () => {
    draw([zone("Z0", 0), zone("Z1", 1)], "zone-Z0");
    expect(edge(button("Z0: step 0"))).toHaveClass("stroke-text");
    expect(edge(button("Z0: step 0"))).not.toHaveAttribute("stroke-dasharray");
    expect(edge(button("Z1: step 1"))).toHaveClass("stroke-border-strong");
  });

  it("selects a zone by tap, Enter or Space", () => {
    const onSelect = draw([zone("Z1", 1)]);
    const target = button("Z1: step 1");
    fireEvent.click(target);
    fireEvent.keyDown(target, { key: "Enter" });
    fireEvent.keyDown(target, { key: " " });
    fireEvent.keyDown(target, { key: "a" });
    expect(onSelect.mock.calls).toEqual([
      ["zone-Z1"],
      ["zone-Z1"],
      ["zone-Z1"],
    ]);
  });

  it("draws labels at a fixed screen size and drops them from small zones", () => {
    // The 10 m floor plus 9% padding a side is 11.8 m across 236 px: 0.02 px/mm.
    measure(236);
    draw([
      zone("BIG", 2, { widthMm: 3_000, depthMm: 2_000 }),
      zone("MID", 2, { xMm: 4_000, widthMm: 3_000, depthMm: 1_100 }),
      zone("TINY", 2, { xMm: 8_000, widthMm: 500, depthMm: 500 }),
    ]);
    const sizes = (name: string) =>
      texts(button(name)).map((text) => [
        text.textContent,
        Math.round(Number(text.getAttribute("font-size")) * 0.02 * 10) / 10,
      ]);
    // 60 × 40 px: name and value.
    expect(sizes("BIG: step 2")).toEqual([
      ["BIG", 11],
      ["40%", 13],
    ]);
    // 60 × 22 px: the value only.
    expect(sizes("MID: step 2")).toEqual([["40%", 13]]);
    // 10 × 10 px: colour only; the zone keeps its name for screen readers.
    expect(sizes("TINY: step 2")).toEqual([]);
  });

  it("sets the icon beside the value in a short zone, never over it", () => {
    measure(236);
    draw([
      zone("SHORT", 4, { widthMm: 3_000, depthMm: 1_100 }),
      zone("SMALL", 4, { xMm: 4_000, widthMm: 1_200, depthMm: 1_200 }),
    ]);
    // 60 × 22 px: "80%" then the disc, side by side.
    const short = button("SHORT: step 4");
    const value = Number(texts(short)[0]?.getAttribute("x"));
    const disc = Number(short.querySelector("circle")?.getAttribute("cx"));
    expect(texts(short).map((text) => text.textContent)).toEqual(["80%"]);
    expect((disc - value) * 0.02).toBeGreaterThanOrEqual(18);
    // 24 × 24 px: the full icon alone still marks the zone.
    const small = button("SMALL: step 4");
    expect(texts(small)).toEqual([]);
    expect(small.querySelector("[data-marker]")).toHaveAttribute(
      "data-marker",
      "danger",
    );
  });

  it("measures again when the map is resized", () => {
    let resize: () => void = () => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    measure(118);
    draw([zone("BIG", 2, { widthMm: 3_000, depthMm: 2_200 })]);
    // 30 × 22 px holds only the value; 60 × 44 px holds the name too.
    expect(texts(button("BIG: step 2"))).toHaveLength(1);
    measure(236);
    act(() => resize());
    expect(texts(button("BIG: step 2"))).toHaveLength(2);
  });
});
