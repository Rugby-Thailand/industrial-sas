import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "../../../tests/fixtures/intl-render";

import { PackingSummaryTable } from "./PackingSummaryTable";

const row = {
  id: "row-1",
  quantity: "12",
  length: "1.2",
  width: "1",
  height: "0.8",
  weight: "",
  checked: true,
};

describe("PackingSummaryTable", () => {
  it("aligns quantities and dimensions as numbers and selects a unit", () => {
    const onSelect = vi.fn();
    renderWithIntl(
      <PackingSummaryTable
        rows={[row]}
        rowName={(i) => `Pallet ${i + 1}`}
        onSelect={onSelect}
      />,
      { locale: "en" },
    );
    const table = screen.getByRole("table");
    const [, quantity, dimensions] = within(table).getAllByRole("cell");
    expect(quantity).toHaveTextContent("12");
    expect(quantity).toHaveClass("text-right", "tabular-nums");
    expect(dimensions).toHaveClass("tabular-nums");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(4);
    fireEvent.click(within(table).getByRole("button", { name: "Pallet 1" }));
    expect(onSelect).toHaveBeenCalledWith("row-1");
  });
});
