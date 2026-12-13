import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiquidGauge } from "./liquidGauge";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const gauge = (value: number) => (
  <LiquidGauge
    size="lg"
    value={value}
    fullPct={95}
    label="Floor used"
    valueText={`${value}% used`}
  />
);
const part = (name: string) =>
  screen
    .getByRole("meter")
    .querySelector<HTMLElement>(`[data-part="${name}"]`)!;

/** A ResizeObserver that reports a laid-out 88 × 112 px tank at once. */
function sized() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe() {
        this.callback(
          [{ contentRect: { width: 88, height: 112 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      disconnect() {}
    },
  );
}

function reducedMotion() {
  const matchMedia = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...matchMedia(query),
    matches: query === "(prefers-reduced-motion: reduce)",
  }));
}

describe("LiquidGauge", () => {
  it("is a read-only meter with its value and the caller's words", () => {
    render(gauge(78.4));
    const meter = screen.getByRole("meter", { name: "Floor used" });
    expect(meter).toHaveAttribute("aria-valuemin", "0");
    expect(meter).toHaveAttribute("aria-valuemax", "100");
    expect(meter).toHaveAttribute("aria-valuenow", "78");
    expect(meter).toHaveAttribute("aria-valuetext", "78.4% used");
    expect(meter).not.toHaveAttribute("tabindex");
    expect(screen.queryByRole("slider")).toBeNull();
    // No text in the tank: the caller prints the value beside it.
    expect(meter).toHaveTextContent("");
  });

  it("shows the first value at rest, not poured from empty", () => {
    render(gauge(60));
    expect(part("liquid").style.clipPath).toBe(
      "polygon(0% calc(40% - 0px),100% calc(40% - 0px),100% 100%,0% 100%)",
    );
  });

  it("fills on the map's scale: neutral, then amber nearly full, red when full", () => {
    const { rerender } = render(gauge(60));
    expect(part("liquid").style.backgroundColor).toBe(
      "var(--token-data-neutral)",
    );
    rerender(gauge(90));
    expect(part("liquid").style.backgroundColor).toBe(
      "var(--token-occupancy-3)",
    );
    rerender(gauge(96));
    expect(part("liquid").style.backgroundColor).toBe(
      "var(--token-occupancy-4)",
    );
  });

  it("animates a laid-out tank, and stops when it unmounts", () => {
    sized();
    const raf = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(7);
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    const { rerender, unmount } = render(gauge(40));
    // The arrival ripple.
    expect(raf).toHaveBeenCalledTimes(1);
    rerender(gauge(80));
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "80");
    unmount();
    expect(cancel).toHaveBeenCalledWith(7);
  });

  it("keeps a flat, still level when motion is reduced", () => {
    sized();
    reducedMotion();
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const { rerender } = render(gauge(30));
    rerender(gauge(70));
    expect(raf).not.toHaveBeenCalled();
    // Laid out, the level is drawn in px: flat at 70% of 112 px.
    const clip = part("liquid").style.clipPath;
    const ys = [...clip.matchAll(/px ([\d.]+)px/g)].map((m) => m[1]);
    expect(new Set(ys.slice(0, -2))).toEqual(new Set(["33.6"]));
  });

  it("works without observers or matchMedia (server-like environments)", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    vi.stubGlobal("IntersectionObserver", undefined);
    vi.stubGlobal("matchMedia", undefined);
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const { rerender } = render(gauge(20));
    rerender(gauge(50));
    // No size to animate in: the new level lands at once.
    expect(raf).not.toHaveBeenCalled();
    expect(part("liquid").style.clipPath).toBe(
      "polygon(0% calc(50% - 0px),100% calc(50% - 0px),100% 100%,0% 100%)",
    );
  });
});
