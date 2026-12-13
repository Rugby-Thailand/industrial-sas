// @vitest-environment node
import { describe, expect, it } from "vitest";

import { SELECTED, optionClasses } from "./optionClasses";

const classes = (value: string) => value.split(/\s+/);

describe("optionClasses", () => {
  it("selects with StatusBadge's accent tone, never solid accent", () => {
    expect(classes(optionClasses(true))).toEqual(
      expect.arrayContaining(["border-link", "bg-selected", "text-link"]),
    );
    expect(classes(SELECTED)).not.toContain("bg-accent");
    expect(classes(SELECTED)).not.toContain("bg-primary");
  });

  it("keeps a selected cue in forced colours and drops the edge while disabled", () => {
    expect(classes(SELECTED)).toEqual(
      expect.arrayContaining([
        "forced-colors:outline-2",
        "disabled:border-transparent",
      ]),
    );
  });

  it("leaves an unselected option on the card's surface", () => {
    expect(optionClasses(false)).toBe(
      "border-border bg-surface text-text hover:bg-raised",
    );
  });
});
