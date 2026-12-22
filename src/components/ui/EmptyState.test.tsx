import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("announces what is missing", () => {
    render(
      <EmptyState
        testId="empty"
        title="No records yet"
        body="Items appear here once created."
      />,
    );
    const panel = screen.getByTestId("empty");
    expect(panel).toHaveAttribute("role", "status");
    expect(panel).toHaveTextContent("No records yet");
    expect(panel).toHaveTextContent("Items appear here once created.");
  });

  it("offers the next step, and can stay silent", () => {
    render(
      <EmptyState
        testId="empty"
        icon={<svg data-testid="icon" />}
        title="No requests"
        action={<button type="button">New request</button>}
        announce={false}
      />,
    );
    expect(screen.getByTestId("empty")).not.toHaveAttribute("role");
    expect(
      screen.getByRole("button", { name: "New request" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("icon").parentElement).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it.each([null, false])("draws no action slot for %s", (action) => {
    render(<EmptyState testId="empty" title="No matches" action={action} />);
    expect(screen.getByTestId("empty").childElementCount).toBe(1);
  });

  it("drops the frame when compact", () => {
    render(<EmptyState testId="empty" title="Nothing here" compact />);
    expect(screen.getByTestId("empty")).not.toHaveClass("border");
  });
});
