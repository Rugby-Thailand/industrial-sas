import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useKeyboardOpen } from "./useKeyboardOpen";

class Viewport extends EventTarget {
  height = 740;
  scale = 1;
}
let viewport: Viewport;
const resize = (height: number, scale = 1) =>
  act(() => {
    viewport.height = height;
    viewport.scale = scale;
    viewport.dispatchEvent(new Event("resize"));
  });

function Probe() {
  return (
    <>
      <output>{useKeyboardOpen() ? "open" : "closed"}</output>
      <input aria-label="Name" />
      <input aria-label="Agree" type="checkbox" />
    </>
  );
}
const state = () => screen.getByRole("status").textContent;

beforeEach(() => {
  viewport = new Viewport();
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerWidth", 360);
  render(<Probe />);
});
afterEach(() => vi.unstubAllGlobals());

it("is open while a text field has focus and the page lost a keyboard's height", () => {
  screen.getByLabelText("Name").focus();
  expect(state()).toBe("closed");
  resize(420);
  expect(state()).toBe("open");
  // Android's Back puts the keyboard away and leaves the focus.
  resize(740);
  expect(state()).toBe("closed");
});

it("ignores the browser's own toolbars, zooming and a control that is not typed in", () => {
  screen.getByLabelText("Name").focus();
  resize(660);
  expect(state()).toBe("closed");
  resize(370, 2);
  expect(state()).toBe("closed");
  screen.getByLabelText("Agree").focus();
  resize(420);
  expect(state()).toBe("closed");
});

it("measures a turned phone against its new height", () => {
  screen.getByLabelText("Name").focus();
  vi.stubGlobal("innerWidth", 740);
  resize(360);
  expect(state()).toBe("closed");
});
