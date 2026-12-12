import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Sparkline } from "./sparkline";

afterEach(cleanup);

const points = [0, 1, 3, 4, 6].map((x) => ({ x, pct: 50 + x }));

describe("Sparkline", () => {
  it("breaks the line at days with no record only when asked", () => {
    const { container, rerender } = render(
      <Sparkline label="Floor used" points={points} xMax={6} />,
    );
    expect(container.querySelectorAll("polyline")).toHaveLength(1);
    rerender(
      <Sparkline label="Floor used" points={points} xMax={6} splitAtGaps />,
    );
    // Days 0–1 and 3–4 as lines; day 6 alone gets the end dot.
    expect(container.querySelectorAll("polyline")).toHaveLength(2);
    expect(container.querySelectorAll("circle")).toHaveLength(1);
  });

  it("keys the full line under the plot, colours the strip and marks the ends", () => {
    const { container } = render(
      <Sparkline
        label="Floor used"
        points={points}
        xMax={6}
        threshold={95}
        thresholdLabel="Full 95%"
        strip={[1, 4, null, 3]}
        axis={{ from: "13 Nov", to: "12 Dec" }}
      />,
    );
    expect(screen.getByRole("img", { name: "Floor used" })).toBeVisible();
    // Keyed under the plot, between the dates, so it never hides the line.
    expect(screen.getByText("Full 95%").parentElement).toBe(
      screen.getByText("13 Nov").parentElement,
    );
    const strip = [...container.querySelectorAll("[aria-hidden] > span")];
    expect(strip.map((day) => day.getAttribute("data-step"))).toEqual([
      "1",
      "4",
      null,
      "3",
    ]);
    expect(strip[1]).toHaveClass("bg-occupancy-4");
    expect(screen.getByText("13 Nov")).toBeVisible();
    expect(screen.getByText("12 Dec")).toBeVisible();
  });
});
