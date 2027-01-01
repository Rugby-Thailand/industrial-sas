import { describe, expect, it } from "vitest";

import {
  costOfQuantity,
  offeredMoney,
  priceForMargin,
  quotationMoney,
  shareBps,
  type ExtraCost,
  type LineDiscount,
  type PricedLine,
  type WholeDiscount,
} from "./money";

const LIMIT = 1_200;
const pieces = (units: number, scale = 0) => ({ units, scale });
/** The box of the drawing: 3.4440 baht each, 12,000 pieces. */
const BOX = { eachE4: 34_440, extras: [] };
const Q = pieces(12_000);

const box = (
  eachSatang: number,
  discount?: LineDiscount,
  costSatang: number | null = costOfQuantity(Q, BOX),
): PricedLine => ({ quantity: Q, eachSatang, discount, costSatang });

const work = (
  lines: readonly PricedLine[],
  discount?: WholeDiscount,
  depositBps?: number,
) => quotationMoney(lines, { limitBps: LIMIT, discount, depositBps })!;

describe("a discount for paying early", () => {
  const early = (each: number, earlyBps: number) =>
    quotationMoney([box(each)], { limitBps: LIMIT, earlyBps })!;

  it("only decides whether it is under the limit", () => {
    const plain = work([box(420)]);
    const { money, profit } = early(420, 1_000);
    expect(money).toEqual(plain.money);
    expect(profit).toEqual({ ...plain.profit, under: true });
    expect(early(420, 0)).toEqual(plain);
    // All of it back: nothing is left of the price.
    expect(early(420, 10_000).profit.under).toBe(true);
    // 4.35 less 10% is 3.915, and 4.34 less 10% is 3.906: 11.8% of it is left.
    expect(early(435, 1_000).profit.under).toBe(false);
    expect(early(434, 1_000).profit.under).toBe(true);
  });

  it("raises the lowest price that keeps the limit", () => {
    expect(priceForMargin(Q, BOX, LIMIT, 1_000)).toBe(435);
    expect(priceForMargin(Q, BOX, LIMIT, 10_000)).toBeNull();
  });
});

