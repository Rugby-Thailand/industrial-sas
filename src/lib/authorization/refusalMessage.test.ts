import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import { messagesFor } from "@/i18n/messages";

import {
  AUTHORIZATION_REFUSAL_REASONS,
  formatAuthorizationRefusal,
  readAuthorizationRefusal,
  readDenialReason,
  type FormatAuthorizationRefusalInput,
} from "./refusalMessage";

const REQUEST_ID = "R-7F3A";
const GENERIC_DENIED = "This request was denied";
const UNKNOWN = {
  en: "The request could not be completed",
  th: "ไม่สามารถดำเนินการตามคำขอนี้ได้",
} as const;

type Locale = "en" | "th";
const labels = (locale: Locale) => {
  const { Access } = messagesFor(locale);
  return {
    actionLabel: Access.actions.delete,
    featureLabel: Access.features.scanRecords,
  };
};
const format = (
  locale: Locale,
  input: Partial<FormatAuthorizationRefusalInput> & { reason: string },
) =>
  formatAuthorizationRefusal(
    { requestId: REQUEST_ID, ...input },
    createTranslator({
      locale,
      messages: messagesFor(locale),
      namespace: "AuthorizationRefusal",
    }),
  );

describe("formatAuthorizationRefusal", () => {
  it.each([
    ["en", "You don't have Delete on Scanned records · R-7F3A"],
    ["th", "คุณไม่มีสิทธิ์ลบในรายการที่สแกนแล้ว · R-7F3A"],
  ] as const)(
    "formats NO_PERMISSION with action, feature and request ID in %s",
    (locale, expected) => {
      expect(
        format(locale, { reason: "NO_PERMISSION", ...labels(locale) }),
      ).toBe(expected);
    },
  );

  it.each(["en", "th"] as const)(
    "formats all 7 denial reasons with distinct copy, with and without labels, in %s",
    (locale) => {
      for (const withLabels of [true, false]) {
        const outputs = AUTHORIZATION_REFUSAL_REASONS.map((reason) =>
          format(locale, {
            reason,
            ...(withLabels ? labels(locale) : {}),
          }),
        );
        for (const output of outputs) {
          expect(output.endsWith(` · ${REQUEST_ID}`)).toBe(true);
          expect(output).not.toContain(GENERIC_DENIED);
          expect(output).not.toContain(UNKNOWN[locale]);
          expect(output).not.toMatch(/\{[a-zA-Z]+\}/);
        }
        expect(new Set(outputs).size).toBe(
          AUTHORIZATION_REFUSAL_REASONS.length,
        );
      }
    },
  );

  it("includes feature context on OUT_OF_WAREHOUSE_SCOPE and ENTITLEMENT_DISABLED", () => {
    const { Access } = messagesFor("en");
    expect(
      format("en", {
        reason: "OUT_OF_WAREHOUSE_SCOPE",
        featureLabel: Access.features.buildings,
      }),
    ).toBe("Buildings is outside your assigned warehouses · R-7F3A");
    expect(
      format("en", { reason: "OUT_OF_WAREHOUSE_SCOPE", ...labels("en") }),
    ).toBe(
      "You can't use Delete on Scanned records outside your assigned warehouses · R-7F3A",
    );
    expect(
      format("en", {
        reason: "ENTITLEMENT_DISABLED",
        featureLabel: Access.features.purchaseRequestsOwn,
      }),
    ).toBe(
      "Purchase requests (own) is not enabled for your organization · R-7F3A",
    );
  });

  it.each([
    [
      "en",
      "HR_PERIOD_CLOSING",
      "This HR period is closing and cannot be changed",
    ],
    [
      "th",
      "HR_PERIOD_CLOSING",
      "งวดเวลา HR นี้กำลังปิดงวด จึงไม่สามารถแก้ไขได้",
    ],
    [
      "en",
      "SELF_APPROVAL",
      "You can't approve a request you created or edited",
    ],
    [
      "th",
      "SELF_APPROVAL",
      "คุณไม่สามารถอนุมัติคำขอที่คุณสร้างหรือแก้ไขเองได้",
    ],
    [
      "en",
      "REQUESTER_HOLDS_ROLE",
      "The administrator who asked now holds this role. Reject the request, or take the role from them first",
    ],
    [
      "th",
      "REQUESTER_HOLDS_ROLE",
      "ผู้ขอมีบทบาทนี้แล้ว ให้ปฏิเสธคำขอ หรือถอดบทบาทนี้จากผู้ขอก่อน",
    ],
  ] as const)("formats %s %s", (locale, reason, expected) => {
    expect(format(locale, { reason })).toBe(`${expected} · R-7F3A`);
  });

  it("falls back safely for an unrecognized reason without exposing raw codes", () => {
    const output = format("en", {
      reason: "UNEXPECTED_INTERNAL_REASON",
      requestId: "R-0001",
    });
    expect(output).toBe("The request could not be completed · R-0001");
    expect(output).not.toContain("UNEXPECTED_INTERNAL_REASON");
  });

  it("leaves out the separator when there is no request ID", () => {
    expect(format("en", { reason: "SELF_APPROVAL", requestId: " " })).toBe(
      "You can't approve a request you created or edited",
    );
  });
});

