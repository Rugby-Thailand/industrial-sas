import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { SearchField } from "./SearchField";
import { Segmented } from "./Segmented";

afterEach(cleanup);

function Example({ onClear }: { onClear?: () => void }) {
  const [value, setValue] = useState("");
  return (
    <SearchField
      label="Search staff"
      clearLabel="Clear search"
      value={value}
      onValueChange={setValue}
      {...(onClear ? { onClear } : {})}
    />
  );
}

describe("SearchField", () => {
  it("offers to clear only typed text, and returns focus", () => {
    render(<Example />);
    const field = screen.getByRole("searchbox", { name: "Search staff" });
    expect(field).toHaveAttribute("placeholder", "Search staff");
    expect(screen.queryByRole("button")).toBeNull();
    fireEvent.change(field, { target: { value: "nid" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
  });

  it("lets the owner clear", () => {
    const onClear = vi.fn();
    render(<Example onClear={onClear} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "a" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.getByRole("searchbox")).toHaveValue("a");
  });

  it("does not submit the form around it on Enter", () => {
    render(<Example />);
    expect(
      fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" }),
    ).toBe(false);
  });
});

describe("Segmented", () => {
  it("slides only after the owner accepts a change, and skips motion when requested", () => {
    const group = (value: string) => (
      <Segmented
        label="View"
        value={value}
        onValueChange={() => {}}
        options={[
          { value: "list", label: "List" },
          { value: "discounts", label: "ส่วนลดทั้งหมด" },
        ]}
      />
    );
    let still = false;
    const media = vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query.includes("no-preference") !== still,
        }) as MediaQueryList,
    );
    onTestFinished(() => {
      media.mockRestore();
    });
    const { rerender } = render(group("list"));
    const marks = screen
      .getByRole("radiogroup")
      .querySelectorAll<HTMLElement>('label > [aria-hidden="true"]');
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel }));
    marks.forEach((mark, i) => {
      Object.assign(mark, {
        animate,
        getBoundingClientRect: () => ({ left: i * 60, width: i ? 120 : 60 }),
      });
    });
    fireEvent.click(screen.getByRole("radio", { name: "ส่วนลดทั้งหมด" }));
    expect(animate).not.toHaveBeenCalled();
    rerender(group("discounts"));
    expect(animate).toHaveBeenCalledExactlyOnceWith(
      [{ transform: "translateX(-90px) scaleX(0.5)" }, { transform: "none" }],
      expect.objectContaining({ duration: 300 }),
    );
    still = true;
    rerender(group("list"));
    expect(cancel).toHaveBeenCalledOnce();
    expect(animate).toHaveBeenCalledOnce();
    expect(screen.getByRole("radio", { name: "List" })).toBeChecked();
  });

  it("is a radio group that reports the chosen option", () => {
    const onValueChange = vi.fn();
    render(
      <Segmented
        label="View"
        value="list"
        onValueChange={onValueChange}
        options={[
          { value: "list", label: "List" },
          { value: "grid", label: "Grid" },
          { value: "map", label: "Map", disabled: true },
        ]}
      />,
    );
    expect(screen.getByRole("radiogroup", { name: "View" })).toBeVisible();
    expect(screen.getByRole("radio", { name: "List" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Map" })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Grid" }));
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith("grid");
  });
});
