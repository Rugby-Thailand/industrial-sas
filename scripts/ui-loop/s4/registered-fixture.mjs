// REVIEW ONLY until root opens a snapshot window. Never deploy/reseed/restore.
// Usage, only after approval and under the shared lock:
// node scripts/ui-loop/s4/registered-fixture.mjs <loop> <root-window.json>
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  validateWindow,
  registrationGuard,
  correlateTarget,
  CREATE,
  VARIANTS,
} from "./registered-guards.mjs";
import { newFencedContext } from "./registered-browser-fence.mjs";
import { fencedNodeTransport } from "./registered-node-fence.mjs";
import { bounded, drainOwned } from "./registered-drain.mjs";
import { buildEvidence } from "./build-evidence.mjs";
import { validateLockAdmission } from "./registered-admission.mjs";

const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function helperHash() {
  return hash(
    [
      "registered-fixture.mjs",
      "registered-guards.mjs",
      "registered-browser-fence.mjs",
      "registered-node-fence.mjs",
      "registered-drain.mjs",
      "registered-admission.mjs",
      "build-evidence.mjs",
    ].map((file) => [
      file,
      readFileSync(new URL(file, import.meta.url), "utf8"),
    ]),
  );
}

export function claimRegistrationAttempt(directory, creation, record) {
  mkdirSync(directory, { recursive: true });
  // Independent of loop/snapshot names: the exact request cannot be admitted
  // a second time by restarting this helper against a different loop folder.
  writeFileSync(
    resolve(directory, `${hash(creation)}.json`),
    JSON.stringify(record, null, 2),
    { flag: "wx", mode: 0o600 },
  );
}

