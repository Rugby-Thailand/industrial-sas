import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CAPTURE_VIEWPORTS,
  validateCaptureDefinitions,
  captureVariants,
  fillFixture,
  runCaptureStep,
  captureOwnedState,
} from "./capture-owned-core.mjs";
const manifest = JSON.parse(
  readFileSync(
    "docs/plans/ui-improvement-loop-2026-11-04/stages/s3/screens.json",
    "utf8",
  ),
);
test("existing Stage3 definitions preserve TH/light EN/dark and phone/desktop capture dimensions", () => {
  for (let i = 0; i < manifest.screens.length; i += 8)
    validateCaptureDefinitions(manifest.screens.slice(i, i + 8));
  assert.deepEqual(CAPTURE_VIEWPORTS, {
    mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 },
    desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  });
  assert.equal(manifest.screens.flatMap(captureVariants).length, 158);
  assert.deepEqual(captureVariants({ viewports: ["mobile"] }), [
    { locale: "th", theme: "light", viewport: "mobile" },
    { locale: "en", theme: "dark", viewport: "mobile" },
  ]);
});
test("unsupported personas, fault endpoints, transports, steps and oversized/duplicate batches fail before auth", () => {
  const screen = manifest.screens[0];
  for (const patch of [
    { persona: "worker" },
    { failQuery: "other:write" },
    { camera: "fake.y4m" },
    { block: "other" },
    { holdRequest: "/api/mutate" },
    { retries: 1 },
    { steps: [{ goto: "/api/action" }] },
    { steps: [{ click: "button", fill: [] }] },
  ])
    assert.throws(() => validateCaptureDefinitions([{ ...screen, ...patch }]));
  assert.throws(() => validateCaptureDefinitions([]));
  assert.throws(() => validateCaptureDefinitions([screen, screen]));
  assert.throws(() => validateCaptureDefinitions(manifest.screens.slice(0, 9)));
});
test("fixture replacement and localized setup retain original selector meaning and exact:false role semantics", async () => {
  assert.equal(
    fillFixture("/products/{s3.product}", { s3: { product: "fake" } }),
    "/products/fake",
  );
  assert.throws(() => fillFixture("/products/{missing}", {}));
  const calls = [];
  const locator = {
    first() {
      return this;
    },
    async click(opts) {
      calls.push(["click", opts]);
    },
    async fill(value) {
      calls.push(["fill", value]);
    },
  };
  const page = {
    getByRole(role, opts) {
      calls.push(["role", role, opts]);
      return locator;
    },
  };
  await runCaptureStep(
    page,
    { click: { role: "button", name: { th: "ไทย", en: "English" } } },
    "th",
    {},
  );
  await runCaptureStep(
    page,
    {
      fill: [
        { role: "textbox", name: "Name" },
        { th: "ตัวอย่าง", en: "Example" },
      ],
    },
    "en",
    {},
  );
  assert.deepEqual(calls, [
    ["role", "button", { name: "ไทย", exact: false }],
    ["click", { timeout: 30000 }],
    ["role", "textbox", { name: "Name", exact: false }],
    ["fill", "Example"],
  ]);
});
test("capture failure closes only its fenced context and preserves raw error privately without exposing URL values", async () => {
  const out = mkdtempSync(join(tmpdir(), "s3-capture-offline-"));
  const context = { newPage: async () => page };
  let closed = 0;
  const page = {
    on() {},
    goto: async () => {
      throw Error("FAKE https://fake.example/sign-in?ticket=FAKE_SECRET");
    },
    screenshot: async () => {},
  };
  try {
    const result = await captureOwnedState(
      {
        base: "http://localhost:3173",
        fixture: {},
        storageState: {},
        createContext: async (options, fence) => {
          assert.equal(options.viewport.width, 390);
          assert.deepEqual(fence, { readOnly: true, readFault: undefined });
          return context;
        },
        closeContext: async (ctx) => {
          assert.equal(ctx, context);
          closed++;
        },
      },
      manifest.screens[0],
      { locale: "th", theme: "light", viewport: "mobile" },
      { out, privateOut: out, axeSource: "" },
    );
    assert.equal(closed, 1);
    assert.ok(result.error);
    assert.ok(!JSON.stringify(result).includes("FAKE_SECRET"));
    assert.match(readFileSync(result.rawDiagnostics, "utf8"), /FAKE_SECRET/);
    assert.equal(statSync(result.rawDiagnostics).mode & 0o777, 0o600);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
