/** Every code and key of the counts has a sentence in both languages. */
import { readdirSync, readFileSync } from "node:fs";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import en from "../../messages/en/stockCounts.json";
import th from "../../messages/th/stockCounts.json";

const place = "A01";
const number = "C-000001";
const corrected = { number, place, places: 2, missing: 1, found: 0 };

const EVENTS = {
  asListed: { number, place: "", places: 1 },
  placeAsListed: { number, place, places: 1 },
  placeCorrected: corrected,
  approved: corrected,
  approvedOwn: corrected,
  settings: { changed: 1 },
  steps: { changed: 3 },
  customer: { customer: "Siam", scan: "on", arrive: "off", sheet: "same" },
  bayAdded: { name: "A" },
  bayRemoved: { name: "A" },
  bayRenamed: { name: "A", to: "B" },
  sticker: { what: "copies2" },
  imported: { pallets: 20 },
  importedMore: { pallets: 1 },
};
const ERRORS = {
  NOTHING_TO_COUNT: {},
  COUNT_NOT_FOUND: {},
  COUNT_NOT_OPEN: { number },
  COUNT_CLOSED: { number },
  COUNT_TOO_LARGE: { most: 600 },
  NUMBER_STAYS_HIDDEN: {},
  IN_ANOTHER_COUNT: { place, number },
  PLACE_NOT_IN_COUNT: { number },
  NUMBER_INVALID: { most: 999 },
  NUMBER_FIRST: { place },
  MARK_THE_PALLETS: { place },
  COUNTED_ALREADY: { place },
  PLACE_CHANGED_MEANWHILE: { place },
  FOUND_IN_OTHER_BUILDING: { pallet: "P-000001", building: "PD" },
  FOUND_UNDER_ANOTHER: { pallet: "P-000001", top: "P-000002", place },
  REASON_UNKNOWN: {},
  REASONS_NEEDED: { left: 1 },
  PLACES_LEFT: { left: 2 },
  NOT_COUNTED_YET: { number },
  CORRECTED_ALREADY: { place },
  OWN_COUNT: {},
  SETTINGS_CHANGED_MEANWHILE: {},
  SETTING_OUT_OF_RANGE: { least: 1, most: 365 },
  SHEETS_IN_STOCK: { sheets: 1 },
  MORE_SHEETS_IN_STOCK: { sheets: 1_000 },
  TIME_INVALID: {},
  NOTHING_TO_IMPORT: {},
  ROW_NO_PRODUCT: {},
  ROW_NUMBER: { text: "1,2000" },
  ROW_PIECES: { most: 99_999 },
  ROW_PALLETS: { most: 60 },
  ROW_DATE: { text: "soon" },
  ROW_PRODUCT_TWICE: { product: "Film" },
  ROW_PRODUCT_UNKNOWN: { product: "Film" },
  ROW_PLACE_UNKNOWN: { place, building: "A" },
  ROW_WITHOUT_SIZE: { product: "Film" },
  ROW_NO_ROOM: { place },
  ROW_ONLY_FIT: { place, free: 1 },
  ROW_DOES_NOT_FIT: { place, product: "Film" },
};
const SUMMARY = {
  toLoad: { count: 2, late: 1 },
  short: { count: 1 },
  deliveries: { count: 1, from: "Mill" },
  transfers: { count: 1 },
  waiting: { count: 1 },
  expired: { count: 1, lots: "L1" },
  expiring: { count: 2, days: 30 },
  low: { count: 1, products: "Film" },
  toApprove: { count: 1 },
};
/** Codes the pallet commands use as well: their sentences are with those. */
const WITH_PALLETS = new Set([
  "BUILDING_NOT_FOUND",
  "JOB_CUSTOMER_NEEDED",
  "LOT_DATE_NEEDED",
  "LOT_OTHER_DATE",
  "LOT_OTHER_PRODUCT",
  "LOT_TOO_LONG",
  "LOT_WITHOUT_DATE",
  "NOTHING_CHANGED",
  "PALLET_GONE",
  "PALLET_MOVING",
  "PALLET_NOT_FOUND",
  "PALLET_NOT_MEASURED",
  "PALLET_ON_THE_WAY",
  "PLACE_BEING_COUNTED",
  "PLACE_CLOSED",
  "PLACE_CONDITION",
  "PLACE_ELSEWHERE",
  "PLACE_FOR_BOOKED",
  "PLACE_FULL",
  "PLACE_NOT_FOUND",
  "PLACE_NOT_IN_USE",
  "TOO_MANY_PALLETS",
  "TOO_MANY_PLACES",
]);

describe("the sentences of counts, settings and imports", () => {
  it.each([
    ["en", en],
    ["th", th],
  ])("can be filled in (%s)", (locale, messages) => {
    const text = createTranslator({
      locale,
      messages,
      namespace: "StockCounts",
      onError: (error) => {
        throw error;
      },
    }) as unknown as (key: string, values: object) => string;
    for (const [part, keys] of Object.entries({
      events: EVENTS,
      errors: ERRORS,
      summary: SUMMARY,
    }))
      for (const [key, values] of Object.entries(keys))
        expect(text(`${part}.${key}`, values)).not.toMatch(/[{}]|StockCounts/);
    const { events, errors, summary } = messages.StockCounts;
    expect(Object.keys(events).sort()).toEqual(
      ["changed", ...Object.keys(EVENTS)].sort(),
    );
    expect(Object.keys(errors).sort()).toEqual(
      ["UNKNOWN", ...Object.keys(ERRORS)].sort(),
    );
    expect(Object.keys(summary).sort()).toEqual(Object.keys(SUMMARY).sort());
  });

  it("covers every code the commands answer with", () => {
    const sources = [
      "convex/model/stock/importRows.ts",
      ...readdirSync("convex/stock")
        .filter((name) => /^(counts|settings|importing|summary)/.test(name))
        .map((name) => `convex/stock/${name}`),
    ];
    const used = new Set(
      sources.flatMap((file) =>
        [
          ...readFileSync(file, "utf8").matchAll(
            /(?:refused\(|code:)\s*(?:[\w.]+ === "\w+"\s*\?\s*)?"([A-Z_]+)"(?:\s*:\s*"([A-Z_]+)")?/g,
          ),
        ].flatMap(([, code, other]) => [code!, ...(other ? [other] : [])]),
      ),
    );
    expect(used.size).toBeGreaterThan(50);
    expect(
      [...used]
        .filter((code) => !WITH_PALLETS.has(code) && !(code in ERRORS))
        .sort(),
    ).toEqual([]);
    expect(
      [...Object.keys(ERRORS), ...WITH_PALLETS]
        .filter((code) => !used.has(code))
        .sort(),
    ).toEqual([]);
  });
});
