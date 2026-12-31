import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { pricedOffer, quotation } from "@tests/fixtures/quotation";

import { paperOf } from "./paperData";
import { QuotationPaper } from "./QuotationPaper";

const text = (paper: NonNullable<ReturnType<typeof paperOf>>) =>
  render(<QuotationPaper paper={paper} />).container.textContent;

it("prints the price of the chosen quantity, Thai first, and never our cost", () => {
  const paper = paperOf(quotation())!;
  const words = text(paper);
  expect(words).toContain("QT-0001");
  expect(words).toContain("Mailer box");
  // Our numbers: 12,000 × 4.20, with 7% tax.
  expect(words).toContain("50,400.00");
  expect(words).toContain("53,928.00");
  expect(words).toContain("ห้าหมื่นสามพันเก้าร้อยยี่สิบแปดบาทถ้วน");
  expect(words!.indexOf("ใบเสนอราคา")).toBeLessThan(
    words!.indexOf("QUOTATION"),
  );
  expect(words).not.toMatch(/3\.44|34440|34,440/);
  expect(JSON.stringify(paper)).not.toMatch(/cost|profit/i);
});

it("has no paper for somebody who may not see the price", () => {
  expect(paperOf(quotation({ offer: undefined }))).toBeNull();
});

it("takes a discount on everything off before the tax", () => {
  const words = text(
    paperOf(
      quotation({
        offer: { ...pricedOffer, discount: { kind: "PERCENT", value: 1000 } },
      }),
    )!,
  );
  expect(words).toContain("45,360.00");
  expect(words).toContain("48,535.20");
});
