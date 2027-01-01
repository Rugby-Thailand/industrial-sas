import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import en from "../../../../messages/en/salesOrders.json";
import enSales from "../../../../messages/en/sales.json";

const orders = en.SalesOrders.errors;
const shared = enSales.Sales.errors;

const files = readdirSync("convex/sales").filter((name) =>
  /^orders.*\.ts$/u.test(name),
);
const sources = files.map((name) =>
  readFileSync(`convex/sales/${name}`, "utf8"),
);
const found = (pattern: RegExp) =>
  [
    ...new Set(
      sources.flatMap((text) =>
        [...text.matchAll(pattern)].map(([, code]) => code!),
      ),
    ),
  ].sort();

/** What the stock refuses for an order, besides what the orders say first. */
const STOCK_REASONS = ["SHARED_PALLET_GOES_WHOLE", "SHIPMENT_HAS_STOPS"];

// Thai has the same keys: `src/i18n/messages.test.ts` sees to that.
describe("the refusals of an order", () => {
  it("has words for every code", () => {
    const codes = found(
      /(?:refuse\(|tooFew\(|withPacked\(|code:)\s*"([A-Z_]+)"/gu,
    );
    expect(codes.length).toBeGreaterThan(20);
    expect(
      codes.filter((code) => !(code in orders) && !(code in shared)),
    ).toEqual([]);
  });

  it("has words for every reason that the stock gives", () => {
    const reasons = [...found(/\bofStock\(\s*"([A-Z_]+)"/gu), ...STOCK_REASONS];
    expect(reasons).toContain("DATE_IN_THE_PAST");
    expect(reasons.filter((reason) => !(reason in orders.job))).toEqual([]);
  });
});
