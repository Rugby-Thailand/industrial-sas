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
    for (const name of [surface, ink]) {
      expect(badge, `badge has ${name}`).toContain(name);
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
    const tag = classesOf(screen.getByText("As of 3 Dec"));
    expect(tag).toContain(STATUS_TONES.warning.surface);
    expect(tag).toContain(STATUS_TONES.warning.ink);
    expect(tag).not.toContain(STATUS_TONES.warning.edge);
  });
});
