import { describe, expect, it } from "vitest";

import { quotationMoney } from "../../../convex/model/sales/money";
import { costEachE4, newCostLine, setCostEach } from "./costDraft";
import {
  bpsText,
  e4Text,
  quantitiesIn,
  readBps,
  readE4,
  readQuantity,
  readSatang,
  readSigned,
  satangText,
  tooMany,
} from "./numbers";
import { thaiBaht } from "./paper/thaiBaht";
import {
  discountValue,
  firstPrice,
  lineSums,
  pricedLine,
  setDiscount,
  setMargin,
  setMarkup,
  setPays,
  setPrice,
  setProfit,
  setQuantity,
  swapDiscount,
  type PriceLine,
  type Typed,
} from "./priceLine";

const LIMIT = 1_200;
const done = <T>(result: Typed<T>): T => {
  if (!result.ok) throw new Error(result.problem);
  return result.value;
};
const total = (...lines: PriceLine[]) =>
  quotationMoney(
    lines.map((line) => pricedLine(line)),
    { limitBps: LIMIT },
  )!;

/** The box of the drawing: 12,000 at a cost of 3.444 each. */
const box = (eachSatang: number | null = 420): PriceLine => ({
  kind: "PRODUCT",
  text: "Mailer box",
  unit: "ใบ",
  addedBy: "COST",
  quantities: [
    { units: 8_000, scale: 0, eachSatang: 460 },
    { units: 12_000, scale: 0, eachSatang },
  ],
  chosen: 1,
  cost: { eachE4: [37_700, 34_440], extras: [] },
});
const free: PriceLine = {
  kind: "TEXT",
  text: "Foam insert, black",
  unit: "ชิ้น",
  addedBy: "PRICE",
  quantities: [{ units: 12_000, scale: 0, eachSatang: 150 }],
  chosen: 0,
  discount: { kind: "PERCENT", value: 1_000 },
  cost: null,
};
const sums = (line: PriceLine) => lineSums(line, LIMIT);

describe("the numbers of the drawing", () => {
  it("proposes 4.20 and gives the profit of it", () => {
    const line = box();
    expect(firstPrice(line.quantities[1]!, line.cost, 1, LIMIT)).toBe(420);
    expect(sums(line)).toMatchObject({
      paysSatang: 420,
      profitSatang: 907_200,
      marginBps: 1_800,
      lowestSatang: 392,
      under: false,
    });
    expect(bpsText(sums(line).markupBps!, 0)).toBe("22");
    expect(total(line).money.totalSatang).toBe(5_392_800);
  });

  it("makes a lower price for the customer a discount", () => {
    const line = done(setPays(box(), 400));
    expect(line.quantities[1]!.eachSatang).toBe(420);
    expect(discountValue(line, LIMIT)).toBe(476);
    expect(sums(line).paysSatang).toBe(400);
    expect(total(line).money.totalSatang).toBe(5_136_000);
    // The hoped 3.90 is under the limit.
    const low = done(setPays(box(), 390));
    expect(discountValue(low, LIMIT)).toBe(714);
    expect(total(low).money.totalSatang).toBe(5_007_600);
    expect(total(low).profit.under).toBe(true);
  });

  it("makes a higher price for the customer the new price", () => {
    const line = done(setPays(done(setPays(box(), 400)), 450));
    expect(line).toMatchObject({ discount: undefined });
    expect(line.quantities[1]!.eachSatang).toBe(450);
  });

  it("takes a discount in percent", () => {
    const line = done(setDiscount(box(), "PERCENT", 500));
    expect(sums(line).paysSatang).toBe(399);
    expect(total(line).money.totalSatang).toBe(5_123_160);
    expect(bpsText(sums(line).marginBps!, 1)).toBe("13.7");
  });

  it("finds the price for a profit, a margin and a markup", () => {
    const each = (line: PriceLine) => line.quantities[1]!.eachSatang;
    expect(each(done(setMargin(box(), 4_200)))).toBe(594);
    expect(each(done(setProfit(box(), 1_000_000)))).toBe(428);
    expect(each(done(setMarkup(box(), 5_000)))).toBe(517);
    // With a discount the price rises, and the profit is still what was typed.
    const line = done(
      setProfit(done(setDiscount(box(), "PERCENT", 1_000)), 1_000_000),
    );
    expect(discountValue(line, LIMIT)).toBe(1_000);
    expect(sums(line).profitSatang).toBeGreaterThanOrEqual(1_000_000);
    expect(sums(line).profitSatang).toBeLessThan(1_012_000);
  });

  it("counts a line without a cost in the total and not in the profit", () => {
    expect(sums(free)).toMatchObject({
      netSatang: 1_620_000,
      costSatang: null,
    });
    const all = total(box(), free);
    expect(all.money.netSatang).toBe(6_660_000);
    expect(all.profit).toMatchObject({
      profitSatang: 907_200,
      linesWithoutCost: 1,
    });
    const known = { ...free, cost: { eachE4: [10_000], extras: [] } };
    expect(sums(known).profitSatang).toBe(420_000);
  });

  it("spreads a cost that is paid once", () => {
    const pallets = {
      ...setCostEach(
        newCostLine("Pallets", [{ units: 40, scale: 0 }]),
        0,
        850_000,
      ),
      extras: [{ name: "Nails", amountE4: 4_000_000, per: "ONCE" as const }],
    };
    expect(costEachE4(pallets, 0)).toBe(950_000);
    expect(
      firstPrice(
        { units: 40, scale: 0 },
        { eachE4: [850_000], extras: pallets.extras },
        0,
        LIMIT,
      ),
    ).toBe(11_586);
  });
});

