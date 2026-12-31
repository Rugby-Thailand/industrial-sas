import { describe, expect, it } from "vitest";

import { WEBHOOK_PATH_PREFIX } from "../../convex/customerLine/policy";
import { lineWebhook } from "../../convex/customerLine/transportWebhook";
import { staffLineWebhook } from "../../convex/staffLine/webhook";
import http from "../../convex/http";
import { clerkWebhook } from "../../convex/lib/clerkWebhook";

describe("public Convex HTTP surface", () => {
  it("exposes only the reviewed webhooks and the file of a quotation", () => {
    expect([...http.exactRoutes.keys()]).toEqual([
      "/webhooks/clerk",
      "/quotation/file",
    ]);
    expect([...http.prefixRoutes.entries()]).toEqual([
      [
        "POST",
        new Map([
          [WEBHOOK_PATH_PREFIX, lineWebhook],
          ["/webhooks/staff-line/", staffLineWebhook],
        ]),
      ],
    ]);

    const methods = http.exactRoutes.get("/webhooks/clerk");
    expect(methods === undefined ? [] : [...methods.keys()]).toEqual(["POST"]);
    expect(methods?.get("POST")).toBe(clerkWebhook);
  });
});
