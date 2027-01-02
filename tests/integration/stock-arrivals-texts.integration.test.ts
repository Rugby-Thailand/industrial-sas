/** What the history and the refusals say of what arrived, in both languages. */
import { createTranslator } from "next-intl";
import { expect, it } from "vitest";

import enCounts from "../../messages/en/stockCounts.json";
import en from "../../messages/en/stockFlows.json";
import thCounts from "../../messages/th/stockCounts.json";
import th from "../../messages/th/stockFlows.json";

const speaker = (locale: "en" | "th", namespace: string) =>
  createTranslator({
    locale,
    messages: locale === "en" ? { ...en, ...enCounts } : { ...th, ...thCounts },
    namespace,
    onError: (error: Error) => {
      throw error;
    },
  } as never) as unknown as (key: string, values: object) => string;

const all = {
  ...{ number: "S-000001", to: "PROTERIAL", customers: 1 },
  ...{ pallets: 3, pieces: 1_200, unit: "pcs" },
};
const nobody = { to: "", customers: 0 };
const short = { missing: 10, back: 400 };

it.each([
  [
    "en",
    [
      "All arrived at PROTERIAL: 3 pallets, 1,200 pcs, S-000001",
      "All arrived: 3 pallets, 1,200 pcs, S-000001",
      "Arrived at PROTERIAL: 3 pallets, 1,200 pcs, 10 missing, 400 came back, S-000001",
      "Arrived: 3 pallets, 1,200 pcs, 10 missing, S-000001",
    ],
  ],
  [
    "th",
    [
      "PROTERIAL ได้รับครบ 3 พาเลท 1,200 pcs (S-000001)",
      "ของถึงครบ 3 พาเลท 1,200 pcs (S-000001)",
      "PROTERIAL ได้รับ 3 พาเลท 1,200 pcs ขาด 10 ส่งกลับ 400 (S-000001)",
      "ของถึง 3 พาเลท 1,200 pcs ขาด 10 (S-000001)",
    ],
  ],
] as const)("says what arrived (%s)", (locale, texts) => {
  const say = speaker(locale, "StockFlows");
  expect([
    say("events.atCustomer", all),
    say("events.atCustomer", { ...all, ...nobody }),
    say("events.atCustomerShort", { ...all, ...short }),
    say("events.atCustomerShort", { ...all, ...nobody, missing: 10, back: 0 }),
  ]).toEqual(texts);
  for (const [key, values] of Object.entries({
    ARRIVED_ALREADY: { name: "Nok", time: "08:35" },
    ARRIVAL_NOT_ASKED: {},
    MORE_CAME_BACK: { pallet: "P-000001", pieces: 100 },
    ARRIVAL_SAID: {},
    DELIVERY_SAID: {},
    EXPECTED_TIME: {},
    CARRIER_GONE: {},
    CARRIERS_COUNT: { most: 20 },
    CARRIER_NAME: {},
    CARRIER_PAGE: {},
    CARRIER_HOURS: { most: 336 },
    ARRIVAL_CHANGED_SINCE: {},
  }))
    expect(say(`errors.${key}`, values)).not.toMatch(/[{}]|StockFlows/);
});

it.each([
  ["en", "Siam, scan every pallet, no old sheet"],
  ["th", "Siam สแกนทุกพาเลท ไม่พิมพ์ใบเก่า"],
] as const)("says what one customer needs (%s)", (locale, text) => {
  const say = speaker(locale, "StockCounts");
  const values = { customer: "Siam", scan: "on", arrive: "same", sheet: "off" };
  expect(say("events.customer", values)).toBe(text);
});
