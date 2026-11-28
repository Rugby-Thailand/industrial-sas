import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowDetails,
} from "./table";

function Example() {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Customer</TableHead>
          <TableHead priority="secondary">Province</TableHead>
          <TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>
            Acme
            <TableRowDetails
              summary="Details"
              fields={[{ label: "Province", value: "Chiang Mai" }]}
            />
          </TableCell>
          <TableCell priority="secondary">Chiang Mai</TableCell>
          <TableCell>Active</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

describe("table column priority", () => {
  it("hides only secondary columns below md and keeps essential ones", () => {
    render(<Example />);
    const province = screen.getByRole("columnheader", { name: "Province" });
    expect(province).toHaveAttribute("data-priority", "secondary");
    expect(province).toHaveClass("max-md:hidden");
    const status = screen.getByRole("columnheader", { name: "Status" });
    expect(status).toHaveAttribute("data-priority", "essential");
    expect(status).not.toHaveClass("max-md:hidden");
    expect(
      screen
        .getAllByRole("cell")
        .filter((cell) => cell.classList.contains("max-md:hidden")),
    ).toHaveLength(1);
  });

  it("repeats secondary values in a native row disclosure shown only below md", () => {
    render(<Example />);
    const details = screen.getByText("Details").closest("details")!;
    expect(details).toHaveClass("md:hidden");
    expect(details).not.toHaveAttribute("open");
    fireEvent.click(within(details).getByText("Details"));
    expect(details).toHaveAttribute("open");
    expect(within(details).getByText("Chiang Mai")).toBeInTheDocument();
  });

  it("renders no disclosure when a row has no secondary values", () => {
    const { container } = render(
      <TableRowDetails summary="Details" fields={[]} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
