import {
  getRedirectUrl,
  unstable_doesMiddlewareMatch,
} from "next/experimental/testing/server";
import { NextRequest, NextResponse, type NextFetchEvent } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: null as string | null }));

vi.mock("./lib/clerkConfiguration", () => ({ isClerkConfigured: () => true }));
vi.mock("@clerk/nextjs/server", () => ({
  clerkMiddleware:
    (
      handler: (
        auth: () => Promise<{ userId: string | null }>,
        request: NextRequest,
        event: NextFetchEvent,
      ) => Response | Promise<Response>,
    ) =>
    (request: NextRequest, event: NextFetchEvent) =>
      handler(async () => ({ userId: session.userId }), request, event),
}));

import proxy, { config } from "./proxy";

beforeEach(() => {
  session.userId = null;
});

async function visit(path: string, headers: Record<string, string> = {}) {
  const request = new NextRequest(`https://app.test${path}`, { headers });
  const response = await proxy(request, {} as NextFetchEvent);
  if (!(response instanceof NextResponse)) throw new Error("No response");
  return response;
}

it.each([
  ["/", {}, null, "/th/sign-in"],
  ["/", {}, "user_1", "/th/dashboard"],
  ["/?from=icon", { "accept-language": "en-US,en;q=0.9" }, null, "/en/sign-in"],
  ["/", { cookie: "NEXT_LOCALE=en" }, "user_1", "/en/dashboard"],
  ["/th", { cookie: "NEXT_LOCALE=en" }, "user_1", "/th/dashboard"],
  ["/en", {}, null, "/en/sign-in"],
])(
  "sends %s straight to its final page (headers %j, user %s)",
  async (path, headers, userId, destination) => {
    session.userId = userId;
    const response = await visit(path, headers);
    expect(response.status).toBe(307);
    expect(getRedirectUrl(response)).toBe(`https://app.test${destination}`);
  },
);

it("leaves other pages to locale routing", async () => {
  session.userId = "user_1";
  const page = await visit("/th/hr/today");
  expect(page.headers.get("location")).toBeNull();
  const unprefixed = await visit("/hr/today");
  expect(getRedirectUrl(unprefixed)).toBe("https://app.test/th/hr/today");
});

it.each([
  ["/th/finished-goods", true],
  ["/th", true],
  ["/", true],
  ["/api/ai/job-ticket", true],
  ["/trpc/health", true],
  ["/__clerk/v1/client", true],
  ["/api/observability/speed-insights", false],
  ["/driver/th", false],
  ["/driver/en", false],
  ["/quotation", false],
  ["/quotation/en", false],
  ["/quotation/th", true],
  ["/quotations", true],
  ["/en/quotation", true],
  ["/driver", true],
  ["/driver/th/more", true],
  ["/th/driver", true],
  ["/drivers/th", true],
  ["/_vercel/speed-insights/vitals", false],
  ["/favicon.ico", false],
  ["/sw.js", false],
  ["/barcode/zxing_reader.aecc1876.wasm", false],
])("runs the proxy for %s: %s", (url, expected) => {
  expect(unstable_doesMiddlewareMatch({ config, url })).toBe(expected);
});
