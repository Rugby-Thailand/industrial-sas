import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SectionCard } from "./SectionCard";

describe("SectionCard", () => {
  it("names its section after its heading without the caller wiring ids", () => {
    render(
      <>
        <SectionCard
          title="Delivery"
          meta="2 places"
          actions={<a href="#x">All</a>}
        >
          Body
        </SectionCard>
        <SectionCard
          title="Tax"
          level={3}
          headingId="tax"
          data-testid="tax-card"
        >
          Body
        </SectionCard>
      </>,
    );
    const delivery = screen.getByRole("region", { name: "Delivery" });
    expect(delivery).toHaveTextContent("Delivery2 placesAllBody");
    expect(
      screen.getByRole("heading", { level: 2, name: "Delivery" }),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: "Tax" })).toBe(
      screen.getByTestId("tax-card"),
    );
    expect(screen.getByRole("heading", { level: 3 })).toHaveAttribute(
      "id",
      "tax",
    );
  });
});
