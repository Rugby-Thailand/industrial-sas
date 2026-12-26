import { describe, expect, it } from "vitest";

import {
  TIME_CHIPS,
  TIME_GROUPS,
  groupOf,
  type TimeChip,
  type TimeGroup,
} from "./timeStatus";

/** The table people see, written out again so a moved chip fails here. */
const GROUPS: Readonly<Record<TimeGroup, readonly TimeChip[]>> = {
  FIX: [
    "MISSING_END",
    "MISSING_RECORD",
    "NOT_CLOCKED_IN",
    "UNPLANNED_WORK",
    "NEEDS_REVIEW",
    "PENDING_CORRECTION",
  ],
  AWAY: ["LEAVE", "ABSENT"],
  LATE: ["LATE", "VERY_LATE"],
  IN: ["ON_TIME", "WORKING", "WORKED", "EARLY_LEAVE"],
  LATER: ["UPCOMING"],
  OFF: ["NONWORKING"],
};

describe("groupOf", () => {
  it("puts every chip in exactly one group", () => {
    expect(Object.values(GROUPS).flat().sort()).toEqual([...TIME_CHIPS].sort());
    for (const group of TIME_GROUPS)
      for (const chip of GROUPS[group])
        expect(groupOf([chip]), chip).toBe(group);
  });

  it("counts a day with several chips once, in the first group that fits", () => {
    expect(groupOf(["LATE", "EARLY_LEAVE"])).toBe("LATE");
    expect(groupOf(["LATE", "WORKING"])).toBe("LATE");
    expect(groupOf(["LATE", "MISSING_END"])).toBe("FIX");
    expect(groupOf(["ON_TIME", "PENDING_CORRECTION"])).toBe("FIX");
  });
});
