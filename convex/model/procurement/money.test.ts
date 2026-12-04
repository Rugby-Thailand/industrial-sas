import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  formatDecimal,
  formatMoney,
  lineAmountMinor,
  parseDecimal,
  parseMoney,
  quantityUnitsAt,
  totalMinor,
} from "./money";
import { requestNumber, routingKey, validateDraft } from "./requests";

describe("purchasing money and quantities", () => {
  it("parses typed decimals with their explicit scale and refuses extra precision", () => {
    expect(parseDecimal(" 1,250.50 ", 3)).toEqual({ units: 125050, scale: 2 });
    expect(parseDecimal("7", 3)).toEqual({ units: 7, scale: 0 });
    expect(parseDecimal("0.1234", 3)).toBeNull();
    expect(parseDecimal("-1", 3)).toBeNull();
    expect(parseDecimal("1e3", 3)).toBeNull();
    expect(parseDecimal("2,5", 3)).toBeNull();
    expect(parseDecimal("1,,250.50", 3)).toBeNull();
    expect(parseMoney("12.5", "THB")).toBe(1250);
    expect(parseMoney("12.5", "JPY")).toBeNull();
    expect(formatMoney(1250, "THB")).toBe("12.50");
    expect(formatDecimal(5, 3)).toBe("0.005");
  });

  it("converts typed quantities to integer units at a fixed scale with minimum and safe-integer checks", () => {
    expect(quantityUnitsAt("12.5", 3)).toBe(12500);
    expect(quantityUnitsAt(" 1,250 ", 2)).toBe(125000);
    expect(quantityUnitsAt("2.50", 2)).toBe(250);
    expect(quantityUnitsAt("2.501", 2)).toBeNull();
    expect(quantityUnitsAt("0", 2)).toBeNull();
    expect(quantityUnitsAt("0", 2, 0)).toBe(0);
    expect(quantityUnitsAt("0.00", 3, 0)).toBe(0);
    expect(quantityUnitsAt("-1", 2, 0)).toBeNull();
    expect(quantityUnitsAt("", 2, 0)).toBeNull();
    expect(quantityUnitsAt("9007199254740991", 0)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(quantityUnitsAt("9007199254740991", 1)).toBeNull();
  });

  it("rounds a line amount half up once, exactly", () => {
    expect(lineAmountMinor({ units: 1, scale: 3 }, 500)).toBe(1); // 0.5 → 1
    expect(lineAmountMinor({ units: 1, scale: 3 }, 499)).toBe(0);
    expect(lineAmountMinor({ units: 2500, scale: 3 }, 1999)).toBe(4998); // 4997.5
    expect(
      lineAmountMinor({ units: Number.MAX_SAFE_INTEGER, scale: 0 }, 2),
    ).toBeNull();
    expect(totalMinor([Number.MAX_SAFE_INTEGER, 1])).toBeNull();
  });

  it("formats and parses decimals as inverses", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10 ** 12 }),
        fc.integer({ min: 0, max: 3 }),
        (units, scale) => {
          expect(parseDecimal(formatDecimal(units, scale), 3)).toEqual({
            units,
            scale,
          });
        },
      ),
    );
  });

  it("keeps a line amount within half a minor unit of the exact product", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10 ** 9 }),
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 10 ** 6 }),
        (units, scale, price) => {
          const amount = lineAmountMinor({ units, scale }, price)!;
          const exact = (BigInt(units) * BigInt(price) * 2n) as bigint;
          const doubled = BigInt(amount) * 2n * 10n ** BigInt(scale);
          // |2·amount·10^s − 2·q·p| ≤ 10^s, ties rounding up.
          const delta = doubled - exact;
          expect(delta <= 10n ** BigInt(scale)).toBe(true);
          expect(delta > -(10n ** BigInt(scale))).toBe(true);
        },
      ),
    );
  });
});

const line = {
  description: "Gloves",
  quantityUnits: 2500,
  quantityScale: 3,
  unit: "box",
  unitPriceMinor: 1999,
};
const draft = {
  title: " Safety stock ",
  department: "Production ",
  category: "PPE",
  currency: "THB",
  lines: [line],
};

describe("purchase request drafts", () => {
  it("normalizes a draft, keys new lines and totals in minor units", () => {
    const result = validateDraft(draft, new Set(), 1);
    expect(result).toEqual({
      ok: true,
      value: {
        title: "Safety stock",
        department: "Production",
        departmentKey: "production",
        category: "PPE",
        categoryKey: "ppe",
        currency: "THB",
        lines: [{ ...line, lineKey: "L1", amountMinor: 4998 }],
        totalMinor: 4998,
        nextLineNumber: 2,
      },
    });
  });

  it("keeps existing line keys stable and never reuses a removed key", () => {
    const result = validateDraft(
      {
        ...draft,
        lines: [line, { ...line, lineKey: "L2" }],
      },
      new Set(["L1", "L2"]),
      3,
    );
    expect(result.ok && result.value.lines.map((row) => row.lineKey)).toEqual([
      "L3",
      "L2",
    ]);
    expect(
      validateDraft(
        { ...draft, lines: [{ ...line, lineKey: "L9" }] },
        new Set(["L1"]),
        2,
      ),
    ).toEqual({
      ok: false,
      error: { code: "FIELD_INVALID", field: "lines.0.lineKey" },
    });
  });

  it("refuses unsupported currencies, empty lines and invalid quantities", () => {
    const refusal = (input: Partial<typeof draft> & object) =>
      validateDraft({ ...draft, ...input }, new Set(), 1);
    expect(refusal({ currency: "XXX" })).toMatchObject({
      error: { field: "currency" },
    });
    expect(refusal({ lines: [] })).toMatchObject({ error: { field: "lines" } });
    expect(refusal({ lines: [{ ...line, quantityUnits: 0 }] })).toMatchObject({
      error: { field: "lines.0.quantity" },
    });
    expect(refusal({ lines: [{ ...line, quantityScale: 4 }] })).toMatchObject({
      error: { field: "lines.0.quantity" },
    });
    expect(refusal({ neededBy: "2026-02-30" } as never)).toMatchObject({
      error: { field: "neededBy" },
    });
  });

  it("formats request numbers and routing keys", () => {
    expect(requestNumber(42)).toBe("PR-000042");
    expect(routingKey("  Ｍaintenance   Team ")).toBe("maintenance team");
  });
});
