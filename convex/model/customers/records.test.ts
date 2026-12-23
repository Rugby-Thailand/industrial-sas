import { describe, expect, it } from "vitest";

import {
  containerBalance,
  isDocumentFile,
  MAX_DOCUMENT_BYTES,
  onTimeShare,
  validateComplaint,
  type ComplaintInput,
} from "./records";

const OPEN: ComplaintInput = {
  receivedOn: "2026-12-01",
  words: " Boxes arrived wet ",
  status: "OPEN",
};
const CLOSED: ComplaintInput = {
  ...OPEN,
  containment: "Sorted the stock",
  rootCause: "Truck roof leaked",
  correctiveAction: "Checked every truck",
  status: "CLOSED",
  closedOn: "2026-12-09",
};

describe("complaints", () => {
  it("asks for more as the complaint moves on", () => {
    expect(validateComplaint(OPEN)).toEqual({
      ok: true,
      value: { ...OPEN, words: "Boxes arrived wet" },
    });
    expect(validateComplaint(CLOSED).ok).toBe(true);
    for (const [field, input] of [
      ["words", { ...OPEN, words: " " }],
      ["receivedOn", { ...OPEN, receivedOn: "2026-02-30" }],
      ["receivedOn", { ...OPEN, receivedOn: "2026-13-01" }],
      ["receivedOn", { ...OPEN, receivedOn: "2026-00-10" }],
      ["closedOn", { ...CLOSED, closedOn: "2026-12-99" }],
      ["quantity", { ...OPEN, quantity: -1 }],
      ["containment", { ...OPEN, status: "CONTAINED" }],
      ["rootCause", { ...CLOSED, rootCause: "" }],
      ["correctiveAction", { ...CLOSED, correctiveAction: undefined }],
      ["closedOn", { ...CLOSED, closedOn: "2026-11-30" }],
    ] as const)
      expect(validateComplaint(input as ComplaintInput)).toEqual({
        ok: false,
        error: { code: "FIELD_INVALID", field },
      });
  });

  it("drops the closing date when it is opened again", () => {
    const reopened = validateComplaint({ ...CLOSED, status: "CONTAINED" });
    expect(reopened.ok && "closedOn" in reopened.value).toBe(false);
  });
});

it("never lets more containers leave than are held", () => {
  expect(containerBalance(3, 2, "IN")).toBe(5);
  expect(containerBalance(3, 3, "OUT")).toBe(0);
  expect(containerBalance(3, 4, "OUT")).toBeNull();
  expect(containerBalance(3, 0, "IN")).toBeNull();
  expect(containerBalance(3, 1.5, "IN")).toBeNull();
});

it("shows a percentage only with enough history behind it", () => {
  expect(onTimeShare({ onTime: 19, late: 1, historyDays: 90 })).toBe(0.95);
  expect(onTimeShare({ onTime: 19, late: 1, historyDays: 89 })).toBeNull();
  expect(onTimeShare({ onTime: 18, late: 1, historyDays: 365 })).toBeNull();
});

it("accepts PDFs and pictures up to the size limit", () => {
  expect(isDocumentFile("application/pdf", MAX_DOCUMENT_BYTES)).toBe(true);
  expect(isDocumentFile("application/pdf", MAX_DOCUMENT_BYTES + 1)).toBe(false);
  expect(isDocumentFile("image/png", 0)).toBe(false);
  expect(isDocumentFile("text/html", 10)).toBe(false);
});
