import { describe, expect, it } from "vitest";

import {
  alwaysLines,
  requirementLines,
  requirementLinesFor,
  validateRequirements,
  type CustomerRequirements,
} from "./requirements";

const FULL: CustomerRequirements = {
  palletType: "PLASTIC",
  maxStackHeightMm: 1_200,
  mixedLotsAllowed: false,
  partialDeliveryAllowed: true,
  documents: ["INSPECTION_REPORT", "DELIVERY_NOTE_COPIES"],
  labelNote: "Lot number on two sides",
  rules: [
    { text: "Photograph the load", appliesTo: "SHIPPING" },
    { text: "No staples", appliesTo: "ALWAYS" },
  ],
};
const kinds = (lines: readonly { kind: string }[]) =>
  lines.map((line) => line.kind);

describe("requirement lines", () => {
  it("puts what always applies first, and nothing for a customer without rules", () => {
    expect(kinds(requirementLines(FULL))).toEqual([
      "mixedLots",
      "rule",
      "palletType",
      "maxStackHeight",
      "labelNote",
      "partialDelivery",
      "documents",
      "rule",
    ]);
    expect(requirementLines(null)).toEqual([]);
    expect(requirementLines({ rules: [] })).toEqual([]);
  });

  it("shows packing and shipping only their own lines", () => {
    expect(kinds(requirementLinesFor(FULL, "PACKING"))).toEqual([
      "mixedLots",
      "rule",
      "palletType",
      "maxStackHeight",
      "labelNote",
    ]);
    // Part deliveries are allowed here, which asks nothing of the shipper.
    expect(kinds(requirementLinesFor(FULL, "SHIPPING"))).toEqual([
      "mixedLots",
      "rule",
      "palletType",
      "maxStackHeight",
      "documents",
      "rule",
    ]);
  });

  it("warns only about rules that ask for something", () => {
    expect(alwaysLines(FULL)).toEqual([
      { kind: "mixedLots", value: false },
      { kind: "rule", value: "No staples", appliesTo: "ALWAYS" },
    ]);
    expect(alwaysLines({ mixedLotsAllowed: true, rules: [] })).toEqual([]);
  });
});

describe("validating requirements", () => {
  it("trims, drops empty fields and repeats, and keeps documents in one order", () => {
    expect(
      validateRequirements({
        labelNote: "  ",
        documents: ["PO_NUMBER", "DELIVERY_NOTE_COPIES", "PO_NUMBER"],
        rules: [
          { text: "  Wrap   twice ", appliesTo: "PACKING" },
          { text: "wrap twice", appliesTo: "PACKING" },
          { text: "Wrap twice", appliesTo: "SHIPPING" },
        ],
      }),
    ).toEqual({
      ok: true,
      value: {
        documents: ["DELIVERY_NOTE_COPIES", "PO_NUMBER"],
        rules: [
          { text: "Wrap twice", appliesTo: "PACKING" },
          { text: "Wrap twice", appliesTo: "SHIPPING" },
        ],
      },
    });
  });

  it.each([
    ["maxStackHeightMm", { maxStackHeightMm: 99, rules: [] }],
    ["maxStackHeightMm", { maxStackHeightMm: 1_200.5, rules: [] }],
    ["labelNote", { labelNote: "x".repeat(301), rules: [] }],
    ["rules.0", { rules: [{ text: " ", appliesTo: "ALWAYS" }] }],
    [
      "rules",
      {
        rules: Array.from({ length: 11 }, (_, index) => ({
          text: `Rule ${index}`,
          appliesTo: "ALWAYS",
        })),
      },
    ],
  ])("names %s when it is refused", (field, input) => {
    expect(validateRequirements(input as CustomerRequirements)).toEqual({
      ok: false,
      error: { code: "FIELD_INVALID", field },
    });
  });
});
