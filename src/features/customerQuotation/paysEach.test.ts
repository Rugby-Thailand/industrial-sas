/**
 * What one costs the customer is said on the server, on the screens of our
 * people, on the customer's page and in the orders. All of them have to say
 * the same, or the customer's own price "differs".
 */
import { chance } from "@tests/fixtures/chance";
import { expect, it } from "vitest";

import {
  quotationMoney,
  type LineDiscount,
} from "../../../convex/model/sales/money";
import {
  amountOf,
  compareOrder,
  differsOf,
  paysEach,
  type KnownPrice,
} from "../../../convex/model/sales/orders";
import { lineSums } from "../sales/priceLine";
import { paysEachSatang } from "./paper";

type Case = {
  readonly quantity: { readonly units: number; readonly scale: number };
  readonly eachSatang: number;
  readonly discount: LineDiscount | undefined;
};
/** What each of them says, for the same line. */
function saidBy({ quantity, eachSatang, discount }: Case) {
  const amount = amountOf(quantity);
  const price = { eachSatang, discount };
  const { netSatang } = quotationMoney(
    [{ quantity, eachSatang, discount, costSatang: null }],
    { limitBps: 0 },
  )!.money.lines[0]!;
  const known: KnownPrice = {
    ...price,
    quantity,
    from: { kind: "QUOTATION", number: "QT-0001" },
    quoted: true,
    ask: false,
  };
  const quantities = [{ ...quantity, eachSatang }];
  const server = paysEach(price, amount);
  /** The customer orders it with this price on their paper. */
  const asked = (theirSatang: number) =>
    compareOrder(
      {
        fromQuotation: true,
        asksDays: false,
        lines: [
          {
            ...{ no: 1, amount, kind: "TEXT", asksPrice: false },
            ...{ item: ["box", "pcs"], theirSatang, known, deliveries: [] },
          },
        ],
      },
      new Map(),
    ).questions.map(({ kind }) => kind);
  return {
    server,
    screen: lineSums(
      {
        ...{ kind: "TEXT", text: "Box", unit: "pcs", addedBy: "PRICE" },
        ...{ quantities, chosen: 0, discount, cost: null },
      },
      1_200,
    ).paysSatang,
    customer: paysEachSatang({
      ...{ text: "Box", unit: "pcs", quantities, chosen: 0, netSatang },
      ...(discount ? { discount } : {}),
    }),
    same: asked(server),
    other: asked(server + 1),
    differs: differsOf([
      {
        ...{ no: 1, amount, theirSatang: server, price, deliveries: [] },
      },
    ]).prices,
    netSatang,
  };
}

it.each([
  // 3 × 0.35 less 10% is 0.94 on the paper. Less 10% of one it would be 0.32.
  [{ units: 3, scale: 0 }, 35, { kind: "PERCENT", value: 1_000 }, 31],
  [{ units: 3, scale: 0 }, 1_000, { kind: "AMOUNT", value: 100 }, 967],
  [{ units: 12_000, scale: 0 }, 420, { kind: "AMOUNT", value: 240_000 }, 400],
  // A price that was said for one stays, also when the line is rounded.
  [{ units: 1, scale: 3 }, 420, { kind: "EACH", value: 333 }, 333],
  [{ units: 1, scale: 3 }, 333, undefined, 333],
  // So little goes off that the line stays as it was.
  [{ units: 1, scale: 3 }, 420, { kind: "PERCENT", value: 100 }, 420],
  [{ units: 10, scale: 0 }, 420, { kind: "AMOUNT", value: 9_999_999 }, 0],
] as const)("%o at %i with %o is %i each", (quantity, each, discount, pays) => {
  expect(saidBy({ quantity, eachSatang: each, discount })).toMatchObject({
    ...{ server: pays, screen: pays, customer: pays },
    ...{ same: [], other: ["PRICE_DIFFERS"], differs: [] },
  });
});

it("is the same everywhere, for 20,000 lines", () => {
  const { below, one } = chance(7);
  const wrong: unknown[] = [];
  for (let i = 0; i < 20_000; i += 1) {
    const scale = below(4);
    const most = one([10, 100, 10_000, 1_000_000])!;
    const quantity = { units: 1 + below(most * 10 ** scale), scale };
    const eachSatang = below(one([10, 1_000, 100_000])!);
    const goods = Math.round((quantity.units * eachSatang) / 10 ** scale);
    const discount = one<LineDiscount | undefined>([
      undefined,
      { kind: "PERCENT", value: below(10_001) },
      { kind: "AMOUNT", value: below(goods + 2) },
      { kind: "AMOUNT", value: below(50) },
      { kind: "EACH", value: below(eachSatang + 2) },
    ]);
    const said = saidBy({ quantity, eachSatang, discount });
    const { server, netSatang } = said;
    // Worked out again: no whole price is closer to the line on the paper.
    const off = BigInt(server) * BigInt(quantity.units);
    const net = BigInt(netSatang) * 10n ** BigInt(scale);
    const away = off > net ? off - net : net - off;
    const isShare = discount?.kind === "PERCENT" || discount?.kind === "AMOUNT";
    const fits =
      !isShare || netSatang === goods || away * 2n <= BigInt(quantity.units);
    if (
      said.screen !== server ||
      said.customer !== server ||
      said.same.length > 0 ||
      said.other.length !== 1 ||
      said.differs.length > 0 ||
      !fits
    )
      wrong.push({ quantity, eachSatang, discount, said });
  }
  expect(wrong.slice(0, 3)).toEqual([]);
});
