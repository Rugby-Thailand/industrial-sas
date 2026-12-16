import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "../../../tests/fixtures/intl-render";

import { TableScroller } from "./TableScroller";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";

function sample(options: { sticky?: boolean } = {}) {
  return (
    <Table containerClassName="max-h-80">
      <TableHeader sticky={options.sticky}>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead numeric>Qty</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell wrap>คำอธิบายภาษาไทยที่ยาว</TableCell>
          <TableCell numeric>12</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

describe("Table options", () => {
  it("keeps the default cells on one line and the header in flow", () => {
    const { container } = renderWithIntl(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Value</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByText("Name")).toHaveClass("whitespace-nowrap");
    expect(screen.getByText("Value")).toHaveClass("whitespace-nowrap");
    expect(container.querySelector("thead")).not.toHaveClass("sticky");
  });

  it("applies sticky header, numeric, wrap and container options", () => {
    const { container } = renderWithIntl(sample({ sticky: true }));
    expect(container.querySelector("thead")).toHaveClass("sticky", "top-0");
    expect(screen.getByText("Qty")).toHaveClass("text-right", "tabular-nums");
    expect(screen.getByText("12")).toHaveClass("text-right", "tabular-nums");
    const thai = screen.getByText("คำอธิบายภาษาไทยที่ยาว");
    expect(thai).toHaveClass("whitespace-normal");
    expect(thai).not.toHaveClass("whitespace-nowrap");
    expect(container.querySelector("[data-slot=table-container]")).toHaveClass(
      "max-h-80",
    );
  });

  it("applies dense desktop sizing by default without overriding explicit caller density", () => {
    renderWithIntl(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Default Head</TableHead>
            <TableHead className="h-auto py-2.5">Custom Head</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Default Cell</TableCell>
            <TableCell className="h-auto p-0">Zero Pad Cell</TableCell>
          </TableRow>
          <TableRow>
            <TableCell colSpan={2} className="h-auto px-4 py-8">
              Empty State Cell
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByText("Default Head")).toHaveClass(
      "dense:h-9",
      "dense:px-3",
      "dense:py-1.5",
    );
    expect(screen.getByText("Default Cell")).toHaveClass(
      "dense:h-10",
      "dense:px-3",
      "dense:py-1.5",
    );
    const customHead = screen.getByText("Custom Head");
    expect(customHead).toHaveClass("h-auto", "py-2.5", "dense:px-3");
    expect(customHead).not.toHaveClass("dense:h-9", "dense:py-1.5");
    const zeroPad = screen.getByText("Zero Pad Cell");
    expect(zeroPad).toHaveClass("h-auto", "p-0");
    expect(zeroPad).not.toHaveClass("dense:h-10", "dense:px-3", "dense:py-1.5");
    const emptyCell = screen.getByText("Empty State Cell");
    expect(emptyCell).toHaveClass("h-auto", "px-4", "py-8");
    expect(emptyCell).not.toHaveClass(
      "dense:h-10",
      "dense:px-3",
      "dense:py-1.5",
    );
  });
});

describe("TableScroller options", () => {
  it("shows the scroll hint below the focusable region", () => {
    renderWithIntl(
      <TableScroller label="Rows">
        <Table scroll={false} />
      </TableScroller>,
      { preserveProviders: true },
    );
    const region = screen.getByRole("region", { name: "Rows" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region.nextElementSibling).not.toBeNull();
  });
});