describe("the numbers of the drawing", () => {
  it("adds up cost, price, VAT and profit", () => {
    expect(costOfQuantity(Q, BOX)).toBe(4_132_800);
    const { money, profit } = work([box(420)], undefined, 3_000);
    expect(money).toMatchObject({
      goodsSatang: 5_040_000,
      vatSatang: 352_800,
      totalSatang: 5_392_800,
      depositSatang: 1_617_840,
    });
    expect(profit).toEqual({
      costSatang: 4_132_800,
      baseSatang: 5_040_000,
      profitSatang: 907_200,
      marginBps: 1_800,
      under: false,
      linesWithoutCost: 0,
    });
    expect(shareBps(907_200, 4_132_800)).toBe(2_195);
  });

  it("suggests 4.20 for 18% and allows nothing under 3.92", () => {
    expect(priceForMargin(Q, BOX, 1_800)).toBe(420);
    expect(priceForMargin(Q, BOX, LIMIT)).toBe(392);
    expect(work([box(392)]).profit).toMatchObject({
      marginBps: 1_214,
      under: false,
    });
    expect(work([box(391)]).profit.under).toBe(true);
  });

  it("takes 5% from a line", () => {
    const { money, profit } = work([box(420, { kind: "PERCENT", value: 500 })]);
    expect(money).toMatchObject({
      lines: [{ offSatang: 252_000, netSatang: 4_788_000 }],
      totalSatang: 5_123_160,
    });
    expect(profit.marginBps).toBe(1_368);
  });

  it.each([
    [390, 5_007_600, 1_169, true],
    [392, 5_033_280, 1_214, false],
    [400, 5_136_000, 1_390, false],
    [340, 4_365_600, -129, true],
  ])("lets the customer pay %i each", (value, total, margin, under) => {
    const { money, profit } = work([box(420, { kind: "EACH", value })]);
    expect(money.totalSatang).toBe(total);
    expect(profit).toMatchObject({ marginBps: margin, under });
  });

  it("shows the discount and the loss of a price under the cost", () => {
    const four = work([box(420, { kind: "EACH", value: 400 })]).money;
    expect(shareBps(four.lines[0]!.offSatang, four.goodsSatang)).toBe(476);
    const { money, profit } = work([box(420, { kind: "EACH", value: 340 })]);
    expect(money).toMatchObject({
      lines: [{ offSatang: 960_000 }],
      netSatang: 4_080_000,
      vatSatang: 285_600,
    });
    expect(profit.profitSatang).toBe(-52_800);
  });

  it("counts a line without a cost in the total and not in the profit", () => {
    const free = (costSatang: number | null): PricedLine => ({
      quantity: Q,
      eachSatang: 150,
      discount: { kind: "PERCENT", value: 1_000 },
      costSatang,
    });
    const { money, profit } = work([box(420), free(null)]);
    expect(money).toMatchObject({
      lines: [{}, { netSatang: 1_620_000 }],
      netSatang: 6_660_000,
    });
    expect(profit).toMatchObject({
      profitSatang: 907_200,
      linesWithoutCost: 1,
    });
    expect(
      work([box(420), free(costOfQuantity(Q, { eachE4: 10_000, extras: [] }))])
        .profit.profitSatang,
    ).toBe(907_200 + 420_000);
  });

  it("takes one more discount from everything", () => {
    const text: PricedLine = {
      quantity: Q,
      eachSatang: 135,
      costSatang: null,
    };
    const { money, profit } = work([box(420), text], {
      kind: "PERCENT",
      value: 200,
    });
    expect(money).toMatchObject({
      subtotalSatang: 6_660_000,
      offSatang: 133_200,
      totalSatang: 6_983_676,
    });
    // The box carries its own part of the discount.
    expect(profit).toMatchObject({
      baseSatang: 4_939_200,
      profitSatang: 806_400,
    });
  });

  it("spreads a cost paid once over the quantity", () => {
    const extras: ExtraCost[] = [
      { name: "Mould", amountE4: 4_000_000, per: "ONCE" },
    ];
    const cost = { eachE4: 850_000, extras };
    expect(costOfQuantity(pieces(40), cost)).toBe(380_000);
    expect(priceForMargin(pieces(40), cost, 1_800)).toBe(11_586);
  });
});

describe("rounding and edges", () => {
  it("rounds half a satang up, once for each amount", () => {
    // 0.5 kg at 0.25 baht is 12.5 satang.
    expect(
      work([{ quantity: pieces(5, 1), eachSatang: 25, costSatang: null }])
        .money,
    ).toMatchObject({ goodsSatang: 13, vatSatang: 1, totalSatang: 14 });
    // 3 pieces of 0.3333 baht are 99.99 satang.
    expect(costOfQuantity(pieces(3), { eachE4: 3_333, extras: [] })).toBe(100);
    // VAT of 0.50 baht is 3.5 satang.
    expect(
      work([{ quantity: pieces(1), eachSatang: 50, costSatang: null }]).money
        .vatSatang,
    ).toBe(4);
  });

  it("compares the limit before rounding", () => {
    // Exactly 12% is allowed; one satang less of price is not.
    const line = (eachSatang: number): PricedLine => ({
      quantity: pieces(1),
      eachSatang,
      costSatang: 88_000,
    });
    expect(work([line(100_000)]).profit).toMatchObject({
      marginBps: 1_200,
      under: false,
    });
    expect(work([line(99_999)]).profit).toMatchObject({
      marginBps: 1_200,
      under: true,
    });
  });

  it("never lets a discount pass the price", () => {
    const { money, profit } = work(
      [box(420, { kind: "AMOUNT", value: 99_999_999 })],
      { kind: "AMOUNT", value: 500 },
    );
    expect(money.totalSatang).toBe(0);
    expect(profit).toMatchObject({ marginBps: null, under: true });
    // Paying more than the list price is no discount.
    expect(work([box(420, { kind: "EACH", value: 500 })]).money.netSatang).toBe(
      5_040_000,
    );
  });

  it("knows no cost from nothing, and a cost of zero from a zero", () => {
    expect(costOfQuantity(Q, { eachE4: null, extras: [] })).toBeNull();
    expect(priceForMargin(Q, { eachE4: null, extras: [] }, 1_800)).toBeNull();
    expect(costOfQuantity(Q, { eachE4: 0, extras: [] })).toBe(0);
    expect(work([box(420, undefined, null)]).profit).toMatchObject({
      under: false,
      marginBps: null,
      linesWithoutCost: 1,
    });
    expect(work([]).money.totalSatang).toBe(0);
  });

  it("refuses an amount that is too large to be exact", () => {
    expect(
      quotationMoney(
        [
          {
            quantity: pieces(1_000_000_000),
            eachSatang: 1_000_000,
            costSatang: null,
          },
        ],
        { limitBps: LIMIT },
      ),
    ).toBeNull();
  });
});

