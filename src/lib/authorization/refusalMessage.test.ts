import { describe, expect, it } from "vitest";

import { messagesFor } from "@/i18n/messages";

import {
  AUTHORIZATION_REFUSAL_REASONS,
  createRefusalTranslator,
  formatAuthorizationRefusal,
  readAuthorizationRefusal,
  readDenialReason,
  type AuthorizationRefusalReason,
} from "./refusalMessage";

const REQUEST_ID = "R-7F3A";
const GENERIC_DENIED = "This request was denied";

describe("formatAuthorizationRefusal", () => {
  it("formats NO_PERMISSION with action, feature and request ID in English", () => {
    const en = messagesFor("en");
    const t = createRefusalTranslator(en.AuthorizationRefusal);

    const message = formatAuthorizationRefusal({
      reason: "NO_PERMISSION",
      requestId: REQUEST_ID,
      actionLabel: en.Access.actions.delete,
      featureLabel: en.Access.features.scannedRecords,
      t,
    });

    expect(message).toBe("You don't have Delete on Scanned records · R-7F3A");
  });

  it("formats NO_PERMISSION with action, feature and request ID in Thai", () => {
    const th = messagesFor("th");
    const t = createRefusalTranslator(th.AuthorizationRefusal);

    const message = formatAuthorizationRefusal({
      reason: "NO_PERMISSION",
      requestId: REQUEST_ID,
      actionLabel: th.Access.actions.delete,
      featureLabel: th.Access.features.scannedRecords,
      t,
    });

    expect(message).toBe("คุณไม่มีสิทธิ์ลบในรายการที่สแกนแล้ว · R-7F3A");
  });

  it.each(["en", "th"] as const)(
    "formats all 6 denial reasons with distinct copy and request ID in %s",
    (locale) => {
      const catalogue = messagesFor(locale);
      const t = createRefusalTranslator(catalogue.AuthorizationRefusal);
      const actionLabel = catalogue.Access.actions.delete;
      const featureLabel = catalogue.Access.features.scannedRecords;

      const outputs = AUTHORIZATION_REFUSAL_REASONS.map(
        (reason: AuthorizationRefusalReason) =>
          formatAuthorizationRefusal({
            reason,
            requestId: REQUEST_ID,
            actionLabel,
            featureLabel,
            t,
          }),
      );

      for (const output of outputs) {
        expect(output.endsWith(` · ${REQUEST_ID}`)).toBe(true);
        expect(output).not.toContain(GENERIC_DENIED);
        expect(output).not.toContain(catalogue.AuthorizationRefusal.UNKNOWN);
        expect(output).not.toMatch(/\{[a-zA-Z]+\}/);
      }

      // Every reason produces a distinct refusal message.
      expect(new Set(outputs).size).toBe(AUTHORIZATION_REFUSAL_REASONS.length);
    },
  );

  it.each(["en", "th"] as const)(
    "handles all 6 reasons when optional actionLabel and featureLabel are omitted in %s",
    (locale) => {
      const catalogue = messagesFor(locale);
      const t = createRefusalTranslator(catalogue.AuthorizationRefusal);

      const outputs = AUTHORIZATION_REFUSAL_REASONS.map((reason) =>
        formatAuthorizationRefusal({
          reason,
          requestId: "R-9B2C",
          t,
        }),
      );

      for (const output of outputs) {
        expect(output.endsWith(" · R-9B2C")).toBe(true);
        expect(output).not.toContain(GENERIC_DENIED);
        expect(output).not.toContain(catalogue.AuthorizationRefusal.UNKNOWN);
        expect(output).not.toMatch(/\{[a-zA-Z]+\}/);
      }

      expect(new Set(outputs).size).toBe(AUTHORIZATION_REFUSAL_REASONS.length);
    },
  );

  it("includes feature context on OUT_OF_WAREHOUSE_SCOPE, ENTITLEMENT_DISABLED and FEATURE_SWITCH_OFF", () => {
    const en = messagesFor("en");
    const t = createRefusalTranslator(en.AuthorizationRefusal);

    expect(
      formatAuthorizationRefusal({
        reason: "OUT_OF_WAREHOUSE_SCOPE",
        requestId: REQUEST_ID,
        featureLabel: en.Access.features.buildings,
        t,
      }),
    ).toBe("Buildings is outside your assigned warehouses · R-7F3A");

    expect(
      formatAuthorizationRefusal({
        reason: "OUT_OF_WAREHOUSE_SCOPE",
        requestId: REQUEST_ID,
        actionLabel: en.Access.actions.delete,
        featureLabel: en.Access.features.scannedRecords,
        t,
      }),
    ).toBe(
      "You can't use Delete on Scanned records outside your assigned warehouses · R-7F3A",
    );

    expect(
      formatAuthorizationRefusal({
        reason: "ENTITLEMENT_DISABLED",
        requestId: REQUEST_ID,
        featureLabel: en.Access.features.purchaseRequestsOwn,
        t,
      }),
    ).toBe(
      "Purchase requests (own) is not enabled for your organization · R-7F3A",
    );

    expect(
      formatAuthorizationRefusal({
        reason: "FEATURE_SWITCH_OFF",
        requestId: REQUEST_ID,
        featureLabel: en.Access.features.customers,
        t,
      }),
    ).toBe("Customers is currently turned off for your organization · R-7F3A");
  });

  it("formats HR_PERIOD_CLOSING and SELF_APPROVAL in both locales", () => {
    const en = messagesFor("en");
    const th = messagesFor("th");

    expect(
      formatAuthorizationRefusal({
        reason: "HR_PERIOD_CLOSING",
        requestId: REQUEST_ID,
        t: createRefusalTranslator(en.AuthorizationRefusal),
      }),
    ).toBe("This HR period is closing and cannot be changed · R-7F3A");

    expect(
      formatAuthorizationRefusal({
        reason: "HR_PERIOD_CLOSING",
        requestId: REQUEST_ID,
        t: createRefusalTranslator(th.AuthorizationRefusal),
      }),
    ).toBe("งวดเวลา HR นี้กำลังปิดงวด จึงไม่สามารถแก้ไขได้ · R-7F3A");

    expect(
      formatAuthorizationRefusal({
        reason: "SELF_APPROVAL",
        requestId: REQUEST_ID,
        t: createRefusalTranslator(en.AuthorizationRefusal),
      }),
    ).toBe("You can't approve a request you created or edited · R-7F3A");

    expect(
      formatAuthorizationRefusal({
        reason: "SELF_APPROVAL",
        requestId: REQUEST_ID,
        t: createRefusalTranslator(th.AuthorizationRefusal),
      }),
    ).toBe("คุณไม่สามารถอนุมัติคำขอที่คุณสร้างหรือแก้ไขเองได้ · R-7F3A");
  });

  it("falls back safely for an unrecognized reason without exposing raw codes", () => {
    const en = messagesFor("en");
    const t = createRefusalTranslator(en.AuthorizationRefusal);

    const output = formatAuthorizationRefusal({
      reason: "UNEXPECTED_INTERNAL_REASON",
      requestId: "R-0001",
      t,
    });

    expect(output).toBe("The request could not be completed · R-0001");
    expect(output).not.toContain("UNEXPECTED_INTERNAL_REASON");
    expect(output).not.toContain(GENERIC_DENIED);
  });
});

describe("an undisclosed server denial", () => {
  it.each([
    ["en", "Delete on Scanned records was refused · R-7F3A"],
    ["th", "ระบบปฏิเสธการลบในรายการที่สแกนแล้ว · R-7F3A"],
  ] as const)("names the action and feature in %s", (locale, expected) => {
    const catalogue = messagesFor(locale);
    expect(
      formatAuthorizationRefusal({
        reason: "AUTHORIZATION_DENIED",
        requestId: REQUEST_ID,
        actionLabel: catalogue.Access.actions.delete,
        featureLabel: catalogue.Access.features.scannedRecords,
        t: createRefusalTranslator(catalogue.AuthorizationRefusal),
      }),
    ).toBe(expected);
  });
});

describe("readAuthorizationRefusal", () => {
  const denial = { kind: "AUTHORIZATION_DENIED", code: "AUTHORIZATION_DENIED" };

  it("reads a denial's named reason, else its code, with the request ID", () => {
    expect(
      readAuthorizationRefusal({
        ok: false,
        requestId: "R-1",
        denial: { ...denial, reason: "FEATURE_SWITCH_OFF", requestId: "R-1" },
      }),
    ).toEqual({ reason: "FEATURE_SWITCH_OFF", requestId: "R-1" });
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
