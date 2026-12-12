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
/** A zone's status disc, drawn in the top layer above every zone. */
const marker = (code: string) =>
  document.querySelector(`[data-marker][data-zone="zone-${code}"]`);

/** Each label's text and its size in screen px at `scale` px/mm. */
const sizes = (name: string, scale: number) =>
  texts(button(name)).map((text) => [
    text.textContent,
    Math.round(Number(text.getAttribute("font-size")) * scale * 10) / 10,
  ]);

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
    expect(marker("Z2")).toBeNull();
    const nearly = marker("Z3");
    expect(nearly).toHaveAttribute("data-marker", "warning");
    expect(nearly?.querySelector("circle")).toHaveClass("fill-surface");
    expect(nearly?.querySelector("svg")).toHaveClass("text-warning");
    const full = marker("Z4");
    expect(full).toHaveAttribute("data-marker", "danger");
    expect(full?.querySelector("svg")).toHaveClass("text-danger");
    // The zone itself still says so, for screen readers.
    expect(button("Z4: step 4")).toHaveAttribute("data-step", "4");
  });

  it("draws status discs above every zone, where taps pass through", () => {
    measure(236);
    // Two zones that share an edge: the left one's corner badge crosses it.
    draw([
      zone("A-02", 4, { widthMm: 1_950, depthMm: 1_650, valueLabel: "96%" }),
      zone("A-03", 2, { xMm: 1_950, widthMm: 1_950, depthMm: 1_650 }),
    ]);
    const layer = marker("A-02")?.parentElement;
    expect(layer).toHaveClass("pointer-events-none");
    expect(layer).toHaveAttribute("aria-hidden", "true");
    // The layer comes after every zone, so the neighbour cannot paint over it.
    expect(layer?.previousElementSibling).toBe(button("A-03: step 2"));
    expect(button("A-02: step 4").querySelector("circle")).toBeNull();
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
    // 60 × 40 px: name and value.
    expect(sizes("BIG: step 2", 0.02)).toEqual([
      ["BIG", 11],
      ["40%", 13],
    ]);
    // 60 × 22 px: one row with the value only.
    expect(sizes("MID: step 2", 0.02)).toEqual([["40%", 13]]);
    // 10 × 10 px: colour only; the zone keeps its name for screen readers.
    expect(sizes("TINY: step 2", 0.02)).toEqual([]);
  });

  it("keeps the same screen size at another zoom", () => {
    // 472 px across 11.8 m: 0.04 px/mm.
    measure(472);
    draw([zone("BIG", 2, { widthMm: 3_000, depthMm: 2_000 })]);
    expect(sizes("BIG: step 2", 0.04)).toEqual([
      ["BIG", 11],
      ["40%", 13],
    ]);
  });

  it("takes its scale from the height when the 28rem cap holds a tall floor", () => {
    // A 10 × 40 m floor draws 17.2 × 47.2 m; at 342 px wide it is capped at
    // 448 px tall, so the drawing scales to 448 / 47,200 px/mm.
    measure(342, 448);
    const scale = 448 / 47_200;
    render(
      <ZoneFillMap
        label="Floor plan"
        building={{ widthMm: 10_000, depthMm: 40_000 }}
        floor={{ widthMm: 10_000, depthMm: 40_000, offsetXMm: 0, offsetYMm: 0 }}
        zones={[zone("BIG", 2, { widthMm: 6_000, depthMm: 4_000 })]}
        onSelect={vi.fn()}
      />,
    );
    expect(sizes("BIG: step 2", scale)).toEqual([
      ["BIG", 11],
      ["40%", 13],
    ]);
  });

  it("keeps the code, the % and the icon in a phone-sized zone", () => {
    // A 43 × 20 m floor of 6 × 5 m zones in a 330 px card: zones of 39 × 32 px.
    measure(330, (330 * 27_740) / 50_740);
    const values = [88, 96, 100];
    render(
      <ZoneFillMap
        label="Floor plan"
        building={{ widthMm: 43_000, depthMm: 20_000 }}
        floor={{ widthMm: 43_000, depthMm: 20_000, offsetXMm: 0, offsetYMm: 0 }}
        zones={values.map((pct, index) =>
          zone(`A-0${index + 1}`, pct >= 95 ? 4 : 3, {
            xMm: 1_000 + index * 7_000,
            yMm: 1_000,
            widthMm: 6_000,
            depthMm: 5_000,
            valueLabel: `${pct}%`,
          }),
        )}
        onSelect={vi.fn()}
      />,
    );
    values.forEach((pct, index) => {
      const target = button(`A-0${index + 1}: step ${pct >= 95 ? 4 : 3}`);
      expect(texts(target).map((text) => text.textContent)).toEqual([
        `A-0${index + 1}`,
        `${pct}%`,
      ]);
      expect(marker(`A-0${index + 1}`)).toHaveAttribute(
        "data-marker",
        pct >= 95 ? "danger" : "warning",
      );
    });
  });

  it("sets the icon before the value in a short zone, never over it", () => {
    measure(236);
    draw([
      zone("SHORT", 4, { widthMm: 3_000, depthMm: 1_100 }),
      zone("SMALL", 4, { xMm: 4_000, widthMm: 1_200, depthMm: 1_200 }),
    ]);
    // 60 × 22 px: the disc, then "80%".
    const short = button("SHORT: step 4");
    const value = Number(texts(short)[0]?.getAttribute("x"));
    const disc = Number(
      marker("SHORT")?.querySelector("circle")?.getAttribute("cx"),
    );
    expect(texts(short).map((text) => text.textContent)).toEqual(["80%"]);
    expect((value - disc) * 0.02).toBeGreaterThanOrEqual(20);
    // 24 × 24 px: the full icon alone still marks the zone.
    const small = button("SMALL: step 4");
    expect(texts(small)).toEqual([]);
    expect(marker("SMALL")).toHaveAttribute("data-marker", "danger");
  });

  it("shows keyboard focus as a solid ring on a surface halo, inside the zone", () => {
    measure(236);
    draw([zone("Z0", 0), zone("Z4", 4)]);
    for (const name of ["Z0: step 0", "Z4: step 4"]) {
      const target = button(name);
      const halo = target.querySelector("rect[data-focus-halo]");
      const ring = target.querySelector("rect[data-focus-ring]");
      expect(halo).toHaveClass(
        "stroke-none",
        "group-focus-visible:stroke-surface",
      );
      expect(halo).toHaveAttribute("stroke-width", "5");
      expect(ring).toHaveClass(
        "stroke-none",
        "group-focus-visible:stroke-ring",
      );
      expect(ring).toHaveAttribute("stroke-width", "3");
      expect(ring).not.toHaveAttribute("stroke-dasharray");
      // Inset 2.5px, so the 5px halo stays inside the zone and no neighbour
      // drawn later covers it.
      const inset =
        (Number(ring?.getAttribute("x")) -
          Number(fill(target)?.getAttribute("x"))) *
        0.02;
      expect(inset).toBeCloseTo(2.5);
    }
  });

  it("measures again when resized, and stops observing when unmounted", () => {
    let resize: () => void = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    measure(118);
    const { unmount } = render(
      <ZoneFillMap
        label="Floor plan"
        building={BUILDING}
        floor={FLOOR}
        zones={[zone("BIG", 2, { widthMm: 3_000, depthMm: 2_000 })]}
        onSelect={vi.fn()}
      />,
    );
    // 30 × 20 px holds no label; 60 × 40 px holds the name and the value.
    expect(texts(button("BIG: step 2"))).toHaveLength(0);
    measure(236);
    act(() => resize());
    expect(texts(button("BIG: step 2"))).toHaveLength(2);
    expect(disconnect).not.toHaveBeenCalled();
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