describe("an undisclosed server denial", () => {
  it.each([
    ["en", "Delete on Scanned records was refused · R-7F3A"],
    ["th", "ระบบปฏิเสธการลบในรายการที่สแกนแล้ว · R-7F3A"],
  ] as const)("names the action and feature in %s", (locale, expected) => {
    expect(
      format(locale, { reason: "AUTHORIZATION_DENIED", ...labels(locale) }),
    ).toBe(expected);
  });

  it("is the generic message without both labels", () => {
    expect(format("th", { reason: "AUTHORIZATION_DENIED" })).toBe(
      `${UNKNOWN.th} · R-7F3A`,
    );
  });
});

describe("readAuthorizationRefusal", () => {
  const denial = { kind: "AUTHORIZATION_DENIED", code: "AUTHORIZATION_DENIED" };

  it("reads a denial's named reason, else its code, with the request ID", () => {
    expect(
      readAuthorizationRefusal({
        ok: false,
        requestId: "R-1",
        denial: { ...denial, reason: "ENTITLEMENT_DISABLED", requestId: "R-1" },
      }),
    ).toEqual({ reason: "ENTITLEMENT_DISABLED", requestId: "R-1" });
    expect(
      readAuthorizationRefusal({ ok: false, requestId: "R-2", denial }),
    ).toEqual({ reason: "AUTHORIZATION_DENIED", requestId: "R-2" });
  });

  it.each(["NO_PERMISSION", "OUT_OF_WAREHOUSE_SCOPE", "ENTITLEMENT_DISABLED"])(
    "prefers the server's %s reason over the generic code",
    (reason) => {
      expect(
        readAuthorizationRefusal({
          ok: false,
          requestId: "R-5",
          denial: { ...denial, reason, requestId: "R-5" },
        }),
      ).toEqual({ reason, requestId: "R-5" });
    },
  );

  it("keeps the generic code for a reason the client has no copy for", () => {
    expect(
      readAuthorizationRefusal({
        ok: false,
        requestId: "R-6",
        denial: { ...denial, reason: "REVERIFICATION_REQUIRED" },
      }),
    ).toEqual({ reason: "AUTHORIZATION_DENIED", requestId: "R-6" });
    expect(readDenialReason(undefined)).toBe("UNKNOWN");
  });

  it("reads a record rule refusal and ignores other refusals and writes", () => {
    expect(
      readAuthorizationRefusal({
        ok: true,
        requestId: "R-3",
        value: { written: false, error: { code: "HR_PERIOD_CLOSING" } },
      }),
    ).toEqual({ reason: "HR_PERIOD_CLOSING", requestId: "R-3" });
    expect(
      readAuthorizationRefusal({
        ok: true,
        requestId: "R-4",
        value: { ok: false, code: "SELF_APPROVAL" },
      }),
    ).toEqual({ reason: "SELF_APPROVAL", requestId: "R-4" });
    expect(
      readAuthorizationRefusal({
        ok: true,
        value: { written: false, error: { code: "VERSION_CONFLICT" } },
      }),
    ).toBeNull();
    expect(
      readAuthorizationRefusal({ ok: true, value: { written: true } }),
    ).toBeNull();
    expect(readAuthorizationRefusal(undefined)).toBeNull();
  });
});
