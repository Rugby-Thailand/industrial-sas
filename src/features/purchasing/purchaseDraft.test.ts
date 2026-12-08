import { describe, expect, it } from "vitest";

import en from "../../../messages/en/purchasing.json";
import th from "../../../messages/th/purchasing.json";
import { readCommand } from "./purchaseDraft";

const refusal = (code: string) =>
  readCommand({ ok: true, value: { ok: false, code } });

describe("readCommand", () => {
  it("keeps every refusal that has Purchasing copy, so the dialog explains it", () => {
    const codes = Object.keys(en.Purchasing.errors).filter(
      (code) => code !== "DENIED" && code !== "UNKNOWN",
    );
    expect(Object.keys(th.Purchasing.errors).sort()).toEqual(
      Object.keys(en.Purchasing.errors).sort(),
    );
    for (const code of codes)
      expect(refusal(code)).toEqual({ ok: false, code });
  });

  it("reads an uncopied code as UNKNOWN and a missing envelope as DENIED", () => {
    expect(refusal("NOT_A_CODE")).toEqual({ ok: false, code: "UNKNOWN" });
    expect(readCommand({ ok: false })).toEqual({ ok: false, code: "DENIED" });
  });
});