describe("typing that cannot be", () => {
  it("says why, and leaves the line alone", () => {
    const problem = (result: Typed<PriceLine>) => !result.ok && result.problem;
    expect(problem(setPays(box(), 0))).toBe("ABOVE_ZERO");
    expect(problem(setPrice(box(), 200_000_000))).toBe("TOO_MUCH");
    expect(problem(setDiscount(box(), "PERCENT", 10_000))).toBe(
      "DISCOUNT_TOO_LARGE",
    );
    expect(problem(setMargin(box(), 10_000))).toBe("UNDER_WHOLE");
    expect(problem(setProfit(box(), -5_000_000))).toBe("NO_PRICE");
    expect(problem(setMargin(free, 1_000))).toBe("NO_PRICE");
    expect(problem(setQuantity(box(), 1, { units: 80_000, scale: 1 }))).toBe(
      "QUANTITY_TWICE",
    );
  });

  it("keeps what the customer pays when the discount changes its unit", () => {
    const line = done(setPays(box(), 400));
    const baht = swapDiscount(line, LIMIT);
    expect(baht.discount).toEqual({ kind: "AMOUNT", value: 240_000 });
    expect(sums(baht).netSatang).toBe(sums(line).netSatang);
    expect(swapDiscount(baht, LIMIT).discount).toEqual({
      kind: "PERCENT",
      value: 476,
    });
  });
});

describe("a cost for each quantity", () => {
  it("fills the other quantities until they are typed themselves", () => {
    const two = newCostLine("Box", [
      { units: 8_000, scale: 0 },
      { units: 12_000, scale: 0 },
    ]);
    const first = setCostEach(setCostEach(two, 0, 30_000), 0, 35_120);
    expect(first.eachE4).toEqual([35_120, 35_120]);
    expect(setCostEach(first, 1, 34_440).eachE4).toEqual([35_120, 34_440]);
  });
});

describe("reading and showing numbers", () => {
  it("reads what people type", () => {
    expect(readSatang("1,250.5")).toBe(125_050);
    expect(readSatang("4.205")).toBeNull();
    expect(readSatang("")).toBeNull();
    expect(readE4("3.444")).toBe(34_440);
    expect(readSigned("-300")).toBe(-30_000);
    expect(readQuantity("12 000")).toEqual({ units: 12_000, scale: 0 });
    expect(readQuantity("2.50")).toEqual({ units: 25, scale: 1 });
    expect(readQuantity("0")).toBeNull();
  });

  it("refuses misplaced commas while keeping thousands separators", () => {
    expect(readBps("2,5")).toBeNull();
    expect(readSatang("12,50")).toBeNull();
    expect(readE4("3,44")).toBeNull();
    expect(readSigned("-12,50")).toBeNull();
    expect(readQuantity("1,5")).toBeNull();
    expect(tooMany("1,0000000000")).toBe(false);
    expect(readQuantity("12,000")).toEqual({ units: 12_000, scale: 0 });
    expect(readSatang("1,250.50")).toBe(125_050);
    expect(readSigned("-1,250.50")).toBe(-125_050);
    expect(tooMany("2,000,000,000")).toBe(true);
  });

  it("finds the quantities in the customer's words", () => {
    const units = (text: string) => quantitiesIn(text).map((one) => one.units);
    expect(units("8,000, 12,000 or 20,000")).toEqual([8_000, 12_000, 20_000]);
    expect(units("8000,12000")).toEqual([8_000, 12_000]);
    expect(units("40 ตัว")).toEqual([40]);
    expect(units("as before")).toEqual([]);
  });

  it("shows them short", () => {
    expect(satangText(5_392_800)).toBe("53,928.00");
    expect(e4Text(34_440)).toBe("3.444");
    expect(e4Text(950_000)).toBe("95.00");
  });

  it("writes an amount in Thai words", () => {
    expect(thaiBaht(5_392_800)).toBe("ห้าหมื่นสามพันเก้าร้อยยี่สิบแปดบาทถ้วน");
    expect(thaiBaht(6_983_676)).toBe(
      "หกหมื่นเก้าพันแปดร้อยสามสิบหกบาทเจ็ดสิบหกสตางค์",
    );
    expect(thaiBaht(100_000_100)).toBe("หนึ่งล้านเอ็ดบาทถ้วน");
    expect(thaiBaht(1_121_00)).toBe("หนึ่งพันหนึ่งร้อยยี่สิบเอ็ดบาทถ้วน");
    expect(thaiBaht(100)).toBe("หนึ่งบาทถ้วน");
    expect(thaiBaht(50)).toBe("ห้าสิบสตางค์");
    expect(thaiBaht(0)).toBe("ศูนย์บาทถ้วน");
  });
});
