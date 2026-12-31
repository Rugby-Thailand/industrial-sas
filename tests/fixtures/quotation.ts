import type { FunctionReturnType } from "convex/server";

import type { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

type Answer = FunctionReturnType<typeof api.sales.reads.get>;
type Quotation = NonNullable<Extract<Answer, { ok: true }>["value"]>;

export const QUOTATION_ID = "quotation-1" as Id<"salesQuotations">;
export const LINE_ID = "line-1" as Id<"salesQuotationLines">;

/** 12,000 boxes at 4.20 that cost 3.444, as the Price setter sees them. */
export const pricedOffer = {
  lines: [{ lineId: LINE_ID, chosen: 1, eachSatang: [460, 420] }],
  terms: { paymentDays: 30, depositBps: 3000, validUntil: "2027-01-31" },
  money: {
    goodsSatang: 5_040_000,
    subtotalSatang: 5_040_000,
    offSatang: 0,
    netSatang: 5_040_000,
    vatSatang: 352_800,
    totalSatang: 5_392_800,
    depositSatang: 1_617_840,
  },
  sentWays: [],
  paper: {
    company: {
      name: "บริษัท ตัวอย่าง จำกัด",
      taxId: "0105500000001",
      address: "1 ถนนตัวอย่าง",
    },
    customer: { name: "Rayong Wiring", taxId: "0105500000002" },
    files: [],
  },
} satisfies NonNullable<Quotation["offer"]>;

/** A quotation whose cost is ready, for everybody who may see all of it. */
export function quotation(
  /** `undefined` is a part this person does not get. */
  over: { readonly [Key in keyof Quotation]?: Quotation[Key] | undefined } = {},
): Quotation {
  const whole: Quotation = {
    quotationId: QUOTATION_ID,
    number: "QT-0001",
    status: "PRICING",
    waitsFor: "PRICE",
    waitsSince: 0,
    revision: 3,
    customer: { customerId: "customer-1" as Id<"customers">, name: "Rayong" },
    request: { what: "Mailer box", quantities: "8,000, 12,000" },
    people: { contact: "Nok" },
    actions: ["savePrice"],
    versions: [{ versionNo: 1 }],
    versionNo: 1,
    lines: [
      {
        lineId: LINE_ID,
        kind: "PRODUCT",
        text: "Mailer box",
        unit: "ใบ",
        addedBy: "COST",
        quantities: [
          { units: 8000, scale: 0 },
          { units: 12_000, scale: 0 },
        ],
      },
    ],
    files: [],
    costs: [{ lineId: LINE_ID, eachE4: [37_720, 34_440], extras: [] }],
    offer: pricedOffer,
  };
  return Object.fromEntries(
    Object.entries({ ...whole, ...over }).filter(
      ([, value]) => value !== undefined,
    ),
  ) as Quotation;
}
