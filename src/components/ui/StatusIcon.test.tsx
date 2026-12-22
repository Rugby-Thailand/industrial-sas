import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StatusBadge } from "./StatusBadge";
import { StatusIcon, type StatusIconTone } from "./StatusIcon";
import { Tag } from "./Tag";
import { STATUS_TONES } from "./statusTones";

const TONES: readonly StatusIconTone[] = [
  "danger",
  "warning",
  "accent",
  "success",
];

const classesOf = (element: Element | null) =>
  new Set(element?.getAttribute("class")?.split(/\s+/));

describe("status tones", () => {
  // Spelled out, so a typo or a changed tone fails here (docs/design/colors.md).
  it("defines each tone's edge, fill, ink and mark once", () => {
    expect(STATUS_TONES).toEqual({
      neutral: {
        edge: "border-border-strong",
        surface: "bg-raised",
        ink: "text-text",
        mark: "text-text",
      },
      accent: {
        edge: "border-link",
        surface: "bg-selected",
        ink: "text-link",
        mark: "text-link",
      },
      success: {
        edge: "border-badge-success",
        surface: "bg-badge-success-surface",
        ink: "text-badge-success",
        mark: "text-success",
      },
      warning: {
        edge: "border-badge-warning",
        surface: "bg-badge-warning-surface",
        ink: "text-badge-warning",
        mark: "text-warning",
      },
      danger: {
        edge: "border-badge-danger",
        surface: "bg-badge-danger-surface",
        ink: "text-badge-danger",
        mark: "text-danger",
      },
      pending: {
        edge: "border-badge-pending",
        surface: "bg-badge-pending-surface",
        ink: "text-badge-pending",
        mark: "text-pending",
      },
      muted: {
        edge: "border-border-strong",
        surface: "bg-raised",
        ink: "text-muted",
        mark: "text-muted",
      },
    });
  });
});

describe("StatusIcon", () => {
  it.each(TONES)("fills a %s tile with StatusBadge's colours", (tone) => {
    const { container } = render(
      <>
        <StatusBadge tone={tone} label="Badge" />
        <StatusIcon tone={tone} />
      </>,
    );
    const badge = classesOf(screen.getByText("Badge").parentElement);
    const tile = classesOf(container.lastElementChild);
    const { surface, ink } = STATUS_TONES[tone];
    // Only a problem fills the badge.
    if (tone === "danger" || tone === "warning")
      for (const name of [surface, ink])
        expect(badge, `badge has ${name}`).toContain(name);
    for (const name of [surface, ink]) {
      expect(tile, `tile has ${name}`).toContain(name);
    }
  });

  it.each(TONES)("draws a plain %s icon in the tone's mark", (tone) => {
    const { container } = render(<StatusIcon tone={tone} plain />);
    const icon = container.firstElementChild;
    expect(icon?.tagName.toLowerCase()).toBe("svg");
    expect(classesOf(icon)).toContain(STATUS_TONES[tone].mark);
    expect(icon).toHaveAttribute("aria-hidden", "true");
  });

  it("is decoration: the label beside it is what assistive tech hears", () => {
    const { container } = render(<StatusIcon tone="danger" small />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(container.firstElementChild).toHaveClass("size-4");
  });
});

describe("Tag", () => {
  it("takes a tone's fill and ink, without StatusBadge's border", () => {
    render(<Tag tone="warning">As of 3 Dec</Tag>);
    expect(screen.getByText("As of 3 Dec")).toHaveClass(
      "bg-badge-warning-surface",
      "text-badge-warning",
    );
    expect(screen.getByText("As of 3 Dec")).not.toHaveClass(
      "border-badge-warning",
    );
  });
});
