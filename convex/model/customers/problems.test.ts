import { describe, expect, it } from "vitest";

import {
  PROBLEM_LIMITS,
  isMonth,
  preview,
  startOf,
  summarizeMonth,
  validateFix,
  validateProblem,
  type MonthRow,
  type ProblemInput,
} from "./problems";

const NOW = Date.parse("2027-01-02T03:00:00Z");
const PROBLEM: ProblemInput = {
  receivedOn: "2027-01-02",
  kind: "MISSING",
  words: " 20 boxes are missing ",
  jobs: [" W26-1 ", "", "W26-1"],
};

describe("saving a problem", () => {
  it("needs the day, the kind and the words, and tidies the rest", () => {
    expect(validateProblem(PROBLEM, NOW)).toEqual({
      ok: true,
      value: {
        ...PROBLEM,
        words: "20 boxes are missing",
        quantity: undefined,
        jobs: ["W26-1"],
      },
    });
    for (const [field, change] of [
      ["words", { words: "  " }],
      ["words", { words: "x".repeat(PROBLEM_LIMITS.words + 1) }],
      ["receivedOn", { receivedOn: "2026-02-30" }],
      ["receivedOn", { receivedOn: "2026-13-01" }],
      ["quantity", { quantity: 0 }],
      ["quantity", { quantity: 1.5 }],
      ["jobs", { jobs: ["9".repeat(PROBLEM_LIMITS.jobNumber + 1)] }],
      ["jobs", { jobs: Array.from({ length: 21 }, (_, i) => `W${i}`) }],
    ] as const)
      expect(validateProblem({ ...PROBLEM, ...change }, NOW), field).toEqual({
        ok: false,
        error: { code: "FIELD_INVALID", field },
      });
  });

  it("takes today of the east, and no day after it", () => {
    const evening = Date.parse("2027-01-02T20:00:00Z");
    const on = (receivedOn: string) =>
      validateProblem({ ...PROBLEM, receivedOn }, evening).ok;
    // It is already the 3rd in Bangkok.
    expect(on("2027-01-03")).toBe(true);
    expect(on("2027-01-04")).toBe(false);
    expect(on("2028-01-02")).toBe(false);
  });
});

it("is done with one shortcut, and something else has to say what", () => {
  expect(validateFix({ what: "SENT_AGAIN", words: " " })).toEqual({
    ok: true,
    value: { what: "SENT_AGAIN" },
  });
  expect(validateFix({ what: "OTHER", words: " Called them " })).toEqual({
    ok: true,
    value: { what: "OTHER", words: "Called them" },
  });
  expect(validateFix({ what: "OTHER", words: " " }).ok).toBe(false);
  expect(validateFix({ what: "OTHER" }).ok).toBe(false);
});

it("cuts a preview between characters, never under a Thai mark", () => {
  expect(preview(" two\n lines ")).toBe("two lines");
  // The mark over the last letter that fits is the one that does not fit.
  const words = `${"ก".repeat(PROBLEM_LIMITS.preview - 1)}ที่ขาด`;
  expect(preview(words)).toBe(`${"ก".repeat(PROBLEM_LIMITS.preview - 1)}…`);
  // Nor in the middle of a picture, which could not be saved then.
  expect(startOf("ab😀", 3)).toBe("ab");
  expect(startOf("ab😀", 4)).toBe("ab😀");
});

it("knows a month from other text", () => {
  expect(isMonth("2027-01")).toBe(true);
  for (const text of ["2027-13", "2027-1", "2027-01-01", "2027-00", ""])
    expect(isMonth(text), text).toBe(false);
});

it("counts a month by kind, customer and product", () => {
  const row = (
    kind: MonthRow["kind"],
    customerId: string,
    quantity?: number,
    ...productIds: string[]
  ): MonthRow => ({ kind, customerId, quantity, productIds });
  const month = summarizeMonth([
    row("MISSING", "a", 20, "p", "q"),
    row("MISSING", "b", 5, "p"),
    row("BAD_QUALITY", "a"),
  ]);
  expect(month).toEqual({
    problems: 3,
    pieces: 25,
    withoutPieces: 1,
    kinds: [
      { key: "MISSING", problems: 2, pieces: 25 },
      { key: "BAD_QUALITY", problems: 1, pieces: 0 },
    ],
    customers: [
      { key: "a", problems: 2, pieces: 20 },
      { key: "b", problems: 1, pieces: 5 },
    ],
    products: [
      { key: "p", problems: 2, pieces: 25 },
      { key: "q", problems: 1, pieces: 20 },
    ],
    noProduct: 1,
  });
});
