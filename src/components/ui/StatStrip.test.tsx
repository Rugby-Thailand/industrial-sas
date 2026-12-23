import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StatStrip } from "./StatStrip";

describe("StatStrip", () => {
  it("keeps plain figures as text in a named list", () => {
    render(
      <StatStrip
        label="Totals"
        testId="totals"
        items={[
          { label: "Worked", value: "152 h", hint: "of 160" },
          { label: "Open days", value: 2, tone: "warning" },
        ]}
      />,
    );
    expect(screen.getByTestId("totals")).toHaveAccessibleName("Totals");
    expect(screen.getByTestId("totals")).toHaveTextContent(
      "Worked152 h of 160Open days2",
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("names a figure that opens its records by label and value", () => {
    const onOpen = vi.fn();
    render(
      <StatStrip
        label="Warehouse"
        items={[
          { label: "Jobs", value: 14, onOpen },
          { label: "Pallets", value: 3 },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Jobs 14" }));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("points only an opening figure's button at its label and value", () => {
    render(
      <StatStrip
        label="Warehouse"
        items={[
          { label: "Jobs", value: "1,234,567", hint: "open", onOpen: () => {} },
          { label: "Pallets", value: 3 },
        ]}
      />,
    );
    const button = screen.getByRole("button", { name: "Jobs 1,234,567 open" });
    const [label, value] = button
      .getAttribute("aria-labelledby")!
      .split(" ")
      .map((id) => document.getElementById(id));
    expect(label).toHaveTextContent("Jobs");
    const [opening, plain] = screen.getAllByRole("definition");
    expect(value).toBe(opening);
    // Room for the chevron, only where there is one.
    expect(opening).toHaveClass("pr-5");
    expect(button).toHaveClass("cursor-pointer");
    expect(plain).not.toHaveAttribute("id");
    expect(plain).not.toHaveClass("pr-5");
  });
});
