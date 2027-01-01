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
    "4.20 บาท (ท่านระบุ 4.00 บาท)",
    "price 4.20 baht, you wrote 4.00 baht",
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

it("names an item once over its days, and puts them before the totals", () => {
  const long = "ก".repeat(200);
  const [line] = readyOrder.lines;
  const order = {
    ...readyOrder,
    lines: [
      {
        ...line!,
        text: long,
        deliveries: [
          { ...line!.deliveries[0]!, no: 1, on: "2027-01-11", place: long },
          { ...line!.deliveries[0]!, no: 2, on: "2027-02-10" },
        ],
      },
    ],
  };
  const { getByRole, getByTestId } = render(
    <QuotationPaper paper={paperOf(order)!} />,
  );
  const days = getByRole("table", { name: "กำหนดส่ง / Deliveries" });
  expect(days.textContent!.split(long)).toHaveLength(3);
  expect(days.querySelectorAll("tbody")).toHaveLength(1);
  expect(days.querySelectorAll("tbody tr")).toHaveLength(3);
  // The days break over pages by themselves; the totals stay with signatures.
  const paper = getByTestId("quotation-paper");
  const closing = paper.lastElementChild!;
  expect(closing.contains(days)).toBe(false);
  expect(
    days.compareDocumentPosition(closing) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});
