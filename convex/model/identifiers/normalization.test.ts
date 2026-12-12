import { describe, expect, it } from "vitest";

import { expectError, expectOk } from "../../../tests/fixtures/domain-results";
import { MAX_CODE_LENGTH, normalizeCode } from "./normalization";

/** The uppercase code policy master data uses for SKUs and codes. */
const normalizeSku = (raw: string) =>
  normalizeCode(raw, { maxLength: MAX_CODE_LENGTH, caseFolding: "UPPERCASE" });

describe("normalizeCode with the uppercase code policy", () => {
  it("never destroys a leading zero", () => {
    expect(normalizeSku("0001")).toEqual({ ok: true, value: "0001" });
    expect(normalizeSku("0")).toEqual({ ok: true, value: "0" });
    expect(normalizeSku("000")).toEqual({ ok: true, value: "000" });

    const codes = ["1", "01", "001", "0001"].map((raw) =>
      expectOk(normalizeSku(raw)),
    );
    expect(new Set(codes).size).toBe(4);
  });

  it("folds ASCII case and trims the ends", () => {
    expect(normalizeSku("  bolt-m8  ")).toEqual({ ok: true, value: "BOLT-M8" });
    expect(expectOk(normalizeSku("Bolt-M8"))).toBe(
      expectOk(normalizeSku("BOLT-M8")),
    );
  });

  it("leaves Thai text alone and does not change its length", () => {
    const thai = "สลักเกลียว";
    const normalized = expectOk(normalizeSku(thai));
    expect(normalized).toBe(thai.normalize("NFC"));
    expect(normalized.length).toBe(thai.normalize("NFC").length);
  });

  it("applies NFC so two encodings of one string agree", () => {
    const composed = "CAF\u00c9";
    const decomposed = "CAFE\u0301";
    expect(expectOk(normalizeSku(decomposed))).toBe(composed);
    expect(expectOk(normalizeSku(composed))).toBe(
      expectOk(normalizeSku(decomposed)),
    );
  });

  it("rejects internal whitespace and category-C code points", () => {
    expect(expectError(normalizeSku("BOLT M8")).code).toBe(
      "WHITESPACE_NOT_ALLOWED",
    );

    expect(expectError(normalizeSku("BOLT\tM8")).code).toBe(
      "CONTROL_CHARACTER",
    );

    expect(expectError(normalizeSku("BOLT\u200bM8")).code).toBe(
      "CONTROL_CHARACTER",
    );
    expect(expectError(normalizeSku("BOLT\ufeffM8")).code).toBe(
      "CONTROL_CHARACTER",
    );
    expect(expectError(normalizeSku("BOLT\u00adM8")).code).toBe(
      "CONTROL_CHARACTER",
    );
  });

  it("rejects empty and over-long codes", () => {
    expect(expectError(normalizeSku("   ")).code).toBe("EMPTY");
    expect(normalizeSku("A".repeat(MAX_CODE_LENGTH)).ok).toBe(true);
    expect(expectError(normalizeSku("A".repeat(MAX_CODE_LENGTH + 1)))).toEqual({
      code: "TOO_LONG",
      raw: "A".repeat(MAX_CODE_LENGTH + 1),
      limit: MAX_CODE_LENGTH,
      actualLength: MAX_CODE_LENGTH + 1,
    });
  });

  it("is idempotent", () => {
    for (const raw of ["0001", " bolt-m8 ", "CAFE\u0301", "สลัก"]) {
      const once = expectOk(normalizeSku(raw));
      expect(expectOk(normalizeSku(once))).toBe(once);
    }
  });
});

describe("normalizeCode", () => {
  it("takes its bound and folding policy from the caller", () => {
    expect(
      normalizeCode("abc", { maxLength: 3, caseFolding: "PRESERVE" }),
    ).toEqual({ ok: true, value: "abc" });
    expect(
      normalizeCode("abc", { maxLength: 2, caseFolding: "UPPERCASE" }).ok,
    ).toBe(false);
  });
});
