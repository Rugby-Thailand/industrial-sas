import { defineConfig, devices } from "@playwright/test";

import {
  barcodePreviewPort,
  barcodePreviewUrl,
} from "./tests/e2e/support/barcodePreview";
import { runPolicy } from "./tests/e2e/support/policy";

/**
 * Deterministic storage-workspace harness (T5/T14). Serves the real FloorMap,
 * table and floor selector with isolated fixtures through the Vite preview in
 * scripts/storage-workspace-preview (no Convex, no auth, no inventory writes).
 *
 * PRs run Thai/English on desktop and mobile in the dark theme. The scheduled
 * workflow sets WORKSPACE_FULL_MATRIX=1 for the 20-combination width × locale
 * × theme matrix, including the former manual 390px coverage.
 */
const port = Number(process.env.WORKSPACE_PORT ?? 3190);
const baseURL = `http://127.0.0.1:${port}`;
const barcodePort = Number(process.env.BARCODE_PORT ?? 3199);
const reportName = process.env.WORKSPACE_REPORT_NAME ?? "workspace";
if (!/^workspace(?:-[1-3])?$/.test(reportName))
  throw new Error(
    "WORKSPACE_REPORT_NAME must be workspace or a workspace shard from 1 to 3",
  );
const policy = runPolicy({ sensitive: false, outputName: reportName });
const fullMatrix = process.env.WORKSPACE_FULL_MATRIX === "1";
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("WORKSPACE_PORT must be a valid port");
if (
  !Number.isInteger(barcodePort) ||
  barcodePort < 1 ||
  barcodePort > 65535 ||
  barcodePort === port
)
  throw new Error("BARCODE_PORT must be a different valid port");

if (
  !Number.isInteger(barcodePreviewPort) ||
  barcodePreviewPort < 1 ||
  barcodePreviewPort > 65535 ||
  [port, barcodePort].includes(barcodePreviewPort)
)
  throw new Error("BARCODE_PREVIEW_PORT must be a different valid port");

export default defineConfig({
  ...policy,
  testDir: "./tests/e2e/workspace",
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: true,
  ...(process.env.CI ? { workers: 2 } : {}),
  timeout: 60_000,
  expect: { timeout: 10_000 },
  globalTimeout: 15 * 60_000,
  use: { ...policy.use, baseURL },
  projects: fullMatrix
    ? [320, 390, 768, 1024, 1440].map((width) => ({
        name: `workspace-${width}`,
        use: {
          ...devices[width < 640 ? "Pixel 7" : "Desktop Chrome"],
          viewport: { width, height: 900 },
        },
      }))
    : [
        {
          name: "workspace-desktop",
          use: {
            ...devices["Desktop Chrome"],
            viewport: { width: 1440, height: 900 },
          },
        },
        {
          name: "workspace-mobile",
          use: { ...devices["Pixel 7"] },
        },
      ],
  webServer: [
    {
      // Override the Vite config's default port together with readiness/baseURL.
      command: `pnpm exec vite --config scripts/storage-workspace-preview/vite.config.mjs --host 127.0.0.1 --port ${port} --strictPort`,
      url: baseURL,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `pnpm exec vite --config scripts/barcode-preview/vite.config.mjs --host 127.0.0.1 --port ${barcodePreviewPort} --strictPort`,
      url: barcodePreviewUrl,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { BARCODE_PRIVATE_MANIFEST: "" },
    },
    {
      command: `pnpm exec vite --config scripts/barcode-scanning-preview/vite.config.mjs --host 127.0.0.1 --port ${barcodePort} --strictPort`,
      url: `http://127.0.0.1:${barcodePort}`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