describe("every quantity that is offered", () => {
  const FEW = pieces(1_000);
  /** 10.00 for 1,000 at a cost of 9.00: 10%, under the limit. */
  const few = (eachSatang: number, discount?: LineDiscount): PricedLine => ({
    quantity: FEW,
    eachSatang,
    discount,
    costSatang: 900_000,
  });
  const offered = (
    chosen: PricedLine,
    others: readonly PricedLine[],
    more: { discount?: WholeDiscount; earlyBps?: number } = {},
  ) => offeredMoney([{ chosen, others }], { limitBps: LIMIT, ...more })!;

  it("counts for the limit, and changes none of the sums", () => {
    const alone = quotationMoney([box(420)], { limitBps: LIMIT })!;
    expect(alone.profit.under).toBe(false);
    expect(offered(box(420), [few(1_030)])).toEqual(alone);
    const low = offered(box(420), [few(1_030), few(1_000)]);
    expect(low.money).toEqual(alone.money);
    expect(low.profit).toEqual({ ...alone.profit, under: true });
  });

  it("counts with what goes off everything, and off the line in percent only", () => {
    const fine = few(1_030);
    expect(offered(box(420), [fine], { earlyBps: 200 }).profit.under).toBe(
      true,
    );
    const two = { kind: "PERCENT", value: 200 } as const;
    expect(offered(box(420), [fine], { discount: two }).profit.under).toBe(
      true,
    );
    expect(offered(box(420), [{ ...fine, discount: two }]).profit.under).toBe(
      true,
    );
    // Given for the chosen number alone.
    for (const discount of [
      { kind: "AMOUNT", value: 500_000 },
      { kind: "EACH", value: 500 },
    ] as const)
      expect(offered(box(420), [{ ...fine, discount }]).profit.under).toBe(
        false,
      );
  });

  it("leaves a fixed amount off everything with the chosen numbers", () => {
    const off = { kind: "AMOUNT", value: 50_000 } as const;
    expect(
      offered(box(420), [few(1_030)], { discount: off }).profit.under,
    ).toBe(false);
    expect(
      offered(box(420), [few(1_000)], { discount: off }).profit.under,
    ).toBe(true);
  });

  it("is too large when another quantity is", () => {
    const most: PricedLine = {
      quantity: pieces(1_000_000_000),
      eachSatang: 1,
      costSatang: 2_000_000_000_000,
    };
    expect(
      offeredMoney([{ chosen: box(420), others: [most] }], {
        limitBps: LIMIT,
      }),
    ).toBeNull();
  });

  it("looks at the whole quotation, with the least of every line", () => {
    const line = (chosen: PricedLine, others: readonly PricedLine[] = []) => ({
      chosen,
      others,
    });
    const at = (lines: Parameters<typeof offeredMoney>[0]) =>
      offeredMoney(lines, { limitBps: LIMIT })!.profit.under;
    // What one line leaves above the limit can carry another.
    expect(at([line(few(1_030), [few(1_000)]), line(box(600))])).toBe(false);
    expect(
      at([line(few(1_030), [few(1_000)]), line(box(600), [box(392)])]),
    ).toBe(true);
    // Without a cost nothing is known, so nothing is low.
    expect(
      at([line(box(420, undefined, null), [box(1, undefined, null)])]),
    ).toBe(false);
  });
});
