/** The confirmation the customer gets. */
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import {
  contactOrder,
  plannerOrder,
  priceOrder,
  readyOrder,
} from "@tests/fixtures/order";

import { QuotationPaper } from "../paper/QuotationPaper";
import { orderPaperOf } from "./orderPaper";

const paperOf = (order: typeof contactOrder) =>
  orderPaperOf(order, () => "2027-01-02", "2027-01-01");
const text = (order: typeof contactOrder) =>
  render(<QuotationPaper paper={paperOf(order)!} />).container.textContent!;

it("says what we confirm, Thai first, and that nobody chose a day", () => {
  const words = text(readyOrder);
  for (const part of [
    "SO-0004",
    "PO-7782",
    "QT-0004",
    "53,928.00",
    "ใบยืนยันการสั่งซื้อ",
    "ส่งเมื่อท่านแจ้ง",
    "Delivery when you ask for it",
    "Dock 2",
    // The day is theirs, so only the price differs.
    "4.20 (ท่านระบุ 4.00)",
    "price 4.20, you wrote 4.00",
  ])
    expect(words).toContain(part);
  expect(words.indexOf("ใบยืนยันการสั่งซื้อ")).toBeLessThan(
    words.indexOf("ORDER CONFIRMATION"),
  );
  expect(words).not.toContain("delivery 15 January");
});

it("names who confirms, and never with an email address", () => {
  expect(text(readyOrder)).toContain("Nok Dee");
  const mail = { ...readyOrder, contact: "nok@example.com" };
  const confirmed = {
    versionNo: 1,
    confirmed: { by: "nok@example.com", at: 4, way: "PRINT" as const },
  };
  expect(text(mail)).not.toContain("@");
  expect(text({ ...mail, versions: [confirmed] })).not.toContain("@");
});

it("names a day that we keep different", () => {
  expect(text(contactOrder)).toMatch(/13\/01\/2570/);
});

it("carries no cost and no profit, and is not there for the Planner", () => {
  expect(JSON.stringify(paperOf(priceOrder))).not.toMatch(
    /cost|profit|34440|margin/i,
  );
  expect(paperOf(plannerOrder)).toBeNull();
});

it("says how it is billed only when it goes in more than one part", () => {
  expect(text(readyOrder)).not.toContain("Billed");
  const parts = {
    ...readyOrder,
    offer: { ...readyOrder.offer!, pays: "EACH" as const },
  };
  expect(text(parts)).toContain("เรียกเก็บเงิน");
  expect(text(parts)).toContain("each delivery");
  // What is chosen on the page shows before it is confirmed.
  const chosen = orderPaperOf(
    readyOrder,
    () => "2027-01-02",
    "2027-01-01",
    "ORDER",
  );
  expect(
    render(<QuotationPaper paper={chosen!} />).container.textContent,
  ).toContain("with the order");
});
