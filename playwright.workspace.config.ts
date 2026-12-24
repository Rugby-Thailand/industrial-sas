import { defineConfig, devices } from "@playwright/test";

import {
  barcodePreviewPort,
  barcodePreviewUrl,
} from "./tests/e2e/support/barcodePreview";
import { runPolicy } from "./tests/e2e/support/policy";

/**
 * Barcode, camera and photo checks against the Vite previews in
 * scripts/barcode-preview and scripts/barcode-scanning-preview, with isolated
 * fixtures (no Convex, no auth, no inventory writes).
 *
 * The scheduled workflow sets WORKSPACE_FULL_MATRIX=1 to run them at five
 * screen widths.
 */
const barcodePort = Number(process.env.BARCODE_PORT ?? 3199);
const reportName = process.env.WORKSPACE_REPORT_NAME ?? "workspace";
if (!/^workspace(?:-[1-3])?$/.test(reportName))
  throw new Error(
    "WORKSPACE_REPORT_NAME must be workspace or a workspace shard from 1 to 3",
  );
const policy = runPolicy({ sensitive: false, outputName: reportName });
const fullMatrix = process.env.WORKSPACE_FULL_MATRIX === "1";
if (!Number.isInteger(barcodePort) || barcodePort < 1 || barcodePort > 65535)
  throw new Error("BARCODE_PORT must be a valid port");

if (
  !Number.isInteger(barcodePreviewPort) ||
  barcodePreviewPort < 1 ||
  barcodePreviewPort > 65535 ||
  barcodePort === barcodePreviewPort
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
  use: policy.use,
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
