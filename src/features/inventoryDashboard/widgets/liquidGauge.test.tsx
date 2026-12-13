import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { FloorStatusPill, LiquidGauge } from "./liquidGauge";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const gauge = (value: number) => (
  <LiquidGauge
    size="sheet"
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

/** An IntersectionObserver the test drives: `show(false)` scrolls it away. */
function observed() {
  let report: (visible: boolean) => void = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        report = (visible) =>
          callback(
            [{ isIntersecting: visible } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
      }
      observe() {}
      disconnect() {}
    },
  );
  return { show: (visible: boolean) => report(visible) };
}

/** Animation frames on demand, at a screen's refresh rate. */
function frames(hz: number) {
  let queue: FrameRequestCallback[] = [];
  let now = 0;
  let id = 0;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    queue.push(callback);
    return ++id;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
    queue = [];
  });
  return {
    pending: () => queue.length,
    /** Runs frames until the loop stops, or `max` frames; returns the count. */
    run(max = 10_000) {
      let count = 0;
      while (queue.length && count < max) {
        const batch = queue;
        queue = [];
        now += 1000 / hz;
        for (const callback of batch) callback(now);
        count++;
      }
      return count;
    },
  };
}

/** The surface's y values, in px, without the two bottom corners. */
const surface = () =>
  [...part("liquid").style.clipPath.matchAll(/px (-?[\d.]+)px/g)]
    .map((m) => m[1])
    .slice(0, -2);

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

  it.each([60, 120, 144, 240])(
    "pours for a while and comes to rest flat on a %i Hz screen",
    (hz) => {
      sized();
      const loop = frames(hz);
      const { rerender } = render(gauge(20));
      loop.run();
      rerender(gauge(80));
      const ran = loop.run();
      // A real pour, not a jump to the end (it once stopped after 2 frames
      // when a frame was shorter than one physics step).
      expect(ran / hz).toBeGreaterThan(1);
      expect(loop.pending()).toBe(0);
      // At rest: flat at 80% of 112 px.
      expect(new Set(surface())).toEqual(new Set(["22.4"]));
    },
  );

  it("waits offscreen and picks up again when scrolled back", () => {
    sized();
    const view = observed();
    const loop = frames(60);
    const { rerender } = render(gauge(20));
    loop.run();
    rerender(gauge(80));
    loop.run(5);
    expect(loop.pending()).toBe(1);
    view.show(false);
    expect(loop.pending()).toBe(0);
    view.show(true);
    expect(loop.pending()).toBe(1);
    loop.run();
    expect(new Set(surface())).toEqual(new Set(["22.4"]));
  });

  it("treats a value that isn't a number as empty", () => {
    render(gauge(Number.NaN));
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "0");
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

describe("FloorStatusPill", () => {
  const pill = (pct: number, fullPct: number) =>
    renderWithIntl(<FloorStatusPill pct={pct} fullPct={fullPct} />, {
      locale: "en",
    });

  it("says the free share, to one decimal, while calm", () => {
    pill(66.7, 95);
    expect(screen.getByText("33.3% free")).toBeInTheDocument();
  });

  it("goes straight to Full when the full setting is below nearly full", () => {
    pill(80, 70);
    expect(screen.getByText("Full")).toBeInTheDocument();
    expect(screen.queryByText("Nearly full")).toBeNull();
  });

  it("says an empty floor is all free", () => {
    pill(0, 95);
    expect(screen.getByText("100% free")).toBeInTheDocument();
  });

  it("formats the number for Thai", () => {
    cleanup();
    renderWithIntl(<FloorStatusPill pct={66.7} fullPct={95} />, {
      locale: "th",
    });
    expect(screen.getByText("ว่าง 33.3%")).toBeInTheDocument();
  });
});
