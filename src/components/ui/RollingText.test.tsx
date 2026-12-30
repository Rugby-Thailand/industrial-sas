import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CountBadge } from "./CountBadge";
import { RollingText } from "./RollingText";

describe("RollingText", () => {
  let animate: ReturnType<typeof vi.fn>;
  let reduced = false;

  beforeEach(() => {
    reduced = false;
    animate = vi.fn(() => ({ cancel: vi.fn() }));
    Element.prototype.animate = animate as unknown as Element["animate"];
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query.includes("no-preference") ? !reduced : reduced,
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
          onchange: null,
        }) as unknown as MediaQueryList,
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("stays still on first render and rolls only when the value changes", () => {
    const view = render(<CountBadge count={3} />);
    expect(animate).not.toHaveBeenCalled();

    view.rerender(<CountBadge count={3} />);
    expect(animate).not.toHaveBeenCalled();

    view.rerender(<CountBadge count={4} />);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("stays still under reduced motion", () => {
    reduced = true;
    const view = render(<RollingText value={1}>1</RollingText>);
    view.rerender(<RollingText value={2}>2</RollingText>);
    expect(animate).not.toHaveBeenCalled();
  });
});
