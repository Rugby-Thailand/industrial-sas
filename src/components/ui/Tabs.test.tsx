import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CountBadge } from "./CountBadge";
import { TabList, TabNav, tabPanelProps } from "./Tabs";

afterEach(cleanup);

type Value = "one" | "two" | "three";
const TABS = [
  { value: "one", label: "One" },
  { value: "two", label: "Two", badge: <CountBadge count={120} /> },
  { value: "three", label: "Three" },
] as const;

function Example({
  onChange = () => {},
  ...props
}: {
  onChange?: (value: Value) => void;
  activation?: "manual" | "automatic";
  onePanel?: boolean;
}) {
  const [value, setValue] = useState<Value>("one");
  return (
    <>
      <TabList
        {...props}
        id="demo"
        label="Views"
        tabs={TABS}
        value={value}
        onValueChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
      <div {...tabPanelProps("demo", value, { shared: props.onePanel })}>
        Panel {value}
      </div>
    </>
  );
}

describe("TabList", () => {
  it.each([false, true])("names its panel (one panel: %s)", (onePanel) => {
    render(<Example onePanel={onePanel} />);
    const tab = screen.getByRole("tab", { name: "One" });
    const panel = screen.getByRole("tabpanel", { name: "One" });
    expect(tab).toHaveAttribute("aria-controls", panel.id);
    fireEvent.click(screen.getByRole("tab", { name: "Two 99+" }));
    expect(screen.getByRole("tabpanel", { name: "Two 99+" })).toHaveTextContent(
      "Panel two",
    );
  });

  it("moves focus with the keyboard without opening a tab", () => {
    const onChange = vi.fn();
    render(<Example onChange={onChange} />);
    const [one, two, three] = screen.getAllByRole("tab");
    one!.focus();
    fireEvent.keyDown(one!, { key: "ArrowLeft" });
    expect(three).toHaveFocus();
    fireEvent.keyDown(three!, { key: "ArrowRight" });
    expect(one).toHaveFocus();
    fireEvent.keyDown(one!, { key: "End" });
    expect(three).toHaveFocus();
    fireEvent.keyDown(three!, { key: "Home" });
    expect(one).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    // One stop in the tab order: the open tab.
    expect(one).toHaveAttribute("tabindex", "0");
    expect(two).toHaveAttribute("tabindex", "-1");
  });

  it("opens the tab moved to when activation is automatic", () => {
    const onChange = vi.fn();
    render(<Example onChange={onChange} activation="automatic" />);
    const [one, two] = screen.getAllByRole("tab");
    one!.focus();
    fireEvent.keyDown(one!, { key: "ArrowRight" });
    expect(two).toHaveFocus();
    expect(onChange).toHaveBeenCalledExactlyOnceWith("two");
  });

  it("keeps one tab in the tab order when the value matches none", () => {
    render(
      <TabList
        id="demo"
        label="Views"
        tabs={TABS}
        value={"gone" as Value}
        onValueChange={() => {}}
      />,
    );
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.tabIndex)).toEqual([0, -1, -1]);
    for (const tab of tabs)
      expect(tab).toHaveAttribute("aria-selected", "false");
  });

  it("leaves the space around a low list to the page", () => {
    const { container } = render(
      <TabList
        id="low"
        label="Low"
        low
        tabs={[{ value: "one", label: "One" }]}
        value="one"
        onValueChange={vi.fn()}
      />,
    );
    // A margin of its own on the outside would replace the page's.
    expect(container.firstElementChild).toHaveClass("flow-root");
    expect(container.firstElementChild?.className).not.toMatch(/-my-/);
    expect(screen.getByRole("tablist")).toHaveClass("-my-[5px]");
  });

  it("ignores a press on the open tab", () => {
    const onChange = vi.fn();
    render(<Example onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "One" }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("CountBadge", () => {
  it("marks an uncounted number and speaks its label", () => {
    render(<CountBadge count={null} label="Not counted" />);
    expect(screen.getByText("?")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("Not counted")).toHaveClass("sr-only");
  });
});

describe("TabNav", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** A 200 px strip at `barLeft` whose open tab is 80 px wide at `tabLeft`. */
  function layOut({
    barLeft = 0,
    tabLeft = 300,
    clientWidth = (): number => 200,
    positioned = false,
  } = {}) {
    const isBar = (element: HTMLElement) => element.tagName === "NAV";
    const get = (name: keyof HTMLElement) =>
      vi.spyOn(HTMLElement.prototype, name as "offsetLeft", "get");
    get("offsetWidth").mockReturnValue(80);
    get("clientWidth").mockImplementation(clientWidth);
    get("offsetLeft").mockImplementation(function (this: HTMLElement) {
      return isBar(this) ? barLeft : tabLeft;
    });
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(
      function (this: HTMLElement) {
        return positioned && !isBar(this) ? this.parentElement : document.body;
      },
    );
  }
  const nav = (names: readonly (string | null | false)[]) => (
    <TabNav value="details" aria-label="Sections">
      {names.map((name) =>
        name ? (
          <button
            key={name}
            aria-current={name === "details" ? "page" : undefined}
          >
            {name}
          </button>
        ) : (
          name
        ),
      )}
    </TabNav>
  );
  const strip = () => screen.getByRole("navigation", { name: "Sections" });

  it("scrolls the open section into view when more sections join", () => {
    layOut();
    const { rerender } = render(nav(["overview", null, "details"]));
    expect(strip().scrollLeft).toBe(180);
    strip().scrollLeft = 0;
    rerender(nav(["overview", null, "details"]));
    expect(strip().scrollLeft).toBe(0);
    // A section that was null and now shows counts as one more.
    rerender(nav(["overview", "jobs", "details"]));
    expect(strip().scrollLeft).toBe(180);
  });

  it.each([
    ["shares its origin with its tabs", false, 340],
    ["is its tabs' origin", true, 300],
  ])("measures from the strip when it %s", (_, positioned, tabLeft) => {
    layOut({ barLeft: 40, tabLeft, positioned });
    render(nav(["overview", "details"]));
    expect(strip().scrollLeft).toBe(180);
  });

  it("keeps the open section in view when the strip is resized", () => {
    let width = 400;
    layOut({ clientWidth: () => width });
    let resize = () => {};
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const { unmount } = render(nav(["overview", "details"]));
    expect(observe).toHaveBeenCalledExactlyOnceWith(strip());
    expect(strip().scrollLeft).toBe(0);
    width = 200;
    resize();
    expect(strip().scrollLeft).toBe(180);
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("fades the side where more sections follow, and keeps the open one clear of it", () => {
    layOut();
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(500);
    render(nav(["overview", "details", "documents"]));
    expect(strip().scrollLeft).toBe(180 + 24);
    expect(strip()).toHaveAttribute("data-more", "both");
    strip().scrollLeft = 0;
    fireEvent.scroll(strip());
    expect(strip()).toHaveAttribute("data-more", "end");
    strip().scrollLeft = 300;
    fireEvent.scroll(strip());
    expect(strip()).toHaveAttribute("data-more", "start");
  });

  it("does not fade a strip that fits", () => {
    layOut({ clientWidth: () => 400 });
    render(nav(["overview", "details"]));
    expect(strip()).not.toHaveAttribute("data-more");
  });

  it("works without ResizeObserver", () => {
    layOut();
    vi.stubGlobal("ResizeObserver", undefined);
    render(nav(["overview", "details"]));
    expect(strip().scrollLeft).toBe(180);
  });
});
