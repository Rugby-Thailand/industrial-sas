import { createUnitsCardsDocuments } from "./document-budget.mjs";
import { loadSetupBatch } from "./setup-series-plan.mjs";
import { captureOwnedState } from "./capture-owned-core.mjs";
import { calibrationResultPassed } from "./calibration-core.mjs";
import { createRequire } from "node:module";
// Credential-free actual ProductScreen/PackingScreen + real navigation/footers.
// Synthetic query/router/mutation boundaries; never authenticated app evidence.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { once } from "node:events";
import { resolve, join, extname } from "node:path";
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createFencedContext, createAccounting } from "./runtime-guards.mjs";
import {
  prepareLocalState,
  localStateCheckpoint,
} from "./setup-local-state.mjs";
import { loadGuardCase } from "./guard-footer-plan.mjs";
import { runGuardFooterCase } from "./guard-footer-core.mjs";
import { createGuardRouteDriver } from "./guard-route-driver.mjs";
import { createUnsentProductSave } from "./guard-pending.mjs";
import { sha256 } from "./recorded-build.mjs";

test(
  "actual offline caller guard/footer ordered keyboard, closure, pending and retained-remount flows",
  { timeout: 240000 },
  async () => {
    const repo = process.cwd(),
      root = resolve("scripts/ui-loop/s3/guard-fixture");
    const out = resolve(
        `output/ui-loop/s3/offline-setup-boundary/guard-callers-${Date.now()}`,
      ),
      bundle = join(out, "bundle");
    mkdirSync(out, { recursive: true });
    const stub = join(root, "stubs.tsx");
    await build({
      configFile: false,
      root,
      envDir: root,
      plugins: [react()],
      logLevel: "warn",
      resolve: {
        alias: [
          ...[
            "@/hooks/useDraftKey",
            "@/hooks/useCanManage",
            "@/components/system/QueryGate",
            "@/i18n/navigation",
            "next/navigation",
            "convex/react",
          ].map((find) => ({ find, replacement: stub })),
          { find: "@", replacement: join(repo, "src") },
        ],
      },
      build: { outDir: bundle, emptyOutDir: false },
    });
    const server = createServer((req, res) => {
      const pathname = new URL(req.url, "http://fixture.invalid").pathname;
      const requested = join(bundle, pathname);
      const file =
        requested.startsWith(bundle) &&
        existsSync(requested) &&
        extname(requested)
          ? requested
          : join(bundle, "index.html");
      res.setHeader(
        "Content-Type",
        file.endsWith(".js")
          ? "application/javascript"
          : file.endsWith(".css")
            ? "text/css"
            : "text/html",
      );
      res.end(readFileSync(file));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    let browser;
    const contexts = [];
    const fixture = JSON.parse(readFileSync("output/local-test-data.json"));
    const receipt = {
      kind: "actual caller credential-free fixture; not live route/auth/stage capture proof",
      source: "bcdabcf366ba52216fcc6dadf9048a4b260fbbe8",
      results: [],
      closed: false,
      completed: false,
    };
    try {
      browser = await chromium.launch();
      // Six EN desktop cases plus TH phone Product/Packing: eight original offline shots maximum.
      for (const [number, variant] of [
        [1, 3],
        [2, 3],
        [3, 3],
        [4, 3],
        [5, 3],
        [6, 3],
        [1, 0],
        [5, 0],
      ]) {
        const plan = loadGuardCase(number, variant),
          accounting = createAccounting();
        let socket = 0;
        const context = await createFencedContext(
          browser,
          {
            viewport: { width: plan.width, height: plan.height },
            deviceScaleFactor: plan.deviceScaleFactor,
            colorScheme: plan.theme,
            reducedMotion: "reduce",
          },
          contexts,
          {
            base,
            auth: { origin: "https://unused-fixture.clerk.accounts.dev" },
            accounting,
            nextSocketId: () => ++socket,
          },
        );
        await prepareLocalState(context, {
          base,
          entries: plan.localState,
          failWrite: plan.storageFailure,
          continuation: randomUUID(),
        });
        await context.addInitScript(
          ({ userId, warehouseId, productId }) => {
            Object.defineProperty(globalThis, "__s3DocumentToken", {
              value: crypto.randomUUID(),
            });
            globalThis.__s3Fixture = {
              userId,
              warehouseId,
              product: {
                _id: productId,
                warehouseId,
                sku: "OFFLINE-CALLER",
                name: "Offline caller fixture",
                unit: "pieces",
                storageCondition: "ANY",
                status: "ACTIVE",
                createdAt: 1,
                updatedAt: 1,
              },
              pending: (name, args) =>
                new Promise((_, reject) => {
                  globalThis.__s3FixtureReject = reject;
                  globalThis.__s3HoldFixtureMutation(name, args);
                }),
            };
          },
          {
            userId: fixture.userId,
            warehouseId: fixture.warehouseId,
            productId: fixture.s3.product,
          },
        );
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.name));
        let gate;
        const proof = async () =>
          page.evaluate(() => {
            const d = Object.getOwnPropertyDescriptor(
              globalThis,
              "__s3DocumentToken",
            );
            return {
              mainFrame: globalThis === top,
              documentToken: d?.value,
              sdkMatches: true,
              ready:
                !!document.querySelector("main") &&
                d?.writable === false &&
                d?.configurable === false,
            };
          });
        if (plan.unsentPending) {
          gate = createUnsentProductSave(plan, {
            accounting,
            verifyOwner: async () =>
              page.url() === base + plan.paths.editor && (await proof()).ready,
            verifyRequestIdentity: async (args) =>
              page.evaluate(
                ({ args, key }) => {
                  const { requestId, ...payload } = args;
                  return (
                    JSON.parse(localStorage.getItem(key) || "{}")[
                      `product:${JSON.stringify(payload)}`
                    ] === requestId
                  );
                },
                { args, key: plan.localState[1].key },
              ),
          });
          await context.exposeBinding(
            "__s3HoldFixtureMutation",
            async (source, name, args) => {
              assert.equal(source.page, page);
              assert.equal(source.frame, page.mainFrame());
              await gate.intercept({
                message: {
                  type: "Mutation",
                  requestId: 1,
                  udfPath: name,
                  args: [args],
                },
                isLive: () => !page.isClosed(),
                replyFailure: async () =>
                  page.evaluate(() =>
                    globalThis.__s3FixtureReject(
                      Error("Offline unsent operation cancelled"),
                    ),
                  ),
              });
            },
          );
        }
        const pending = gate
          ? {
              ...gate,
              waitHeld: async () => {
                for (let i = 0; i < 100; i++) {
                  if (gate.summary().state === "held-not-sent") return;
                  await page.waitForTimeout(20);
                }
                throw Error("Unsent fixture did not hold");
              },
            }
          : undefined;
        try {
          const routes = createGuardRouteDriver(plan, base, proof);
          const result = await runGuardFooterCase(page, plan, {
            routes,
            pending,
            assertHealthy: () => {
              if (
                accounting.state.refusals.length ||
                accounting.state.uncertainties.length ||
                accounting.state.deliveries.length
              )
                throw Error("Offline caller accounting unsafe");
            },
            capture: async (page, result) => {
              await page.evaluate(() => document.fonts.ready);
              const name = plan.role.replaceAll(":", "__");
              const before = await page.locator("body").ariaSnapshot();
              await page.screenshot({ path: join(out, name + ".png") });
              const after = await page.locator("body").ariaSnapshot();
              writeFileSync(join(out, name + ".aria.yml"), after);
              assert.equal(before, after);
              result.pngSha256 = sha256(readFileSync(join(out, name + ".png")));
              result.ariaSha256 = sha256(after);
            },
          });
          result.localState = await localStateCheckpoint(page, true);
          assert.deepEqual(errors, []);
          result.errors = errors;
          receipt.results.push(result);
        } catch (error) {
          const name = plan.role.replaceAll(":", "__");
          await page.screenshot({ path: join(out, name + ".failed.png") });
          writeFileSync(
            join(out, name + ".failed.aria.yml"),
            await page.locator("body").ariaSnapshot(),
          );
          receipt.failure = {
            role: plan.role,
            type: error.name,
            routeIndex: plan.routes.findIndex(
              (path) => base + path === page.url(),
            ),
            state: await page.evaluate(() => ({
              index: history.state?.appNavigationIndex,
              keys: Object.keys(history.state ?? {}),
              originIndex: history.state?.appRouteOrigin?.index,
              pathname: location.pathname.replace(
                /\/products\/[^/]+/,
                "/products/[id]",
              ),
            })),
            errors,
          };
          throw error;
        } finally {
          gate?.close();
          await context.close();
        }
      }
      // Actual caller + installed document adapter, exact manifest steps; no live auth.
      // Separate from guard traversal: a single new-product document stays open.
      for (const [batch, id] of [
        [2, "fg-product-cancel"],
        [3, "fg-packing-review"],
      ]) {
        const plan = loadSetupBatch(batch),
          shot = plan.shots.find(
            (s) =>
              s.screen.id === id &&
              s.locale === "en" &&
              s.viewport === "desktop",
          );
        const accounting = createAccounting(),
          auth = {
            origin: "https://unused-fixture.clerk.accounts.dev",
            sessionId: "fake-owned",
            durableSessionId: "fake-owned",
            orgId: "fake-org",
          };
        const documents = createUnitsCardsDocuments(
          base,
          accounting,
          auth,
          plan,
          shot.role,
        );
        const context = await createFencedContext(
          browser,
          { viewport: { width: 1440, height: 900 } },
          contexts,
          { base, auth, accounting, documents, nextSocketId: () => 1 },
        );
        await prepareLocalState(context, { base, entries: shot.localState });
        await context.addInitScript(
          ({ userId, warehouseId, productId }) => {
            const owned = {
              id: "fake-owned",
              lastActiveOrganizationId: "fake-org",
            };
            globalThis.Clerk = {
              session: owned,
              client: { sessions: [owned] },
            };
            globalThis.__s3Fixture = {
              userId,
              warehouseId,
              product: {
                _id: productId,
                warehouseId,
                sku: "OFFLINE-CALLER",
                name: "Offline caller fixture",
                unit: "pieces",
                storageCondition: "ANY",
                status: "ACTIVE",
                createdAt: 1,
                updatedAt: 1,
              },
            };
          },
          {
            userId: fixture.userId,
            warehouseId: fixture.warehouseId,
            productId: fixture.s3.product,
          },
        );
        const privateOut = join(out, "private-adapter");
        mkdirSync(privateOut, { recursive: true, mode: 0o700 });
        try {
          const result = await captureOwnedState(
            {
              base,
              fixture,
              unitsCardsPlan: plan,
              storageState: { cookies: [], origins: [] },
              createContext: async () => context,
              closeContext: async (ctx) => ctx.close(),
              ownPage: (_, page) => documents.own(page),
              armSetupForeground: (_, index) =>
                documents.armSetupForeground(index),
              finishSetupForeground: () => documents.finishSetupForeground(),
              setupCaptureUrl: () => documents.setupCaptureUrl(),
              localStateFailure: () =>
                accounting.uncertain("Offline local cleanup failed"),
            },
            shot.screen,
            shot,
            {
              out,
              privateOut,
              axeSource: readFileSync(
                createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
                "utf8",
              ),
              unitsCardsRole: shot.role,
            },
          );
          assert.equal(result.error, undefined);
          assert.equal(result.setupSteps.length, shot.screen.steps.length);
          assert.equal(result.semanticStability.matches, true);
          assert.equal(result.semanticStability.exactUrl, true);
          assert.equal(documents.summary().foregroundEntries, 1);
          assert.equal(documents.summary().admitted, 1);
          assert.equal(documents.summary().routePhasesConsumed, 1);
          assert.deepEqual(accounting.state.refusals, []);
          assert.deepEqual(accounting.state.uncertainties, []);
          assert.equal(accounting.state.deliveries.length, 0);
          assert.ok(
            result.localState.closed &&
              result.localState.entries.every((e) => e.restored),
          );
          assert.equal(calibrationResultPassed(result, shot), true);
          (receipt.foregroundAdapterProofs ??= []).push({
            id,
            result,
            document: documents.summary(),
            businessDeliveries: 0,
          });
        } finally {
          await context.close();
        }
      }
      receipt.completed = true;
    } finally {
      for (const c of contexts) await c.close();
      await browser?.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      receipt.closed = true;
      writeFileSync(
        join(out, "receipt.json"),
        JSON.stringify(receipt, null, 2) + "\n",
      );
    }
    assert.equal(receipt.completed, true);
  },
);
