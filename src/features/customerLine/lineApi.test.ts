import { describe, expect, it } from "vitest";
import { resolveLineWebhookUrl } from "./lineApi";

describe("customerLine API helpers", () => {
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
});
