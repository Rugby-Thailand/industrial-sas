import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useStillPage } from "./useStillPage";

const VIEW = 600;
/** What jsdom has not: a window of 600 px with the strip above the page. */
let content: number;
let strip: number;
let top: number;
let page: HTMLElement;

const most = () => Math.max(0, content - page.clientHeight);

function Shell({ shown }: { readonly shown: boolean }) {
  return (
    <div ref={useStillPage("page", shown)} data-strip>
      {strip}
    </div>
  );
}
beforeEach(() => {
  strip = 0;
  top = 0;
  page = document.createElement("main");
  page.id = "page";
  page.style.overflowY = "auto";
  document.body.append(page);
  Object.defineProperties(page, {
    clientHeight: { get: () => VIEW - strip },
    scrollHeight: { get: () => most() + VIEW - strip },
    // The browser never leaves it further down than its end.
    scrollTop: {
      get: () => (top = Math.min(top, most())),
      set: (to: number) => {
        top = Math.max(0, Math.min(to, most()));
      },
    },
  });
});
afterEach(() => page.remove());

/** How far the page is above where it began, as the person sees it. */
const above = () => page.scrollTop - strip;
function show() {
  const { rerender, container } = render(<Shell shown={false} />);
  Object.defineProperty(container.firstChild!, "offsetHeight", {
    get: () => strip,
  });
  return (height: number) => {
    strip = height;
    rerender(<Shell shown={height > 0} />);
  };
}
const scrollTo = (to: number) =>
  act(() => {
    page.scrollTop = to;
    page.dispatchEvent(new Event("scroll"));
  });

describe.each([
  ["in its middle", 1500, 400],
  ["as far down as the strip is high", 1500, 49],
  ["at its end", 1500, 900],
])("a page %s", (_where, height, at) => {
  it("stays where it is while the strip comes, changes and goes", () => {
    content = height;
    const setStrip = show();
    scrollTo(at);
    for (const next of [49, 29, 49, 0]) {
      setStrip(next);
      expect(above()).toBe(at);
    }
  });
});

describe.each([
  ["that is too short to scroll", 300, 0],
  ["that just fits", 600, 0],
  ["at its start", 1500, 0],
  ["whose start can still be seen", 1500, 20],
])("a page %s", (_where, height, at) => {
  it("moves down with the strip, so that nothing of it is covered", () => {
    content = height;
    const setStrip = show();
    scrollTo(at);
    for (const next of [49, 69]) {
      setStrip(next);
      expect(page.scrollTop).toBe(at);
    }
    setStrip(0);
    expect(page.scrollTop).toBe(0);
  });
});

it("covers nothing when the strip is there from the start", () => {
  content = 1500;
  strip = 49;
  const height = vi
    .spyOn(HTMLElement.prototype, "offsetHeight", "get")
    .mockImplementation(() => strip);
  render(<Shell shown />);
  expect(page.scrollTop).toBe(0);
  height.mockRestore();
});

it("follows somebody who scrolls while the strip is there", () => {
  content = 1500;
  const setStrip = show();
  setStrip(49);
  scrollTo(300);
  setStrip(0);
  expect(above()).toBe(300 - 49);
});

it("leaves a page alone that does not scroll by itself", () => {
  content = 1500;
  page.style.overflowY = "hidden";
  const setStrip = show();
  setStrip(49);
  scrollTo(100);
  setStrip(29);
  expect(page.scrollTop).toBe(100);
});
