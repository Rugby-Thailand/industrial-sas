import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
