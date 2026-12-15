import { getFunctionName } from "convex/server";
import { describe, expect, it } from "vitest";
import {
  customerLineGroupPath,
  customerLineRefs,
  formatBoundedCount,
  normalizeLineErrorCode,
  readLineWriteOutcome,
  resolveLineWebhookUrl,
} from "./lineApi";

describe("customerLine API helpers", () => {
  it("keeps every public Convex endpoint name stable", () => {
    const names = Object.fromEntries(
      Object.entries(customerLineRefs).map(([key, ref]) => [
        key,
        getFunctionName(ref),
      ]),
    );
    expect(names).toEqual({
      viewer: "customerLine/groups:viewer",
      listGroups: "customerLine/groups:listGroups",
      countPendingGroups: "customerLine/groups:countPendingGroups",
      countCustomerOpenQuestions:
        "customerLine/groups:countCustomerOpenQuestions",
      listPendingGroups: "customerLine/groups:listPendingGroups",
      getGroup: "customerLine/groups:getGroup",
      listQuestions: "customerLine/groups:listQuestions",
      listContacts: "customerLine/groups:listContacts",
      getPrimaryConnectionSummary:
        "customerLine/groups:getPrimaryConnectionSummary",
      getPrimaryConnection: "customerLine/groups:getPrimaryConnection",
      approveGroup: "customerLine/groups:approveGroup",
      setGroupState: "customerLine/groups:setGroupState",
      setContact: "customerLine/groups:setContact",
      queueReply: "customerLine/groups:queueReply",
      disconnectConnection: "customerLine/groups:disconnectConnection",
      connectPrimary: "customerLine/transport:connectPrimary",
      testConnection: "customerLine/transport:testConnection",
    });
  });

  it("derives webhook URL from explicit site URL first, then .convex.cloud fallback", () => {
    expect(
      resolveLineWebhookUrl("/webhooks/customer-line/uuid-1", {
        siteUrl: "https://custom.yongkit.example/",
        convexUrl: "https://ignored.convex.cloud",
      }),
    ).toBe("https://custom.yongkit.example/webhooks/customer-line/uuid-1");

    expect(
      resolveLineWebhookUrl("webhooks/customer-line/uuid-2", {
        siteUrl: "",
        convexUrl: "https://happy-otter-123.convex.cloud",
      }),
    ).toBe("https://happy-otter-123.convex.site/webhooks/customer-line/uuid-2");

    expect(
      resolveLineWebhookUrl("/webhooks/customer-line/uuid-3", {
        siteUrl: "",
        convexUrl: "",
      }),
    ).toBe("/webhooks/customer-line/uuid-3");
  });

  it("interprets TenantFunctionOutcome envelopes and safe domain errors", () => {
    expect(readLineWriteOutcome({ ok: true, value: null })).toEqual({
      ok: true,
    });
    expect(
      readLineWriteOutcome({
        ok: true,
        value: { _id: "conn-1", name: "Yongkit OA" },
      }),
    ).toEqual({ ok: true });
    expect(
      readLineWriteOutcome({
        ok: false,
        denial: { code: "FORBIDDEN", requestId: "req-1" },
      }),
    ).toEqual({ ok: false, code: "DENIED" });
    expect(
      readLineWriteOutcome({
        ok: true,
        value: { ok: false, code: "VERSION_CONFLICT" },
      }),
    ).toEqual({ ok: false, code: "VERSION_CONFLICT" });
    expect(
      readLineWriteOutcome({
        ok: true,
        value: { code: "LINE_CREDENTIALS_INVALID" },
      }),
    ).toEqual({ ok: false, code: "LINE_CREDENTIALS_INVALID" });
    expect(
      readLineWriteOutcome({
        ok: true,
        value: { code: "UNLISTED_CORE_FAILURE" },
      }),
    ).toEqual({ ok: false, code: "UNKNOWN" });
    expect(
      readLineWriteOutcome({
        ok: true,
        value: { ok: false, code: "SOMETHING_UNLISTED" },
      }),
    ).toEqual({ ok: false, code: "UNKNOWN" });
  });

  it("marks a count that stopped at its bound and keeps the conflict code", () => {
    expect(formatBoundedCount({ count: 3, more: false })).toBe("3");
    expect(formatBoundedCount({ count: 9, more: true })).toBe("9+");
    expect(normalizeLineErrorCode("BOT_CONFLICT")).toBe("BOT_CONFLICT");
  });

  it("encodes group IDs safely in route paths", () => {
    expect(customerLineGroupPath("grp_123")).toBe(
      "/master-data/customers/line/grp_123",
    );
    expect(customerLineGroupPath("grp/with spaces")).toBe(
      "/master-data/customers/line/grp%2Fwith%20spaces",
    );
  });
});
