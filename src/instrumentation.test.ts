import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("./lib/observability/sentryServer", () => ({
  captureRequestError: sentry.capture,
}));
import { onRequestError } from "./instrumentation";

const fails = (path: string) =>
  onRequestError(
    new Error("No page"),
    { path, method: "GET", headers: {} },
    {
      routerKind: "App Router",
      routePath: path,
      routeType: "render",
      renderSource: "react-server-components",
      revalidateReason: undefined,
    },
  );

beforeEach(() => {
  vi.stubEnv("SENTRY_ENABLED", "1");
  vi.stubEnv("SENTRY_DSN", "https://key@example.invalid/1");
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("reports an error of the pages of the app", async () => {
  await fails("/th/sales/quotations?group=OPEN");
  expect(sentry.capture).toHaveBeenCalledOnce();
});

it("reports nothing of the pages that strangers open", async () => {
  for (const path of [
    "/quotation",
    "/quotation/en",
    "/quotation?x=1",
    "/driver/th",
  ])
    await fails(path);
  expect(sentry.capture).not.toHaveBeenCalled();
});
