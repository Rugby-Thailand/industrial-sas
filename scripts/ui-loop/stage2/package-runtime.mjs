#!/usr/bin/env node
// OFFLINE PREPARATION ONLY until root provides the pinned OPEN window/adapter.
// Root creates the two fixture commands. This browser can deliver ONE assignment.
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { expect } from "@playwright/test";
import {
  digest,
  requireThat,
  exactKeys,
  assignmentArgs,
  validateFixture,
  validateLocation,
  validateReceipt,
} from "./package-runtime-guards.mjs";

const [windowPath, pinnedWindowSha] = process.argv.slice(2);
requireThat(
  windowPath && /^[a-f0-9]{64}$/.test(pinnedWindowSha ?? ""),
  "Root window path and SHA256 required; no authentication started",
);
const originalWindow = readFileSync(windowPath);
requireThat(digest(originalWindow) === pinnedWindowSha, "Window hash differs");
const window = JSON.parse(originalWindow);
const base = "http://localhost:3172";
const out = resolve(`output/ui-loop/s2/package-${window.run}`);
requireThat(
  /^UIL2-[A-Z0-9-]{1,65}$/.test(window.run ?? ""),
  "Invalid root-owned run prefix",
);
const verifyWindow = () => {
  requireThat(
    digest(readFileSync(windowPath)) === pinnedWindowSha &&
      window.state === "OPEN" &&
      window.stage === 2 &&
      window.purpose === "package-completion" &&
      Date.now() < Date.parse(window.expiresAt) &&
      window.base === base &&
      window.maxBusinessDeliveries === 3 &&
      window.maxAssignmentDeliveries === 1 &&
      window.canonicalPrefixAbsent === true &&
      window.noGeometricReservations === true &&
      window.fixture?.creationReceipts?.length === 2 &&
      window.fixture.creationReceipts.every(
        (r) => r.settled === true && r.written === true && r.replayed === false,
      ) &&
      new Set(window.fixture.creationReceipts.map((r) => r.path)).size === 2 &&
      window.fixture.creationReceipts.some(
        (r) =>
          r.path === "finishedGoods/workflow:saveProduct" &&
          r.documentId === window.fixture.productId,
      ) &&
      window.fixture.creationReceipts.some(
        (r) =>
          r.path === "finishedGoods/batches:commitBatch" &&
          r.documentId === window.fixture.batchId &&
          r.palletIds?.length === 1 &&
          r.palletIds[0] === window.fixture.unitId,
      ),
    "Pinned OPEN fixture window is missing, expired or outside budget",
  );
  requireThat(
    window.snapshotId &&
      window.orgId &&
      window.warehouseId &&
      ["zoneId", "locationId", "buildingId", "floorId", "code"].every(
        (k) => typeof window.target?.[k] === "string" && window.target[k],
      ) &&
      !window.target.supportPositionId,
    "Root must designate the exact zone-only target",
  );
  const ready = JSON.parse(
    readFileSync("/tmp/industrial-sas-ui-backend-ready.json"),
  );
  requireThat(
    ready.sourceCommit === window.backend.sourceCommit &&
      ready.ownerPid === window.backend.ownerPid &&
      ready.cloudPort === 3370 &&
      ready.sitePort === 3371,
    "Backend identity differs",
  );
  const owner = readFileSync(
    "/tmp/industrial-sas-ui-heavy.owner",
    "utf8",
  ).trim();
  requireThat(
    owner.endsWith(process.cwd()) && /^\d+ /.test(owner),
    "Stage 2 must own the shared heavy phase",
  );
  requireThat(
    readFileSync(".next-build/BUILD_ID", "utf8").trim() === window.buildId &&
      window.sourceCommit ===
        JSON.parse(
          readFileSync(`output/ui-loop/s2/loop-${window.loop}/startup.json`),
        ).sourceCommit,
    "Stage 2 build/source differs",
  );
  for (const [file, hash] of Object.entries(window.sourceFiles ?? {}))
    requireThat(
      digest(readFileSync(file)) === hash,
      "Pinned source file differs",
    );
  requireThat(
    Object.keys(window.sourceFiles ?? {}).length > 0,
    "Root source fingerprint required",
  );
  requireThat(
    digest(readFileSync(window.adapter.path)) === window.adapter.sha256 &&
      digest(readFileSync(import.meta.filename)) === window.runnerSha256 &&
      digest(
        readFileSync(new URL("./package-runtime-guards.mjs", import.meta.url)),
      ) === window.guardsSha256,
    "Pinned adapter or runner differs",
  );
};
verifyWindow();
requireThat(
  exactKeys(window.authBudget, [
    "ticketCreate",
    "clientBootstrap",
    "signIn",
    "tokenAndTouch",
    "sessionRevoke",
    "unusedTicketRevoke",
  ]) &&
    window.authBudget.ticketCreate === 1 &&
    window.authBudget.clientBootstrap <= 1 &&
    window.authBudget.signIn === 1 &&
    window.authBudget.tokenAndTouch <= 20 &&
    window.authBudget.sessionRevoke === 1 &&
    window.authBudget.unusedTicketRevoke <= 1 &&
    Object.values(window.authBudget).every(
      (n) => Number.isInteger(n) && n >= 0,
    ) &&
    Object.values(window.authBudget).reduce((a, b) => a + b, 0) <= 25,
  "Root auth caps must not exceed the reviewed budget",
);
process.loadEnvFile(".env.local");
requireThat(
  /^http:\/\/(127\.0\.0\.1|localhost):3370$/.test(
    process.env.NEXT_PUBLIC_CONVEX_URL ?? "",
  ) &&
    /^sk_test_/.test(process.env.CLERK_SECRET_KEY ?? "") &&
    process.env.ALLOW_LOCAL_TEST_SEED === "true",
  "Loopback backend and TEST environment required",
);
const adapter = await import(pathToFileURL(window.adapter.path).href);
requireThat(
  adapter.contract?.version === "industrial-ui-owned-session-v1" &&
    adapter.contract.privateTicketBeforeNavigation === true &&
    adapter.contract.boundedHandshakeRedirects === true &&
    adapter.contract.revocationReadback === true &&
    adapter.contract.authBudgetEnforced === true &&
    adapter.contract.handshakeContractSha256 ===
      window.handshakeContractSha256 &&
    /^[a-f0-9]{64}$/.test(window.handshakeContractSha256 ?? "") &&
    typeof adapter.withSession === "function" &&
    typeof adapter.createAccounting === "function",
  "Root owned-session/handshake contract is not ready; no authentication started",
);
mkdirSync(out, { recursive: true, mode: 0o700 });
requireThat(
  !window.attempt || window.attempt === 1,
  "No automatic second attempt",
);
const reportPath = `${out}/run.json`;
// Exclusive creation prevents accidental reuse of a business-delivery attempt.
writeFileSync(reportPath, "{}\n", { flag: "wx", mode: 0o600 });
const ownershipPath = `${out}/private-session.json`;
const report = {
  run: window.run,
  snapshotId: window.snapshotId,
  windowSha256: pinnedWindowSha,
  sourceCommit: window.sourceCommit,
  buildId: window.buildId,
  runnerCommit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  fixture: window.fixture,
  checks: [],
  safeToRestore: false,
  businessDeliveries: 2,
  cleanup: "Root owns restore; no child restore or inverse mutation",
  limitations: [
    "Admin only",
    "Synthetic TEST physical confirmation; no physical placement or keyboard evidence",
  ],
};
const save = () =>
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", {
    mode: 0o600,
  });
