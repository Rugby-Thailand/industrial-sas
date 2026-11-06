// One real, reversible label-only completion per lock slot. Never change geometry.
// The outbound write is held while pending Back/Close is checked, then released.
import { expect } from "@playwright/test";
import { makeFunctionReference } from "convex/server";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { buildEvidence } from "./build-evidence.mjs";
import { withLocalSession, base, fixture } from "./local-session.mjs";
const loop = process.argv[2] ?? "0";
const variant = process.argv[3];
if (!/^(th|en)-(mobile|desktop)$/.test(variant ?? ""))
  throw Error("Pass one locale-viewport variant");
const [locale, viewport] = variant.split("-");
const theme = locale === "th" ? "light" : "dark";
const dir = `output/ui-loop/s4/loop-${loop}`;
const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"));
function t(key, values = {}) {
  let text = key
    .split(".")
    .reduce((value, part) => value[part], messages.StorageLayouts);
  for (const [name, value] of Object.entries(values))
    text = text.replace(`{${name}}`, value);
  return text;
}
const build = buildEvidence(dir);
const report = {
  build,
  variant,
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  checks: [],
  cleanup: "not-needed",
  limits: [
    "Admin persona only",
    "Chromium emulation, not physical keyboard or field hardware",
    "Label restored; legitimate write revisions and audit metadata advance",
  ],
};
const check = (name) => report.checks.push({ name, passed: true });
await withLocalSession(
  async ({ browser, storageState, convex, refreshAuth }) => {
    const query = makeFunctionReference(
      "storageLayouts/catalogue:getStorageBuilding",
    );
    const mutation = makeFunctionReference(
      "storageLayouts/zones:updateStorageZone",
    );
    const read = async () => {
      await refreshAuth();
      const result = await convex.query(query, {
        warehouseId: fixture.warehouseId,
        buildingId: fixture.buildingId,
      });
      if (!result.ok || !result.value.building)
        throw Error("Fixture building unavailable");
      const zone = result.value.floors
        .flatMap((f) => f.storageZones)
        .find((z) => z.zoneId === fixture.stage4.unoccupiedZoneId);
      if (!zone || zone.placements.length || zone.positions.length)
        throw Error("Expected discovered unoccupied exact spot");
      return zone;
    };
    const before = await read();
    const shape = (z) =>
      JSON.stringify(
        Object.fromEntries(
          [
            "zoneId",
            "locationId",
            "code",
            "mode",
            "baseElevationMm",
            "xMm",
            "yMm",
            "widthMm",
            "depthMm",
            "maxStackHeightMm",
            "positions",
            "placements",
            "locationOnlyPlacements",
          ].map((key) => [key, z[key]]),
        ),
      );
    const marker = `${before.label} · S4 ${randomUUID().slice(0, 8)}`;
    const context = await browser.newContext({
      storageState,
      viewport:
        viewport === "mobile"
          ? { width: 390, height: 844 }
          : { width: 1440, height: 900 },
      colorScheme: theme,
      locale: locale === "th" ? "th-TH" : "en-US",
      timezoneId: "Asia/Bangkok",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (message) => {
      if (message.type() === "error")
        errors.push(message.text().slice(0, 1000));
    });
    let held,
      sent = false,
      attempted = 0;
    await page.routeWebSocket(/127\.0\.0\.1:\d+\/api\//, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((message) => {
        let value;
        try {
          value = JSON.parse(message);
        } catch {
          server.send(message);
          return;
        }
        if (
          value.type === "Mutation" &&
          value.udfPath.replace(".js:", ":") ===
            "storageLayouts/zones:updateStorageZone"
        ) {
          attempted++;
          if (held) {
            report.protocolError = "Unexpected repeated write while pending";
            return;
          }
          held = () => {
            sent = true;
            server.send(message);
          };
        } else server.send(message);
      });
      server.onMessage((message) => ws.send(message));
    });
    try {
      const origin = `${base}/${locale}/master-data/storage-layouts?s4-write-origin=1#catalogue`;
      const building = `/${locale}/master-data/storage-layouts/${fixture.buildingId}`;
      await page.goto(origin);
      await page.locator(`main a[href="${building}"]`).first().click();
      await page.locator("[data-workspace-toolbar]").waitFor();
      await page
        .getByRole("button", {
          name: t("editFloor", { floor: 1 }),
          exact: true,
        })
        .click();
      await page
        .getByRole("button", { name: t("workspace.list"), exact: true })
        .click();
      await page
        .locator(`button[aria-label*="${fixture.stage4.unoccupiedZoneCode}"]`)
        .first()
        .click();
      await page
        .getByRole("button", {
          name: t("editStorageZone", { label: before.label }),
          exact: true,
        })
        .click();
      const input = page.locator("#new-storage-zone-label");
      await input.fill(marker);
      await page
        .getByRole("dialog")
        .getByRole("button", { name: t("saveStorageZoneChanges"), exact: true })
        .click();
      await expect.poll(() => attempted).toBe(1);
      const updating = page
        .getByRole("dialog")
        .getByRole("button", { name: t("updating"), exact: true });
      await expect(updating).toBeDisabled();
      check(
        "The real outgoing zone update is held, with a disabled pending action",
      );
      await page.goBack().catch(() => {});
      await expect(input).toHaveValue(marker);
      await expect(updating).toBeDisabled();
      check("Native Back preserves the pending editor and submitted label");
      await page
        .getByRole("button", { name: t("closeDialog"), exact: true })
        .click();
      await expect(input).toHaveValue(marker);
      await expect(updating).toBeDisabled();
      check("Explicit Close preserves the pending write");
      held();
      await expect
        .poll(async () => (await read()).label, { timeout: 30000 })
        .toBe(marker);
      await expect(input).toHaveCount(0);
      expect(shape(await read())).toBe(shape(before));
      check(
        "Released write saves the label and closes its live dialog owner without geometry changes",
      );
      await page.goBack().catch(() => {});
      await expect
        .poll(() => new URL(page.url()).searchParams.get("editing"))
        .toBeNull();
      check(
        "The next Back closes floor editing, without reopening the completed spot editor",
      );
      await page.goBack().catch(() => {});
      await expect(page).toHaveURL(origin);
      expect(errors).toEqual([]);
      check(
        "The following Back restores the actual locale/query/hash origin without runtime errors",
      );
    } catch (error) {
      report.error = String(error.message).slice(0, 1800);
      await page
        .screenshot({ path: `${dir}/write-failed-${variant}.png` })
        .catch(() => {});
    } finally {
      // Closing the socket prevents an unsent held command from escaping later.
      await context.close();
      if (sent) {
        report.cleanup = "required";
        try {
          await expect
            .poll(async () => (await read()).label, { timeout: 30000 })
            .toBe(marker);
          const latest = await read();
          if (shape(latest) !== shape(before))
            throw Error(
              "Geometry changed unexpectedly; refusing a broad restore",
            );
          const result = await convex.mutation(mutation, {
            warehouseId: fixture.warehouseId,
            zoneId: before.zoneId,
            requestId: `s4-cleanup-${randomUUID()}`,
            expectedRevision: latest.revision,
            label: before.label,
            storageCondition: before.storageCondition ?? "",
            xMm: before.xMm,
            yMm: before.yMm,
            widthMm: before.widthMm,
            depthMm: before.depthMm,
            maxStackHeightMm: before.maxStackHeightMm,
            mode: before.mode,
            ...(before.mode === "PLATFORM"
              ? { baseElevationMm: before.baseElevationMm }
              : {}),
          });
          if (!result.ok || !result.value.written)
            throw Error("Cleanup mutation refused");
          const restored = await read();
          expect(restored.label).toBe(before.label);
          expect(restored.storageCondition ?? "").toBe(
            before.storageCondition ?? "",
          );
          expect(shape(restored)).toBe(shape(before));
          report.cleanup = "verified-restored";
        } catch (error) {
          report.cleanupError = String(error.message).slice(0, 1800);
        }
      }
      report.attempted = attempted;
      report.sent = sent;
    }
  },
);
report.buildUnchanged =
  JSON.stringify(buildEvidence(dir)) === JSON.stringify(build);
writeFileSync(
  `${dir}/runtime-write-${variant}.json`,
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report, null, 2));
if (
  report.error ||
  report.cleanupError ||
  report.protocolError ||
  !report.buildUnchanged
)
  process.exitCode = 1;
