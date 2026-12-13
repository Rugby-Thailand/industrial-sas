import { describe, expect, it } from "vitest";

import * as web from "../../../src/lib/aiUsage/estimateSources";
import { FX_SOURCE_URL, parseFxQuote, revalidateFxQuote } from "./fxQuote";

const NOW = Date.parse("2026-12-13T07:00:00Z");
const BODY = { date: "2026-12-12", base: "USD", quote: "THB", rate: 33.58 };

describe("USD/THB quote", () => {
  it("accepts exactly USD→THB with a plausible rate and date", () => {
    expect(parseFxQuote(BODY, NOW)).toEqual({
      rate: 33.58,
      date: "2026-12-12",
      fetchedAt: NOW,
    });
    expect(revalidateFxQuote(parseFxQuote(BODY, NOW))).toEqual(
      parseFxQuote(BODY, NOW),
    );
  });

  it.each([
    ["another base", { ...BODY, base: "EUR" }],
    ["another quote", { ...BODY, quote: "USD" }],
    ["a missing currency", { date: BODY.date, rate: BODY.rate }],
  ])("refuses %s", (_case, payload) => {
    expect(parseFxQuote(payload, NOW)).toBeNull();
  });

  it.each([0, -33, 1000, Number.NaN, Number.POSITIVE_INFINITY, "33.58"])(
    "refuses the rate %s",
    (rate) => {
      expect(parseFxQuote({ ...BODY, rate }, NOW)).toBeNull();
    },
  );

  it.each([
    ["no body", null],
    ["text", "33.58"],
    ["a list", [BODY]],
    ["a date in another format", { ...BODY, date: "12/12/2026" }],
    ["an impossible date", { ...BODY, date: "2026-02-30" }],
    ["a date after tomorrow", { ...BODY, date: "2026-12-15" }],
    ["a date before 1999", { ...BODY, date: "1998-12-31" }],
  ])("refuses %s", (_case, payload) => {
    expect(parseFxQuote(payload, NOW)).toBeNull();
  });

  it("refuses an invalid fetch time", () => {
    expect(parseFxQuote(BODY, 0)).toBeNull();
    expect(parseFxQuote(BODY, 1.5)).toBeNull();
    expect(revalidateFxQuote({ rate: 33.58, date: "2026-12-12" })).toBeNull();
  });

  it("is the parser and source the web's AI usage estimate uses", () => {
    expect(web.parseFxQuote).toBe(parseFxQuote);
    expect(web.revalidateFxQuote).toBe(revalidateFxQuote);
    expect(web.FX_SOURCE_URL).toBe(FX_SOURCE_URL);
  });
});
