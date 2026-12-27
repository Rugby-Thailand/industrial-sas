/** Whatever the stock functions refuse, a person can read why. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import enCounts from "../../messages/en/stockCounts.json";
import enFlows from "../../messages/en/stockFlows.json";
import enPallets from "../../messages/en/stockPallets.json";
import thCounts from "../../messages/th/stockCounts.json";
import thFlows from "../../messages/th/stockFlows.json";
import thPallets from "../../messages/th/stockPallets.json";

const TEXTS = {
  en: [
    enPallets.StockPallets.errors,
    enFlows.StockFlows.errors,
    enCounts.StockCounts.errors,
  ],
  th: [
    thPallets.StockPallets.errors,
    thFlows.StockFlows.errors,
    thCounts.StockCounts.errors,
  ],
};

const codes = new Set(
  ["convex/stock", "convex/model/stock"].flatMap((folder) =>
    readdirSync(folder)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .flatMap((name) =>
        [
          ...readFileSync(`${folder}/${name}`, "utf8").matchAll(
            /\b(?:refused|rollBack)\(\s*"([A-Z_]+)"/g,
          ),
        ].map(([, code]) => code!),
      ),
  ),
);

describe("refusals of the stock functions", () => {
  it("finds them", () => expect(codes.size).toBeGreaterThan(100));

  it.each(["en", "th"] as const)("have a sentence each (%s)", (locale) => {
    const known = new Set(
      TEXTS[locale].flatMap((errors) => Object.keys(errors)),
    );
    expect([...codes].filter((code) => !known.has(code)).sort()).toEqual([]);
  });

  // Somebody who counts a pallet again types all of it, so "300 more" is wrong.
  it("say how many of a job a pallet can have, not how many more", () => {
    const { JOB_NEEDS_FEWER: thai } = thFlows.StockFlows.errors;
    expect(thai).toContain("ใส่ได้ไม่เกิน {pieces, number}");
    expect(thai).not.toContain("อีก");
    const { JOB_NEEDS_FEWER: english } = enFlows.StockFlows.errors;
    expect(english).toContain("at most {pieces, number}");
    expect(english).not.toContain("more");
  });
});
