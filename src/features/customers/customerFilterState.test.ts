import { describe, expect, it } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  appendTagFilter,
  changeConditionOp,
  MAX_CONDITIONS,
  newCondition,
  NO_FILTERS,
  readFilters,
  visibleFilterFields,
} from "./customerFilterState";

const tagA = "tag-a" as Id<"customerTags">;
const tagB = "tag-b" as Id<"customerTags">;

describe("customerFilterState", () => {
  it("appends clicked tags cleanly and respects the condition cap", () => {
    const first = appendTagFilter(NO_FILTERS, tagA);
    expect(first).toEqual({
      match: "all",
      conditions: [{ field: "tags", op: "any", tagIds: [tagA] }],
    });
    expect(appendTagFilter(first, tagA)).toBe(first);

    const second = appendTagFilter(first, tagB);
    expect(second).toEqual({
      match: "all",
      conditions: [{ field: "tags", op: "all", tagIds: [tagA, tagB] }],
    });

    const full = {
      match: "all" as const,
      conditions: Array.from({ length: MAX_CONDITIONS }, () =>
        newCondition("notes"),
      ),
    };
    expect(appendTagFilter(full, tagA)).toBe(full);
  });

  it("changes valid operators and ignores invalid ones", () => {
    const tags = newCondition("tags");
    expect(changeConditionOp(tags, "none")).toEqual({ ...tags, op: "none" });
    expect(changeConditionOp(tags, "invalid")).toBe(tags);

    const province = newCondition("province");
    expect(changeConditionOp(province, "empty")).toEqual({
      ...province,
      op: "empty",
    });
    expect(changeConditionOp(province, "set")).toBe(province);

    const notes = newCondition("notes");
    expect(changeConditionOp(notes, "empty")).toEqual({
      ...notes,
      op: "empty",
    });
    expect(changeConditionOp(notes, "all")).toBe(notes);
  });

  it("validates tag ID lengths and hides taxId filters from readers", () => {
    const okId = "a".repeat(64);
    expect(
      readFilters({
        match: "all",
        conditions: [{ field: "tags", op: "any", tagIds: [okId] }],
      }).conditions,
    ).toHaveLength(1);
    expect(
      readFilters({
        match: "all",
        conditions: [{ field: "tags", op: "any", tagIds: [`${okId}x`] }],
      }),
    ).toEqual(NO_FILTERS);
    expect(visibleFilterFields(true)).toContain("taxId");
    expect(visibleFilterFields(false)).not.toContain("taxId");
  });
});