export async function runRegisteredFixture(loop, windowPath) {
  let interrupted = false;
  if (!/^\d+$/.test(loop ?? "") || !windowPath)
    throw Error("Loop and root-owned window file required");
  // No env, auth or browser is touched before admission validation.
  const readWindow = () =>
    validateWindow(JSON.parse(readFileSync(windowPath, "utf8")));
  const admission = readWindow();
  const dir = resolve(`output/ui-loop/s4/loop-${loop}`);
  const build = buildEvidence(dir);
  if (
    admission.appHash !== build.appHash ||
    admission.helperHash !== helperHash()
  )
    throw Error(
      "Root window must bind the exact application and helper source",
    );
  const validateAdmission = () => {
    if (interrupted) throw Error("Fixture runner interrupted");
    if (
      !isDeepStrictEqual(readWindow(), admission) ||
      !isDeepStrictEqual(buildEvidence(dir), build)
    )
      throw Error("Root window or built source changed");
    const owner = readFileSync("/tmp/industrial-sas-ui-heavy.owner", "utf8");
    validateLockAdmission(admission.lockAdmission, { ownerText: owner });
  };
  validateAdmission();
  const out = `${dir}/registered-${admission.creation.code}`;
  claimRegistrationAttempt(
    resolve("output/ui-loop/s4/registered-attempts"),
    admission.creation,
    { admission, build, loop, startedAt: new Date().toISOString() },
  );
  mkdirSync(out, { recursive: true });
  // An admitted request is never retried, even after a runner restart.
  writeFileSync(
    `${out}/attempt.json`,
    JSON.stringify(
      { admission, build, startedAt: new Date().toISOString() },
      null,
      2,
    ),
    { flag: "wx", mode: 0o600 },
  );
  process.loadEnvFile(".env.local");
  const backendOrigin = process.env.NEXT_PUBLIC_CONVEX_URL;
  const pk = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (
    !/^http:\/\/(127\.0\.0\.1|localhost):3370$/.test(backendOrigin ?? "") ||
    !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") ||
    !pk?.startsWith("pk_test_") ||
    process.env.ALLOW_LOCAL_TEST_SEED !== "true"
  )
    throw Error("Loopback 3370 and explicit Clerk TEST flags required");
  const clerkHost = Buffer.from(pk.slice(8), "base64")
    .toString()
    .replace(/\$$/, "");
  if (!/^[a-z0-9-]+\.clerk\.accounts\.dev$/.test(clerkHost))
    throw Error("Exact TEST Clerk frontend host required");
  const clerkOrigin = `https://${clerkHost}`;
  const base = "http://127.0.0.1:3174";
  const fixture = JSON.parse(
    readFileSync("output/local-test-data.json", "utf8"),
  );
  assert.equal(fixture.warehouseId, admission.creation.warehouseId);
  const { chromium, expect } = await import("@playwright/test");
  const { createClerkClient } = await import("@clerk/backend");
  const { ConvexHttpClient } = await import("convex/browser");
  const { makeFunctionReference } = await import("convex/server");
  const guard = registrationGuard(admission.creation);
  const transport = fencedNodeTransport({
    backendOrigin,
    guard,
    validateAdmission,
  });
  const report = {
    build,
    helperHash: helperHash(),
    snapshotId: admission.snapshotId,
    creation: admission.creation,
    captures: [],
    checks: [],
    status: "started",
    limits: [
      "Admin persona only; emulated viewports",
      "Four completion commands held, never forwarded; no completion coverage",
      "Root must restore and verify canonical rows and files before releasing the window",
    ],
  };
  const contexts = [];
  let browser,
    server,
    sessionId,
    ticketId,
    authAttempted = false,
    stage = "browser-launch";
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const userId =
    process.env.LOCAL_TEST_CLERK_USER_ID ?? "user_3JXrAsAOLBWzV5TTHPQjOX5WaQd";
  const orgId =
    process.env.LOCAL_TEST_CLERK_ORG_ID ?? "org_3JXrDUraQjTRO3hcIzMGC9CvIXV";
  const axeSource = readFileSync(
    createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    "utf8",
  );
  const onSignal = () => {
    guard.state.uncertain = true;
    throw Error("Fixture runner interrupted; restore remains required");
  };
  // Signal handling marks uncertainty; normal finally still owns the drain.
  const markInterrupted = () => {
    interrupted = true;
    guard.state.uncertain = true;
  };
  process.on("SIGINT", markInterrupted);
  process.on("SIGTERM", markInterrupted);
  const checkpoint = () => {
    if (interrupted) onSignal();
    if (guard.state.violations.length || guard.state.uncertain)
      throw Error("Fixture safety boundary refused further work");
    validateAdmission();
  };
  try {
    server = await chromium.launchServer();
    report.browserPid = server.process().pid;
    browser = await chromium.connect(server.wsEndpoint());
    const owned = await newFencedContext(
      browser,
      guard,
      {},
      { backendOrigin, clerkOrigin },
    );
    contexts.push(owned);
    const page = await owned.context.newPage();
    page.setDefaultTimeout(30000);
    stage = "owned-test-sign-in";
    authAttempted = true;
    const ticket = await bounded(
      () =>
        clerk.signInTokens.createSignInToken({
          userId,
          orgId,
          expiresInSeconds: 300,
        }),
      30000,
    );
    ticketId = ticket.id;
    const signIn = new URL("/en/sign-in", base);
    signIn.searchParams.set("__clerk_ticket", ticket.token);
    signIn.searchParams.set("__clerk_status", "sign_in");
    signIn.searchParams.set("redirect_url", "/en/master-data/storage-layouts");
    // Never serialize raw errors: browser errors can contain the ticket URL.
    await page.goto(signIn.href, { timeout: 120000 });
    await page.waitForURL("**/en/master-data/storage-layouts", {
      timeout: 120000,
    });
    await page.waitForFunction(() => window.Clerk?.session, null, {
      timeout: 60000,
    });
    sessionId = await page.evaluate(() => window.Clerk.session.id);
    report.ownedSessionId = sessionId;
    const convex = new ConvexHttpClient(backendOrigin, {
      fetch: transport.fetch,
      logger: false,
    });
    const query = async (name, args) => {
      checkpoint();
      const token = await page.evaluate(() =>
        window.Clerk.session.getToken({ template: "convex" }),
      );
      convex.setAuth(token);
      const result = await convex.query(makeFunctionReference(name), args);
      if (!result.ok) {
        guard.deny("Required fixture read denied");
        throw Error("Required fixture read denied");
      }
      return result.value;
    };
    const p = admission.creation;
    const readBuilding = () =>
      query("storageLayouts/catalogue:getStorageBuilding", {
        warehouseId: p.warehouseId,
        buildingId: p.buildingId,
      });
    const resolveMarker = () =>
      query("finishedGoods/jobScanLocations:resolve", {
        warehouseId: p.warehouseId,
        code: p.code,
      });
    stage = "fresh-profile-validation";
    const before = await readBuilding();
    assert.equal(before.found, true);
    const building = before.building;
    const floor = before.floors.find((f) => f.floorId === p.floorId);
    assert.ok(floor);
    assert.equal(building.buildingId, p.buildingId);
    assert.equal(building.warehouseId, p.warehouseId);
    assert.equal(building.status, "ACTIVE");
    assert.equal(building.code, admission.expectedBuildingCode);
    assert.equal(floor.floorNumber, admission.expectedFloorNumber);
    assert.equal(floor.widthMm ?? building.widthMm, 10000);
    assert.equal(floor.depthMm ?? building.depthMm, 10000);
    assert.ok((floor.heightMm ?? building.defaultFloorHeightMm) >= 1000);
    const rectangle = { xMm: 0, yMm: 3000, widthMm: 1000, depthMm: 1000 };
    for (const area of [...floor.storageZones, ...floor.reservedBlocks])
      assert.ok(
        !(
          rectangle.xMm < area.xMm + area.widthMm &&
          rectangle.xMm + rectangle.widthMm > area.xMm &&
          rectangle.yMm < area.yMm + area.depthMm &&
          rectangle.yMm + rectangle.depthMm > area.yMm
        ),
        "Proposed held rectangle is occupied",
      );
    const absent = await resolveMarker();
    assert.equal(absent.ok, false);
    assert.equal(absent.error.code, "LOCATION_NOT_FOUND");
    report.beforeHash = hash(before);
    writeFileSync(`${out}/parent-before.json`, JSON.stringify(before, null, 2));
    stage = "single-registration-delivery";
    checkpoint();
    const result = await convex.mutation(makeFunctionReference(CREATE), p);
    const locationId = guard.acknowledgeCreation(result);
    assert.equal(result.value.replayed, false);
    report.deliveredId = locationId;
    writeFileSync(
      `${out}/delivered.json`,
      JSON.stringify({ creation: p, locationId, result }, null, 2),
      { flag: "wx" },
    );
    const resolved = await resolveMarker();
    assert.equal(resolved.ok, true);
    guard.observeResolvedId(resolved.location.locationId);
    const readTarget = () =>
      query("storageLayouts/namedLayout:namedLocationLayoutTarget", {
        warehouseId: p.warehouseId,
        locationId,
      });
    correlateTarget(await readTarget(), p, building, floor, locationId);
    const expectedCompletion = {
      warehouseId: p.warehouseId,
      locationId,
      buildingId: p.buildingId,
      expectedVersion: 1,
      floorNumber: floor.floorNumber,
      ...rectangle,
      maxStackHeightMm: 1000,
    };
    const storageState = await owned.context.storageState();
    for (const variant of VARIANTS) {
      checkpoint();
      stage = `capture-${variant}`;
      const [locale, viewport] = variant.split("-");
      const theme = locale === "th" ? "light" : "dark";
      const messages = JSON.parse(
        readFileSync(`messages/${locale}.json`, "utf8"),
      ).StorageLayouts;
      const t = (key, values = {}) => {
        let text = key.split(".").reduce((object, k) => object[k], messages);
        for (const [key, value] of Object.entries(values))
          text = text.replace(`{${key}}`, value);
        return text;
      };
      const view = await newFencedContext(
        browser,
        guard,
        {
          storageState,
          viewport:
            viewport === "mobile"
              ? { width: 390, height: 844 }
              : { width: 1440, height: 900 },
          deviceScaleFactor: viewport === "mobile" ? 2 : 1,
          colorScheme: theme,
          locale: locale === "th" ? "th-TH" : "en-US",
          timezoneId: "Asia/Bangkok",
          reducedMotion: "reduce",
        },
        { backendOrigin, clerkOrigin, variant, expectedCompletion },
      );
      contexts.push(view);
      await view.context.addInitScript(
        (theme) => localStorage.setItem("theme", theme),
        theme,
      );
      const target = await view.context.newPage();
      target.setDefaultTimeout(30000);
      const errors = [];
      // Store counts and hashes only; raw console strings can contain auth data.
      target.on("pageerror", (error) =>
        errors.push({ type: "pageerror", hash: hash(error.message) }),
      );
      target.on("console", (message) => {
        if (message.type() === "error")
          errors.push({ type: "console", hash: hash(message.text()) });
      });
      const capture = async (screen) => {
        checkpoint();
        await target.evaluate(() => document.fonts.ready);
        await target.addScriptTag({ content: axeSource });
        const axe = await target.evaluate(() =>
          window.axe.run(document, {
            resultTypes: ["violations"],
            runOnly: [
              "wcag2a",
              "wcag2aa",
              "wcag21aa",
              "wcag22aa",
              "best-practice",
            ],
          }),
        );
        const name = `${screen}__${locale}-${viewport}-${theme}`;
        const overflowPx = await target.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        );
        await target.screenshot({
          path: `${out}/${name}.png`,
          animations: "disabled",
          fullPage: true,
        });
        writeFileSync(
          `${out}/${name}.aria.yml`,
          await target.locator("body").ariaSnapshot(),
        );
        report.captures.push({
          name,
          screen,
          variant,
          overflowPx,
          consoleErrors: [...errors],
          axe: axe.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            nodes: v.nodes.map((n) => n.target),
          })),
        });
      };
      const url = new URL(`/${locale}/master-data/storage-layouts`, base);
      url.searchParams.set(
        "locations",
        JSON.stringify({
          view: "table",
          search: p.code,
          status: "ALL",
          building: p.buildingId,
          floor: "1",
        }),
      );
      await target.goto(url.href, { timeout: 60000 });
      const open = target.getByRole("button", {
        name: `${t("layoutActions.named.complete")} · ${p.code}`,
        exact: true,
      });
      await expect(open).toBeVisible({ timeout: 60000 });
      await open.scrollIntoViewIfNeeded();
      await capture("registered-location");
      await open.click();
      const dialog = target.getByRole("dialog", {
        name: t("layoutActions.named.completeTitle", { code: p.code }),
        exact: true,
      });
      await expect(dialog).toBeVisible();
      await expect(target.getByTestId("named-floor-locked")).toBeVisible();
      await capture("registered-layout-editor");
      for (const [field, value] of Object.entries({
        width: "1",
        depth: "1",
        x: "0",
        y: "3",
        height: "1",
      }))
        await target.locator(`#named-layout-${field}`).fill(value);
      await dialog
        .getByRole("button", { name: t("cancel"), exact: true })
        .click();
      const dirty = target.getByRole("dialog", {
        name: locale === "th" ? "ละทิ้งการเปลี่ยนแปลง?" : "Discard changes?",
        exact: true,
      });
      await expect(dirty).toBeVisible();
      await capture("registered-layout-dirty");
      await dirty
        .getByRole("button", {
          name: locale === "th" ? "แก้ไขต่อ" : "Keep editing",
          exact: true,
        })
        .click();
      const submit = dialog.getByRole("button", {
        name: t("layoutActions.named.confirm"),
        exact: true,
      });
      await expect(submit).toBeEnabled();
      await submit.click();
      await expect
        .poll(
          () =>
            guard.state.held.filter((command) => command.variant === variant)
              .length,
        )
        .toBe(1);
      const pending = dialog.getByRole("button", {
        name: t("layoutActions.named.saving"),
        exact: true,
      });
      await expect(pending).toBeDisabled();
      await capture("registered-layout-pending");
      await target.goBack();
      await expect(pending).toBeDisabled();
      await expect(target.locator("#named-layout-width")).toHaveValue("1");
      report.checks.push({
        variant,
        heldCommands: 1,
        pendingBackPreserved: true,
      });
      await bounded(() => view.close());
    }
    stage = "post-capture-read-verification";
    const after = await readBuilding();
    report.afterHash = hash(after);
    assert.equal(report.afterHash, report.beforeHash);
    writeFileSync(`${out}/parent-after.json`, JSON.stringify(after, null, 2));
    const freshFloor = after.floors.find((f) => f.floorId === p.floorId);
    correlateTarget(
      await readTarget(),
      p,
      after.building,
      freshFloor,
      locationId,
    );
    guard.observeResolvedId((await resolveMarker()).location.locationId);
    assert.equal(report.captures.length, 16);
    report.status = "capture-complete-awaiting-root-restore";
  } catch {
    guard.deny("Fixture preflight or capture failed");
    if (guard.state.creationAttempts && !guard.state.creationAcknowledged)
      guard.state.uncertain = true;
    report.status = "failed-awaiting-root-quarantine";
    report.failedStage = stage;
  } finally {
    process.off("SIGINT", markInterrupted);
    process.off("SIGTERM", markInterrupted);
    report.drain = await drainOwned({
      contexts,
      guard,
      transport,
      revokeSession: async () => {
        if (sessionId) {
          await clerk.sessions.revokeSession(sessionId);
          const session = await clerk.sessions.getSession(sessionId);
          assert.equal(session.status, "revoked");
        } else if (authAttempted)
          throw Error("Owned auth session identity uncertain");
        if (ticketId) await clerk.signInTokens.revokeSignInToken(ticketId);
      },
      closeBrowser: async () => {
        const results = await Promise.allSettled([
          bounded(async () => {
            if (browser) await browser.close();
          }, 8000),
          bounded(async () => {
            if (server) await server.close();
          }, 8000),
        ]);
        if (results.some((result) => result.status === "rejected"))
          throw Error("Owned browser closure uncertain");
        if (server && server.process().exitCode === null)
          throw Error("Owned browser process still alive");
      },
    });
    report.guard = guard.state;
    report.finishedAt = new Date().toISOString();
    report.visualFailures = report.captures
      .filter(
        (c) =>
          c.overflowPx > 0 ||
          c.consoleErrors.length ||
          c.axe.some((v) => ["serious", "critical"].includes(v.impact)),
      )
      .map((c) => c.name);
    report.quarantine =
      report.drain.quarantine ||
      report.status !== "capture-complete-awaiting-root-restore";
    writeFileSync(
      `${out}/receipt.json`,
      JSON.stringify(report, null, 2) + "\n",
      { mode: 0o600 },
    );
    console.log(
      JSON.stringify({
        status: report.status,
        receipt: `${out}/receipt.json`,
        deliveredIds: guard.state.deliveredIds,
        heldCommands: guard.state.held.length,
        forwardedCompletions: guard.state.forwardedBrowserWrites,
        quarantine: report.quarantine,
        visualFailures: report.visualFailures,
      }),
    );
  }
  return report;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const report = await runRegisteredFixture(process.argv[2], process.argv[3]);
    // Exit terminates this owned Node transport; uncertainty still requires quarantine.
    process.exit(report.quarantine || report.visualFailures.length ? 1 : 0);
  } catch {
    console.error(
      "Registered fixture admission failed; no authorized execution. Inspect the root window and source binding without exposing auth values.",
    );
    process.exitCode = 1;
  }
}
