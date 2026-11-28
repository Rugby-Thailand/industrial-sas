import { act, render, screen } from "@testing-library/react";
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

it("pools bars on one scroller so neither clears the other's inset or the scroller's own", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const height = this.dataset.bar === "tall" ? 120 : 60;
      return DOMRect.fromRect({ width: 320, height });
    },
  );
  function Page({ tall, short }: { tall: boolean; short: boolean }) {
    return (
      <div
        data-testid="scroller"
        style={{ overflowY: "auto", scrollPaddingBottom: "24px" }}
      >
        {short ? (
          <StickyActionBar data-bar="short" style={{ position: "sticky" }} />
        ) : null}
        {tall ? (
          <StickyActionBar data-bar="tall" style={{ position: "sticky" }} />
        ) : null}
      </div>
    );
  }
  const view = render(<Page tall short />);
  const scroller = screen.getByTestId("scroller");
  // jsdom serializes max(24px, Npx) as calc(Npx); browsers keep max().
  const inset = () => scroller.style.scrollPaddingBottom;
  expect(inset()).toMatch(/^(max\(24px, |calc\()128px\)$/);
  view.rerender(<Page tall={false} short />);
  expect(inset()).toMatch(/^(max\(24px, |calc\()68px\)$/);
  view.rerender(<Page tall short={false} />);
  expect(inset()).toMatch(/^(max\(24px, |calc\()128px\)$/);
  view.rerender(<Page tall={false} short={false} />);
  expect(inset()).toBe("24px");
});

it("moves only its own inset when a short viewport changes which element scrolls", () => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return DOMRect.fromRect({
        width: 320,
        height: this.dataset.bar === "moving" ? 72 : 40,
      });
    },
  );
  // A faithful DesktopShell: <main> scrolls; at max-height 30rem it turns
  // visible and its SidebarInset scrolls instead.
  render(
    <div
      data-testid="inset"
      style={{ overflowY: "hidden", scrollPaddingBottom: "12px" }}
    >
      <main data-testid="main" style={{ overflowY: "auto" }}>
        <StickyActionBar data-bar="moving" style={{ position: "sticky" }} />
      </main>
      <div data-testid="aside" style={{ overflowY: "auto" }}>
        <StickyActionBar data-bar="other" style={{ position: "sticky" }} />
      </div>
    </div>,
  );
  const inset = screen.getByTestId("inset");
  const main = screen.getByTestId("main");
  const aside = screen.getByTestId("aside");
  expect(main.style.scrollPaddingBottom).toBe("80px");
  expect(aside.style.scrollPaddingBottom).toBe("48px");
  expect(inset.style.scrollPaddingBottom).toBe("12px");

  act(() => {
    main.style.overflowY = "visible";
    inset.style.overflowY = "auto";
    window.dispatchEvent(new Event("resize"));
  });
  expect(main.style.scrollPaddingBottom).toBe("");
  // jsdom serializes max(12px, 80px) as calc(80px).
  expect(inset.style.scrollPaddingBottom).toMatch(
    /^(max\(12px, |calc\()80px\)$/,
  );
  expect(aside.style.scrollPaddingBottom).toBe("48px");

  act(() => {
    main.style.overflowY = "auto";
    inset.style.overflowY = "hidden";
    window.dispatchEvent(new Event("resize"));
  });
  expect(main.style.scrollPaddingBottom).toBe("80px");
  expect(inset.style.scrollPaddingBottom).toBe("12px");
  expect(aside.style.scrollPaddingBottom).toBe("48px");
});
