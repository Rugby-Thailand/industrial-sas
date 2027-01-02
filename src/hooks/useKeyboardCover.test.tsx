import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useKeyboardCover } from "./useKeyboardCover";

class Viewport extends EventTarget {
  height = 740;
  offsetTop = 0;
  scale = 1;
}
let viewport: Viewport;
const change = (
  next: Partial<Pick<Viewport, "height" | "offsetTop" | "scale">>,
  event = "resize",
) =>
  act(() => {
    Object.assign(viewport, next);
    viewport.dispatchEvent(new Event(event));
  });
const Probe = () => <output>{useKeyboardCover()}</output>;
const covered = () => screen.getByRole("status").textContent;

beforeEach(() => {
  viewport = new Viewport();
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerHeight", 740);
});
afterEach(() => vi.unstubAllGlobals());

it("measures what the keyboard covers, and less when the page moved up", () => {
  render(<Probe />);
  expect(covered()).toBe("0");
  change({ height: 420 });
  expect(covered()).toBe("320");
  change({ offsetTop: 100 }, "scroll");
  expect(covered()).toBe("220");
  change({ height: 740, offsetTop: 0 });
  expect(covered()).toBe("0");
});

it("ignores the browser's toolbars and zooming", () => {
  render(<Probe />);
  change({ height: 660 });
  expect(covered()).toBe("0");
  change({ height: 370, scale: 2 });
  expect(covered()).toBe("0");
});

it("covers nothing where the page cannot be measured", () => {
  vi.stubGlobal("visualViewport", undefined);
  render(<Probe />);
  expect(covered()).toBe("0");
});
