import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { Plus } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { CollectionToolbar } from "./CollectionToolbar";
import { IconButton } from "@/components/ui/IconButton";

describe("shared collection controls", () => {
  it("typing, clearing and Enter do not submit an enclosing editor form", async () => {
    const submit = vi.fn((event) => event.preventDefault());
    function Example() {
      const [value, setValue] = useState("");
      return (
        <form onSubmit={submit}>
          <CollectionToolbar
            value={value}
            onValueChange={setValue}
            searchLabel="Search locations"
            clearLabel="Clear search"
          />
        </form>
      );
    }
    render(<Example />);
    const user = userEvent.setup();
    await user.type(screen.getByRole("searchbox"), "A1{Enter}");
    expect(screen.getByRole("searchbox")).toHaveValue("A1");
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("searchbox")).toHaveFocus();
    await user.keyboard("B2");
    expect(screen.getByRole("searchbox")).toHaveValue("B2");
    expect(submit).not.toHaveBeenCalled();
  });

  it("names icon actions and prevents pending actions from being repeated", () => {
    const action = vi.fn();
    const { rerender } = render(
      <IconButton label="Add location" onClick={action}>
        <Plus aria-hidden="true" />
      </IconButton>,
    );
    const button = screen.getByRole("button", { name: "Add location" });
    expect(button).toHaveAttribute("title", "Add location");
    expect(button).toHaveAttribute("type", "button");
    fireEvent.click(button);
    expect(action).toHaveBeenCalledTimes(1);
    rerender(
      <IconButton label="Add location" onClick={action} pending>
        <Plus aria-hidden="true" />
      </IconButton>,
    );
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    fireEvent.click(button);
    expect(action).toHaveBeenCalledTimes(1);
  });
});

describe("active filter summary", () => {
  function Example({ initial }: { readonly initial: readonly string[] }) {
    const [active, setActive] = useState(initial);
    return (
      <CollectionToolbar
        value=""
        onValueChange={() => undefined}
        searchLabel="Search employees"
        clearLabel="Clear search"
        activeFilters={{
          conditions: active.map((id) => ({
            id,
            label: `Filter: ${id}`,
            removeLabel: `Remove ${id}`,
            onRemove: () => setActive((all) => all.filter((x) => x !== id)),
          })),
          summaryLabel: `Filters · ${active.length}`,
          clearAllLabel: "Clear all",
          onClearAll: () => setActive([]),
        }}
      />
    );
  }

  it("removes one condition, keeps the rest and moves focus to the next", async () => {
    render(<Example initial={["status", "site", "department"]} />);
    const user = userEvent.setup();
    const summary = screen.getByRole("group", { name: "Filters · 3" });
    await user.click(screen.getByRole("button", { name: "Remove site" }));
    expect(screen.getByRole("group", { name: "Filters · 2" })).toBe(summary);
    expect(
      screen.getByRole("button", { name: "Remove department" }),
    ).toHaveFocus();
    expect(screen.getByRole("button", { name: "Remove status" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove department" }));
    // One condition left: its own remove button is the reset.
    expect(screen.queryByRole("button", { name: "Clear all" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove status" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Remove status" }));
    expect(screen.queryByTestId("active-filters")).toBeNull();
    expect(screen.getByRole("searchbox")).toHaveFocus();
  });

  it("clears all conditions at once and returns focus to search", async () => {
    render(<Example initial={["status", "site"]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    expect(screen.queryByTestId("active-filters")).toBeNull();
    expect(screen.getByRole("searchbox")).toHaveFocus();
  });

  it("keeps a long Thai value readable in full on hover", () => {
    const label = "สถานที่ทำงาน: คลังสินค้าสำเร็จรูปอาคารสองชั้นบนถนนพระรามสอง";
    render(
      <CollectionToolbar
        value=""
        onValueChange={() => undefined}
        searchLabel="ค้นหา"
        clearLabel="ล้าง"
        activeFilters={{
          conditions: [
            {
              id: "site",
              label,
              removeLabel: `เอา ${label} ออก`,
              onRemove: () => undefined,
            },
          ],
          summaryLabel: "ตัวกรอง · 1",
          clearAllLabel: "ล้างตัวกรอง",
          onClearAll: () => undefined,
        }}
      />,
    );
    expect(
      screen.getByRole("button", { name: `เอา ${label} ออก` }),
    ).toHaveAttribute("title", label);
  });
});
