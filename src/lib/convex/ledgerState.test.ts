import { describe, expect, it } from "vitest";

import { failureCodeOf, UNKNOWN_FAILURE_CODE } from "./ledgerState";

describe("failureCodeOf", () => {
  it.each([
    ["a plain network Error", new Error("fetch failed")],
    ["a string", "boom"],
    ["null", null],
    ["undefined", undefined],
    ["an object with no data", { message: "x" }],
    ["a data with no code", { data: { requestId: "r" } }],
    ["a non-string code", { data: { code: 7 } }],
    ["an empty code", { data: { code: "" } }],
  ])("answers UNKNOWN for %s", (_label, failure) => {
    expect(failureCodeOf(failure)).toBe(UNKNOWN_FAILURE_CODE);
  });

  it("never surfaces an error's own message", () => {
    expect(failureCodeOf(new Error("connection to db.internal refused"))).toBe(
      UNKNOWN_FAILURE_CODE,
    );
  });
});
