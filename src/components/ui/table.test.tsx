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
});

describe("TableScroller options", () => {
  it("shows the scroll hint by default and hides it on request", () => {
    const { rerender } = renderWithIntl(
      <TableScroller label="Rows">
        <Table scroll={false} />
      </TableScroller>,
      { preserveProviders: true },
    );
    const region = screen.getByRole("region", { name: "Rows" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region.nextElementSibling).not.toBeNull();

    rerender(
      <TableScroller label="Rows" scrollHint={false} className="max-h-80">
        <Table scroll={false} />
      </TableScroller>,
    );
    const quiet = screen.getByRole("region", { name: "Rows" });
    expect(quiet.nextElementSibling).toBeNull();
    expect(quiet).toHaveClass("max-h-80");
  });
});
