import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("keeps the default empty panel compact without a tall minimum height", () => {
    render(
      <EmptyState
        testId="empty"
        title="No records yet"
        body="Items appear here once created."
      />,
    );
    const panel = screen.getByTestId("empty");
    expect(panel).toHaveAttribute("role", "status");
    expect(panel).not.toHaveClass("min-h-40");
    expect(panel).toHaveClass("py-5");
    expect(screen.getByText("No records yet")).toBeInTheDocument();
  });

  it("switches to a compact horizontal row on sm+ when an action is provided", () => {
    render(
      <EmptyState
        testId="empty-action"
        title="No requests"
        body="Start a request to replenish stock."
        action={<button type="button">New request</button>}
        announce={false}
      />,
    );
    const panel = screen.getByTestId("empty-action");
    expect(panel).not.toHaveAttribute("role");
    expect(panel).toHaveClass(
      "sm:flex-row",
      "sm:justify-between",
      "p-4",
      "sm:text-wrap",
    );
    const header = panel.querySelector("[data-slot=empty-header]")!;
    expect(header).toHaveClass("min-w-0", "flex-1");
    expect(
      screen.getByRole("button", { name: "New request" }),
    ).toBeInTheDocument();
  });

  it("ignores null or false action values instead of switching to row layout", () => {
    const { rerender } = render(
      <EmptyState testId="empty-null" title="No matches" action={null} />,
    );
    expect(screen.getByTestId("empty-null")).not.toHaveClass("sm:flex-row");
    expect(
      screen
        .getByTestId("empty-null")
        .querySelector("[data-slot=empty-content]"),
    ).toBeNull();

    rerender(
      <EmptyState testId="empty-null" title="No matches" action={false} />,
    );
    expect(screen.getByTestId("empty-null")).not.toHaveClass("sm:flex-row");
  });

  it("aligns an icon inline beside the text when combined with an action", () => {
    render(
      <EmptyState
        testId="empty-icon-action"
        icon={<svg data-testid="icon" />}
        title="No pending requests"
        body="New requests will show up here."
        action={<button type="button">Reset filters</button>}
      />,
    );
    const header = screen
      .getByTestId("empty-icon-action")
      .querySelector("[data-slot=empty-header]")!;
    expect(header).toHaveClass("sm:flex-row", "min-w-0", "flex-1");
    expect(screen.getByTestId("icon")).toBeInTheDocument();
  });

  it("keeps compact inline mode borderless and left-aligned", () => {
    render(<EmptyState testId="empty-inline" title="Nothing here" compact />);
    const panel = screen.getByTestId("empty-inline");
    expect(panel).toHaveClass("border-0", "px-0", "py-2");
  });
});
