import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { FloorMapDrawing } from "./FloorMapDrawing";

function entry(
  target: Element,
  width: number,
  height: number,
): ResizeObserverEntry {
  const size = [{ inlineSize: width, blockSize: height }];
  return {
    target,
    contentRect: new DOMRect(0, 0, width, height),
    borderBoxSize: size,
    contentBoxSize: size,
    devicePixelContentBoxSize: size,
  };
}
import { floorMapDemo } from "./storageFloorDemoData";

let resize: ResizeObserverCallback;
let observer: ResizeObserver;
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resize = callback;
        observer = this;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function scene(
  zoom: number,
  focus?: { x: number; y: number },
  showLocationLabels = false,
  square = false,
) {
  const view = renderWithIntl(
    <FloorMapDrawing
      {...floorMapDemo(false, false)}
      widthMm={square ? 10000 : 60000}
      depthMm={square ? 10000 : 120000}
      zones={[]}
      blocks={[]}
      view="plan"
      rotation={0}
      zoom={zoom}
      focus={focus}
      onFocusChange={vi.fn()}
      selectedAreaIndex={undefined}
      onSelectArea={vi.fn()}
      reference={false}
      showLocationLabels={showLocationLabels}
      showPackages={false}
      selectedId={undefined}
      selectedUnit={undefined}
      matchIds={[]}
      searching={false}
      onSelect={vi.fn()}
    >
      Footer metadata
    </FloorMapDrawing>,
    { locale: "en", workspace: false },
  );
  const svg = view.container.querySelector("svg")!;
  const footer = view.container.querySelector("[data-floor-map-footer]")!;
  const scaleRow = view.container.querySelector("[data-map-scale-row]")!;
  return {
    svg,
    scaleRow,
    resize(width: number, height: number, footerHeight: number) {
      act(() =>
        resize(
          [
            entry(svg, width, height),
            entry(footer, width, footerHeight),
            entry(scaleRow, width - 48, 20),
          ],
          observer,
        ),
      );
    },
    floor() {
      return svg
        .querySelector(":scope > g > polygon")!
        .getAttribute("points")!
        .split(" ")
        .map((point) => point.split(",").map(Number));
    },
  };
}

describe("floor viewport fitting", () => {
  it.each([false, true])(
    "reserves the measured wrapping footer below a portrait floor (labels=%s)",
    (labels) => {
      const view = scene(1, undefined, labels);
      for (const footerHeight of [44, 68, 100]) {
        view.resize(294, 476, footerHeight);
        const [, , width, height] = view.svg
          .getAttribute("viewBox")!
          .split(" ")
          .map(Number);
        const unit = width! / 294;
        const ys = view.floor().map((point) => point[1]!);
        expect(Math.min(...ys)).toBeGreaterThanOrEqual(48 * unit - 0.001);
        expect(Math.max(...ys)).toBeLessThanOrEqual(
          height! - (footerHeight + 16) * unit + 0.001,
        );
      }
    },
  );

  it.each([
    [366, 462, 1, undefined],
    [366, 462, 1.25, undefined],
    [366, 462, 2, undefined],
    [366, 462, 1.25, { x: 0, y: -1000 }],
    [366, 462, 1.25, { x: -2000, y: 0 }],
    [1100, 560, 1, undefined],
    [1100, 560, 1.25, undefined],
  ] as const)(
    "keeps the complete width annotation at its projected edge and scale outside the map (%s × %s, zoom %s, focus %j)",
    (width, height, zoom, focus) => {
      const view = scene(zoom, focus, false, true);
      // The row is 28 CSS px in the browser; the observer measures the actual
      // remaining scene, not its parent. Pixel layout still needs browser proof.
      view.resize(width, height - 28, 44);
      const dimension = view.svg.querySelector<SVGTextElement>(
        '[data-floor-dimension="width"]',
      )!;
      const [tx, ty, renderedZoom] = view.svg
        .querySelector(":scope > g")!
        .getAttribute("transform")!
        .match(/-?[\d.]+/g)!
        .map(Number);
      const unit =
        Number(view.svg.getAttribute("viewBox")!.split(" ")[2]) / width;
      const floor = view.floor();
      expect(dimension).toHaveTextContent(/^10 m$/);
      // Includes the pan/zoom projection and preserves the original edge offset:
      // no clamping dimension text into cells to avoid the former scale overlay.
      expect(
        Number(dimension.getAttribute("x")) * renderedZoom! + tx!,
      ).toBeCloseTo(((floor[0]![0]! + floor[1]![0]!) / 2) * zoom + tx!, 8);
      expect(
        Number(dimension.getAttribute("y")) * renderedZoom! + ty!,
      ).toBeCloseTo((floor[0]![1]! - 24 * unit) * zoom + ty!, 8);
      expect(view.svg.querySelector("[data-map-scale-bar]")).toBeNull();
      expect(view.scaleRow.parentElement).toBe(view.svg.parentElement);
      expect(view.scaleRow.contains(view.svg)).toBe(false);
      expect(view.scaleRow).toHaveAttribute("aria-hidden", "true");
      const scaleMm = 5000 / 2 ** Math.ceil(Math.log2(zoom));
      const exactLength =
        (((floor[1]![0]! - floor[0]![0]!) / 10000) * scaleMm * zoom) / unit;
      const bar = view.scaleRow.querySelector("svg")!;
      const path = bar.querySelector("path")!;
      const lineLength = Number(
        path.getAttribute("d")!.match(/h([\d.e+-]+)/)![1],
      );
      expect(lineLength).toBeCloseTo(exactLength, 8);
      expect(Number(bar.getAttribute("width"))).toBeCloseTo(exactLength + 2, 8);
      expect(view.scaleRow).toHaveTextContent(`${scaleMm / 1000} m`);
    },
  );

  it.each([undefined, { x: 4800, y: 10000 }])(
    "keeps the physical center across narrower and taller viewports at low zoom (focus=%s)",
    (focus) => {
      const view = scene(1.25, focus);
      for (const [width, height, footerHeight] of [
        [1390, 397, 44],
        [750, 612, 44],
        [294, 476, 68],
        [1390, 397, 44],
      ]) {
        view.resize(width!, height!, footerHeight!);
        const [, , frameWidth, frameHeight] = view.svg
          .getAttribute("viewBox")!
          .split(" ")
          .map(Number);
        const [tx, ty, zoom] = view.svg
          .querySelector(":scope > g")!
          .getAttribute("transform")!
          .match(/-?[\d.]+/g)!
          .map(Number);
        const centerX = (frameWidth! / 2 - tx!) / zoom!;
        const centerY = (frameHeight! / 2 - ty!) / zoom!;
        const floor = view.floor();
        expect(
          (centerX - floor[0]![0]!) / (floor[1]![0]! - floor[0]![0]!),
        ).toBeCloseTo(0.5 + (focus?.x ?? 0) / 60000, 8);
        expect(
          (centerY - floor[0]![1]!) / (floor[3]![1]! - floor[0]![1]!),
        ).toBeCloseTo(0.5 + (focus?.y ?? 0) / 120000, 8);
      }
    },
  );
});
