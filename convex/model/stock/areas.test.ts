import { describe, expect, it } from "vitest";

import { DEFAULT_POLE, poleHeightOf, poleOk, turnOf } from "./areas";

describe("the painted pole", () => {
  it("has the colour that a height reaches", () => {
    const at = (mm: number) => poleHeightOf(mm, DEFAULT_POLE);
    expect([at(300), at(900), at(901), at(1450), at(2200), at(2201)]).toEqual([
      "low",
      "low",
      "middle",
      "middle",
      "high",
      null,
    ]);
  });

  it("has its colours one above the other", () => {
    expect(poleOk(DEFAULT_POLE)).toBe(true);
    expect(poleOk({ low: 1500, middle: 1500, high: 2200 })).toBe(false);
    expect(poleOk({ low: 900, middle: 2300, high: 2200 })).toBe(false);
    expect(poleOk({ low: 299, middle: 1500, high: 2200 })).toBe(false);
    expect(poleOk({ low: 900, middle: 1500, high: 3001 })).toBe(false);
    expect(poleOk({ low: 900.5, middle: 1500, high: 2200 })).toBe(false);
  });
});

it("sends a pallet to its own row, then to nobody's, then to another's", () => {
  const rows = {
    ownHigh: { customerId: "A", height: "high" },
    own: { customerId: "A" },
    ownLow: { customerId: "A", height: "low" },
    high: { height: "high" },
    free: undefined,
    low: { height: "low" },
    others: { customerId: "B" },
    othersLow: { customerId: "B", height: "low" },
  } as const;
  const order = (pallet: Parameters<typeof turnOf>[1]) =>
    Object.keys(rows).sort(
      (a, b) =>
        turnOf(rows[a as keyof typeof rows], pallet) -
        turnOf(rows[b as keyof typeof rows], pallet),
    );
  expect(order({ customerId: "A", height: "high" })).toEqual(Object.keys(rows));
  // Of a customer without a row: where nobody is first.
  expect(order({ customerId: "C", height: "low" }).slice(0, 2)).toEqual([
    "low",
    "free",
  ]);
  // Nothing is known of it, so every free row is the same to it.
  expect(turnOf(undefined, {})).toBeLessThan(turnOf(rows.low, {}));
});