let unit,
  location,
  held,
  release,
  armed = false;
const accounting = adapter.createAccounting((state) => {
  report.deliveryAccounting = state;
  report.businessDeliveries =
    2 +
    state.deliveries.filter((d) =>
      ["forwarded", "responded"].includes(d.status),
    ).length;
  save();
});
function privateReceipt() {
  requireThat(
    (statSync(ownershipPath).mode & 0o777) === 0o600,
    "Ticket ownership receipt must be private0600",
  );
  return JSON.parse(readFileSync(ownershipPath));
}
const onMutation = ({ socket, message, send, isLive }) => {
  try {
    verifyWindow();
    requireThat(
      armed &&
        unit &&
        location &&
        !held &&
        accounting.state.deliveries.length === 0 &&
        message.type === "Mutation" &&
        Array.isArray(message.args) &&
        message.args.length === 1 &&
        message.udfPath.replace(".js:", ":") ===
          "finishedGoods/scanning:confirmScanAssignment",
      "Only one armed assignment is allowed",
    );
    assignmentArgs(message.args[0], window, unit, location);
    held = accounting.hold(socket, {
      ...message,
      udfPath: "finishedGoods/scanning:confirmScanAssignment",
    });
    report.assignmentRequestSha256 = digest(JSON.stringify(message.args[0]));
    release = () => {
      verifyWindow();
      accounting.forward(held, send, () => armed && isLive());
    };
    save();
  } catch {
    accounting.refuse("Stage 2 mutation budget or exact payload refusal");
    armed = false;
    throw Error("Stage 2 mutation refused");
  }
};
const asset = `static/${window.buildId}/_buildManifest.js`;
const served = await fetch(`${base}/_next/${asset}`, {
  redirect: "error",
  signal: AbortSignal.timeout(5000),
});
requireThat(
  served.ok &&
    digest(Buffer.from(await served.arrayBuffer())) ===
      digest(readFileSync(`.next-build/${asset}`)),
  "Wrong served build",
);
try {
  await adapter.withSession(
    async ({ page, query, fixture }) => {
      verifyWindow();
      const ownership = privateReceipt();
      requireThat(
        ownership.ticketId &&
          ownership.persistedBeforeNavigation === true &&
          ownership.ticketSessionId === ownership.observedSessionId &&
          ownership.observedSessionId &&
          ownership.orgId === window.orgId &&
          fixture.warehouseId === window.warehouseId,
        "Exact ticket/session ownership not established",
      );
      await page.addInitScript(() => {
        window.__s2PackageHistory = [];
        const record = (method) =>
          window.__s2PackageHistory.push({
            method,
            href: location.pathname + location.search + location.hash,
            at: performance.now(),
          });
        for (const name of [
          "pushState",
          "replaceState",
          "back",
          "forward",
          "go",
        ]) {
          const original = history[name].bind(history);
          history[name] = (...args) => {
            record(name);
            return original(...args);
          };
        }
        addEventListener("popstate", () => record("popstate"));
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", () => errors.push("pageerror"));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push("console-error");
      });
      const q = async (path, args) => {
        const envelope = await query(path, {
          ...args,
          warehouseId: window.warehouseId,
        });
        requireThat(envelope.ok === true, "Public readback refused");
        return envelope.value;
      };
      const f = window.fixture;
      const product = await q("finishedGoods/workflow:getProduct", {
        productId: f.productId,
      });
      const batch = await q("finishedGoods/batches:getBatch", {
        batchId: f.batchId,
      });
      const pallet = await q("finishedGoods/workflow:getPallet", {
        palletId: f.unitId,
        includeMoveHistory: false,
      });
      const resolved = await q("finishedGoods/scanning:resolvePackageCode", {
        code: pallet.pallet.code,
      });
      unit = validateFixture(product, batch, pallet, resolved, window);
      location = validateLocation(
        await q("finishedGoods/scanning:resolveLocationCode", {
          code: window.target.code,
        }),
        window,
      );
      report.readbacksBefore = { product, batch, pallet, resolved, location };
      save();
      const origin = base + "/th/finished-goods?qa=s2-package-origin#stock";
      const task =
        base +
        "/en/finished-goods/packages/scan?qa=s2-package-completion#group";
      await page.goto(origin);
      await expect(page.locator("main h1")).toBeVisible();
      await page.goto(task);
      const button = (name) => page.getByRole("button", { name, exact: true });
      await page
        .getByRole("textbox", { name: "Package code", exact: true })
        .fill(unit.code);
      await button("Add package").click();
      await expect(
        page.getByText(`1. ${unit.code}`, { exact: true }),
      ).toBeVisible();
      await page
        .getByRole("textbox", { name: "Storage location code", exact: true })
        .fill(window.target.code);
      await button("Verify location").click();
      await expect(
        page.getByText("Location verified", { exact: true }).first(),
      ).toBeVisible();
      const sameSize = page.getByRole("checkbox", {
        name: "Packages are a similar size",
        exact: true,
      });
      await expect(sameSize).not.toBeChecked();
      await button("Review storage assignment").click();
      const dialog = page.getByRole("dialog", {
        name: "Confirm package storage",
        exact: true,
      });
      await dialog
        .getByRole("checkbox", {
          name: "I placed these packages at this location in the listed order.",
          exact: true,
        })
        .check();
      armed = true;
      await dialog
        .getByRole("button", { name: "Confirm stored", exact: true })
        .click();
      await expect.poll(() => Boolean(held)).toBe(true);
      const pendingUrl = page.url();
      await expect(
        dialog.getByRole("button", { name: "Confirm stored", exact: true }),
      ).toBeDisabled();
      await expect(
        dialog
          .locator('[data-slot="dialog-footer"]')
          .getByRole("button", { name: "Back to edit", exact: true }),
      ).toBeDisabled();
      await page.goBack();
      await expect(page).toHaveURL(pendingUrl);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeVisible();
      const close = dialog.locator('[data-slot="dialog-close"]');
      if (await close.count()) {
        if (!(await close.isDisabled())) await close.click();
        await expect(dialog).toBeVisible();
      }
      // Header is inert under the modal; never force through modal/disabled controls.
      const header = button("Back");
      if ((await header.isVisible()) && (await header.isEnabled())) {
        const inert = await header.evaluate((e) =>
          Boolean(e.closest('[inert],[aria-hidden="true"]')),
        );
        if (!inert) await header.click();
      }
      await expect(page).toHaveURL(pendingUrl);
      await expect(dialog).toBeVisible();
      requireThat(
        held.status === "held" && report.businessDeliveries === 2,
        "Assignment forwarded before pending assertions",
      );
      await page.screenshot({
        path: `${out}/pending.png`,
        animations: "disabled",
      });
      report.checks.push(
        "Actual assignment held; pending native Back/Escape/available Close protected; disabled actions retained",
      );
      save();
      release();
      await expect
        .poll(() => held.status, { timeout: 30000 })
        .toBe("responded");
      requireThat(
        held.response.success === true &&
          held.response.result?.ok === true &&
          held.response.result.value?.written === true &&
          held.response.result.value.replayed === false,
        "Assignment response not a new accepted write",
      );
      const assignmentId = held.response.result.value.documentId;
      await expect(
        page.getByRole("heading", { name: "Packages stored", exact: true }),
      ).toBeVisible();
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(task);
      const receipt = await q("finishedGoods/scanning:getScanAssignment", {
        assignmentId,
      });
      const stored = await q("finishedGoods/workflow:getPallet", {
        palletId: f.unitId,
        includeMoveHistory: false,
      });
      validateReceipt(
        receipt,
        stored,
        assignmentId,
        held.requestId,
        window,
        location.version,
      );
      const unavailable = await q("finishedGoods/scanning:resolvePackageCode", {
        code: unit.code,
      });
      requireThat(
        unavailable.ok === false &&
          unavailable.error.code === "UNIT_UNAVAILABLE",
        "Stored unit remains eligible",
      );
      report.readbacksAfter = { assignmentId, receipt, stored, unavailable };
      report.historyBeforeCompletionBack = await page.evaluate(
        () => window.__s2PackageHistory ?? [],
      );
      const retained = await page.evaluate(
        (id) =>
          Object.entries(localStorage)
            .filter(
              ([key, value]) =>
                key.includes("fg-package-assignment") && value.includes(id),
            )
            .map(([key]) => key),
        f.unitId,
      );
      requireThat(
        retained.length === 0,
        "Completed assignment draft still retained",
      );
      report.completedDraftAbsent = true;
      await page.screenshot({
        path: `${out}/completed.png`,
        animations: "disabled",
      });
      await page.goBack();
      await expect(page).toHaveURL(origin);
      await page.goForward();
      await expect(page).toHaveURL(task);
      await expect(
        page.getByText(`1. ${unit.code}`, { exact: true }),
      ).toHaveCount(0);
      await page.reload();
      await expect(button("Review storage assignment")).toBeDisabled();
      await expect(
        page.getByText(`1. ${unit.code}`, { exact: true }),
      ).toHaveCount(0);
      requireThat(
        report.businessDeliveries === 3 && errors.length === 0,
        "Delivery count or browser errors differ",
      );
      report.checks.push(
        "One real accepted assignment and exact readback; receipt consumed review; next Back exact TH origin; Forward/refresh no editable completed group",
      );
      armed = false;
      save();
    },
    {
      base,
      window,
      accounting,
      onMutation,
      ownershipReceiptPath: ownershipPath,
      authBudget: window.authBudget,
    },
  );
} catch {
  armed = false;
  report.failed = true;
  report.failure =
    "Bounded package runtime did not complete; inspect private adapter/accounting receipts. No automatic retry.";
  process.exitCode = 1;
} finally {
  armed = false;
  try {
    const receipt = privateReceipt();
    report.sessionCleanup = {
      ticketOwned: Boolean(receipt.ticketId),
      sessionOwned: receipt.ticketSessionId === receipt.observedSessionId,
      sessionRevoked: receipt.sessionRevocationReadback === true,
      ticketSettled:
        receipt.ticketRevocationReadback === true ||
        receipt.ticketConsumedReadback === true,
      contextsClosed: receipt.contextsClosed === true,
      browserClosed: receipt.browserClosed === true,
    };
    report.safeToRestore =
      accounting.safe() && Object.values(report.sessionCleanup).every(Boolean);
  } catch {
    report.safeToRestore = false;
    report.cleanupUncertainty =
      "Private ownership/revocation readback unavailable";
  }
  if (!report.safeToRestore) process.exitCode = 1;
  report.restoreVerified = false;
  save();
}
