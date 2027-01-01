import { existsSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

import { runPolicy } from "./tests/e2e/support/policy";
import {
  stickyBarPreviewPort,
  stickyBarPreviewUrl,
} from "./tests/e2e/support/stickyBarPreview";

/**
 * Credential-free browser smoke for every PR (T4). It serves the production
 * build already produced by `pnpm build` (`.next`) with identity and backend
 * deliberately unconfigured, so it needs no secrets and is safe for forks.
 * It proves routing, locale redirects, public/not-found pages, headers,
 * hydration without page errors, and axe on desktop and mobile Chromium.
 * Next serves under the pinned Bun runtime (docs/operations/bun-runtime.md);
 * the Playwright runner itself stays on Node.
 * Authentication is proved separately by the trusted staging suite.
 * One small Vite page beside it shows the sticky action bar, which the app
 * only shows after sign-in (`scripts/sticky-bar-preview`).
 */
const port = Number(process.env.PLAYWRIGHT_PORT ?? 3200);
const baseURL = `http://127.0.0.1:${port}`;
const policy = runPolicy({ sensitive: false, outputName: "smoke" });

if (
  process.env.PLAYWRIGHT_REQUIRE_BUILD === "1" &&
  !existsSync(".next/BUILD_ID")
) {
  throw new Error("Run `pnpm build` before the browser smoke suite.");
}

export default defineConfig({
  ...policy,
  testDir: "./tests/e2e/smoke",
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: true,
  ...(process.env.CI ? { workers: 2 } : {}),
  timeout: 30_000,
  expect: { timeout: 10_000 },
  // Leave room for report upload inside the job timeout.
  globalTimeout: 10 * 60_000,
  use: { ...policy.use, baseURL, locale: "th-TH", timezoneId: "Asia/Bangkok" },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile-chromium", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      // Same Bun invocation as `pnpm start`; `bun` (.bun-version) must be on
      // PATH. BUN_OPTIONS repeats --no-env-file for workers Next re-spawns.
      command: `bun run --bun --no-env-file next start --hostname 127.0.0.1 --port ${port}`,
      url: `${baseURL}/th/sign-in`,
      reuseExistingServer: false,
      timeout: 120_000,
      // Explicitly empty: the smoke suite must never inherit service credentials.
      env: {
        BUN_OPTIONS: "--no-env-file",
        NEXT_PUBLIC_CONVEX_URL: "",
        NEXT_PUBLIC_CONVEX_SITE_URL: "",
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "",
        CLERK_SECRET_KEY: "",
        CONVEX_DEPLOY_KEY: "",
      },
    },
    {
      command: `pnpm exec vite --config scripts/sticky-bar-preview/vite.config.mjs --port ${stickyBarPreviewPort}`,
      url: stickyBarPreviewUrl,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
