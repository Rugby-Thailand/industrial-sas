import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PageContainer } from "./PageContainer";
import { StickyActionBar } from "./StickyActionBar";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("reserves the measured action height and updates it as content grows", () => {
  let height = 160;
  let resize: () => void = () => {};
  const disconnect = vi.fn();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 500,
      bottom: height,
      width: 500,
      height,
      toJSON: () => ({}),
    }),
  );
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
  const view = render(
    <PageContainer data-testid="page" actionInset="fixed">
      <p>Last record</p>
      <StickyActionBar placement="fixed">
        <button>Save</button>
      </StickyActionBar>
    </PageContainer>,
  );
  const page = screen.getByTestId("page");
  expect(page.style.getPropertyValue("--sticky-action-height")).toBe("160px");
  height = 240;
  resize();
  expect(page.style.getPropertyValue("--sticky-action-height")).toBe("240px");
  view.unmount();
  expect(disconnect).toHaveBeenCalled();
});

it("keeps focused content above a pinned bar with the scroller's scroll padding", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => DOMRect.fromRect({ width: 320, height: 72 }),
  );
  const view = render(
    <div data-testid="scroller" style={{ overflowY: "auto" }}>
      <input aria-label="Last field" />
      <StickyActionBar style={{ position: "sticky" }}>
        <button>Save</button>
      </StickyActionBar>
    </div>,
  );
  const scroller = screen.getByTestId("scroller");
  expect(scroller.style.scrollPaddingBottom).toBe("80px");
  view.unmount();
  expect(scroller.style.scrollPaddingBottom).toBe("");
});

it("reserves no scroll padding while the responsive bar is static", () => {
  render(
    <StickyActionBar placement="responsive" style={{ position: "static" }}>
      <button>Save</button>
    </StickyActionBar>,
  );
  expect(document.documentElement.style.scrollPaddingBottom).toBe("");
});
