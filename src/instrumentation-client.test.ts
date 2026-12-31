// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({ init: vi.fn(), trace: vi.fn() }));
vi.mock("./lib/observability/sentryClient", () => ({
  initSentryClient: sentry.init,
}));
vi.mock("./lib/observability/sentryTraceBridge", () => ({
  startRouteTrace: sentry.trace,
}));

/** The page loads, and then somebody goes to another one. */
async function visit(path: string) {
  window.history.replaceState({}, "", path);
  vi.resetModules();
  const page = await import("./instrumentation-client");
  await vi.dynamicImportSettled();
  page.onRouterTransitionStart(path);
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SENTRY_ENABLED", "1");
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@example.invalid/1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("reports from the pages of the app", async () => {
  await visit("/th/sales/quotations");
  expect(sentry.init).toHaveBeenCalledOnce();
  expect(sentry.trace).toHaveBeenCalledOnce();
});

it("reports nothing from the pages that strangers open", async () => {
  for (const path of [
    "/driver/th",
    "/driver/en#code",
    "/quotation",
    "/quotation#code",
    "/quotation/en",
  ])
    await visit(path);
  expect(sentry.init).not.toHaveBeenCalled();
  expect(sentry.trace).not.toHaveBeenCalled();
});
