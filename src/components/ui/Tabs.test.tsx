import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CountBadge } from "./CountBadge";
import { TabList, tabPanelProps } from "./Tabs";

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
