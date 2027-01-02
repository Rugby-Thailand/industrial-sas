import { expect, it } from "vitest";

import {
  containerBalance,
  isDocumentFile,
  MAX_DOCUMENT_BYTES,
  onTimeShare,
} from "./records";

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
