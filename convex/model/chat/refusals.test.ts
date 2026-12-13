import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";

import { REFUSAL_WORDS, refusalWords } from "./refusals";

// Read the web catalogues as files: Convex's tsconfig has no JSON modules.
const errors = (language: string, file: string, namespace: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../../messages/${language}/${file}.json`, import.meta.url),
      "utf8",
    ),
  )[namespace].errors as Record<string, string>;
const WEB = {
  purchasing: {
    en: errors("en", "purchasing", "Purchasing"),
    th: errors("th", "purchasing", "Purchasing"),
  },
  hr: { en: errors("en", "hr", "Hr"), th: errors("th", "hr", "Hr") },
} as const;

describe("chat refusal words", () => {
  it("match the web's wording for every code", () => {
    for (const domain of ["purchasing", "hr"] as const)
      for (const [code, words] of Object.entries(REFUSAL_WORDS[domain]))
        for (const language of ["en", "th"] as const)
          expect(
            WEB[domain][language][code],
            `${domain}.${code}.${language}`,
          ).toBe(words[language]);
  });

  it("names an unknown code instead of guessing", () => {
    expect(refusalWords("hr", "SOMETHING_NEW", "en")).toContain(
      "SOMETHING_NEW",
    );
    expect(refusalWords("purchasing", "SELF_APPROVAL", "th")).toBe(
      REFUSAL_WORDS.purchasing.SELF_APPROVAL.th,
    );
  });
});
