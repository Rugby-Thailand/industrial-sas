import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SegmentBar, type Segment } from "./SegmentBar";

const part = (
  id: string,
  value: number,
  step: Segment["step"],
  more: Partial<Segment> = {},
): Segment => ({
  id,
  label: id,
  value,
  valueLabel: value.toLocaleString("en"),
  step,
  ...more,
});

describe("SegmentBar", () => {
  it("draws each part and lists every count in the key", () => {
    const { container } = render(
      <SegmentBar
        label="Jobs by age"
        segments={[
          part("New", 9000, 0),
          part("Late", 1200, 2),
          part("Old", 30, 3, { marker: <i data-testid="marker" /> }),
          part("None", 0, 1),
        ]}
      />,
    );
    const bar = screen.getByRole("img", { name: "Jobs by age" });
    // An empty part has no segment; a narrow one leaves its count to the key.
    expect([...bar.children].map((child) => child.textContent)).toEqual([
      "9,000",
      "1,200",
      "",
    ]);
    expect(bar.children[2]).toHaveClass("bg-ramp-4");
    expect(
      [...container.querySelectorAll("li")].map((item) => item.textContent),
    ).toEqual(["New · 9,000", "Late · 1,200", "Old · 30", "None · 0"]);
    expect(screen.getByTestId("marker")).toBeInTheDocument();
  });

  it.each([
    ["no parts", []],
    ["only empty parts", [part("New", 0, 0), part("Old", 0, 3)]],
  ])("draws nothing for %s", (_, segments) => {
    const { container } = render(
      <SegmentBar label="Jobs by age" segments={segments} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
