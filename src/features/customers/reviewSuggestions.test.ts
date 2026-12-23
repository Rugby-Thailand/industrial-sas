import { expect, it } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  reviewSuggestions,
  type ReviewCandidate,
  type ReviewPartMatch,
} from "./reviewSuggestions";

const customer = (id: string): ReviewCandidate => ({
  customerId: id as Id<"customers">,
  code: id.toUpperCase(),
  name: id,
  status: "ACTIVE",
});
const part = (id: string): ReviewPartMatch => ({
  ...customer(id),
  partNo: "TR-778",
  factoryOrder: "FO-1",
});
const ids = (rows: readonly ReviewCandidate[]) =>
  rows.map((row) => row.customerId);

it("starts with the one customer a part number or a close name points to", () => {
  const byPart = reviewSuggestions({
    matchKind: "NONE",
    candidates: [],
    partMatches: [part("siam")],
  });
  expect(ids(byPart.offered)).toEqual(["siam"]);
  expect(byPart.start).toBe("siam");

  const both = reviewSuggestions({
    matchKind: "SIMILAR",
    candidates: [customer("siam")],
    partMatches: [part("siam")],
  });
  expect(ids(both.offered)).toEqual(["siam"]);
  expect(both.start).toBe("siam");
});

it("shows both customers of a shared part number and picks neither", () => {
  const shared = reviewSuggestions({
    matchKind: "SIMILAR",
    candidates: [customer("siam")],
    partMatches: [part("siam"), part("eastern")],
  });
  expect(ids(shared.offered)).toEqual(["siam", "eastern"]);
  expect(shared.start).toBeUndefined();
});

it("leaves the choice open when the number and the name disagree", () => {
  const split = reviewSuggestions({
    matchKind: "SIMILAR",
    candidates: [customer("siam")],
    partMatches: [part("eastern")],
  });
  expect(ids(split.offered)).toEqual(["eastern", "siam"]);
  expect(split.start).toBeUndefined();
  const ambiguous = reviewSuggestions({
    matchKind: "AMBIGUOUS",
    candidates: [customer("siam"), customer("siam-2")],
    partMatches: [part("siam")],
  });
  expect(ambiguous.start).toBeUndefined();
});

it("changes nothing without a part number, and never offers an archived customer", () => {
  expect(
    reviewSuggestions({
      matchKind: "ARCHIVED",
      candidates: [{ ...customer("old"), status: "ARCHIVED" }],
      partMatches: [],
    }),
  ).toEqual({ offered: [], start: undefined });
});
