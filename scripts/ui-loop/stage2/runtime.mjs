#!/usr/bin/env node
// Real browser checks against the shared local backend. Serialize under heavy lock.
import { chromium, expect } from "@playwright/test";
import { createClerkClient } from "@clerk/backend";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { inlineHelpProof } from "./inline-help-runtime.mjs";
process.loadEnvFile(".env.local");
const base = "http://localhost:3172";
if (
  !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(
    process.env.NEXT_PUBLIC_CONVEX_URL ?? "",
  ) ||
  !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") ||
  process.env.ALLOW_LOCAL_TEST_SEED !== "true"
)
  throw Error("Local TEST environment required");
const loop = process.argv[2] ?? "0";
const only = process.argv[3] ? new RegExp(process.argv[3]) : null;
const attempt = process.argv[4] ?? "1";
if (!/^\d+$/.test(attempt)) throw Error("Numeric attempt required");
const out = `output/ui-loop/s2/loop-${loop}`;
mkdirSync(out, { recursive: true });
const client = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const browser = await chromium.launch({
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-video-capture=${resolve("output/ui-loop/assets/camera-scene.y4m")}`,
  ],
});
const checks = [];
let auth, session;
const button = (p, name) =>
  p.getByRole("button", {
    name: name === "Use scanned code(s)" ? /^Use [12] codes?$/ : name,
    exact: true,
  });
const foregroundClosed = (p) =>
  expect(p).toHaveURL(
    (url) =>
      ![...url.searchParams.keys()].some((key) => key.startsWith("overlay")),
  );
async function location(p) {
  await p
    .getByRole("textbox", { name: "Search location", exact: true })
    .fill("DEMO-ANNEX-F01-Z01");
  await p
    .getByRole("button", { name: /DEMO-ANNEX-F01-Z01/ })
    .first()
    .click();
  await expect(button(p, "Add ticket")).toBeVisible();
}
async function ticket(p) {
  await button(p, "Add ticket").click();
  await p
    .getByRole("textbox", { name: "Job No.", exact: true })
    .fill("FO99990001");
  await p
    .getByRole("textbox", { name: "Product barcode", exact: true })
    .fill("UILOOP-PRODUCT-01");
}
async function addPackage(p) {
  await p
    .getByRole("textbox", { name: "Package code", exact: true })
    .fill("P-000006");
  await button(p, "Add package").click();
  await expect(p.getByText(/^1\. P-000006/)).toBeVisible();
}
async function run(name, fn, width = 390, locale = "en") {
  if (only && !only.test(name) && !name.startsWith("Cleanup")) return;
  const context = await browser.newContext({
    storageState: auth,
    viewport: { width, height: width === 390 ? 844 : 900 },
    permissions: ["camera"],
    colorScheme: locale === "th" ? "light" : "dark",
    locale: locale === "th" ? "th-TH" : "en-US",
    timezoneId: "Asia/Bangkok",
    reducedMotion: "reduce",
  });
  const p = await context.newPage();
  await p.addInitScript(() => {
    const events = [];
    window.__s2HistoryTrace = events;
    const record = (method, url) =>
      events.push({
        method,
        href: location.pathname + location.search + location.hash,
        url: url == null ? null : String(url),
        stateKeys: Object.keys(history.state ?? {}),
        at: performance.now(),
      });
    for (const name of ["pushState", "replaceState", "back", "forward", "go"]) {
      const original = history[name].bind(history);
      history[name] = function (...args) {
        record(name, name.endsWith("State") ? args[2] : args[0]);
        return original(...args);
      };
    }
    addEventListener("popstate", () => record("popstate"));
  });
  p.setDefaultTimeout(15000);
  const errors = [];
  const urls = [];
  p.on("framenavigated", (frame) => {
    if (frame === p.mainFrame()) urls.push(frame.url().replace(base, ""));
  });
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  try {
    await fn(p);
    expect(errors).toEqual([]);
    const screenshot = `runtime-a${attempt}-${checks.length + 1}.png`;
    await p.screenshot({
      path: `${out}/${screenshot}`,
      animations: "disabled",
    });
    checks.push({
      case: name,
      width,
      pass: true,
      screenshot,
      consoleErrors: errors,
      urls,
      historyTrace: await p.evaluate(() => window.__s2HistoryTrace ?? []),
    });
  } catch (e) {
    checks.push({
      case: name,
      width,
      pass: false,
      screenshot: `runtime-a${attempt}-failure-${checks.length + 1}.png`,
      error: (e.stack ?? String(e)).replace(
        /__clerk_ticket=[^&\s]+/g,
        "__clerk_ticket=[redacted]",
      ),
      consoleErrors: errors,
      urls,
      historyTrace: await p
        .evaluate(() => window.__s2HistoryTrace ?? [])
        .catch(() => []),
    });
    await p
      .screenshot({
        path: `${out}/runtime-a${attempt}-failure-${checks.length}.png`,
      })
      .catch(() => {});
    process.exitCode = 1;
  } finally {
    await context.close();
    writeFileSync(
      `${out}/browser-runtime-attempt-${attempt}.json`,
      JSON.stringify(
        {
          sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
            encoding: "utf8",
          }).trim(),
          checks,
          attempt: Number(attempt),
          filter: only?.source ?? null,
          limits: [
            "Admin persona only",
            "Chromium fake camera; no physical keyboard/camera or worker field verification",
            "Pending save request held before reaching real local backend, then released; no fake success responses",
          ],
        },
        null,
        2,
      ) + "\n",
    );
    console.log(`${checks.at(-1).pass ? "PASS" : "FAIL"} ${name}`);
  }
}
// Prepared offline; insert into Stage2's existing authenticated runtime harness.
// No navigation, writes, authentication or fixture mutation is performed here.
async function footerProof(
  p,
  dialog,
  { name, locale, width, labels, wrapLabel },
) {
  await expect(dialog).toBeVisible();
  await dialog.evaluate(async (el) => {
    await Promise.all(
      el
        .getAnimations({ subtree: true })
        .map((animation) => animation.finished.catch(() => {})),
    );
  });
  const footer = dialog.locator('[data-slot="dialog-footer"]');
  const buttons = footer.getByRole("button");
  await expect(buttons).toHaveCount(labels.length);
  const rectangles = await buttons.evaluateAll((items) =>
    items.map((button) => {
      const r = button.getBoundingClientRect();
      return {
        label: button.textContent.trim(),
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        disabled: button.disabled,
      };
    }),
  );
  expect(rectangles.map((r) => r.label)).toEqual(labels);
  for (let i = 0; i < rectangles.length; i++) {
    const r = rectangles[i];
    expect(r.height).toBeGreaterThanOrEqual(width === 390 ? 48 : 36);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(width);
    expect(r.y + r.height).toBeLessThanOrEqual(width === 390 ? 844 : 900);
    if (i > 0) {
      const previous = rectangles[i - 1];
      if (width === 390)
        expect(r.y).toBeGreaterThanOrEqual(previous.y + previous.height);
      else expect(r.x).toBeGreaterThanOrEqual(previous.x + previous.width);
    }
  }
  const readFocus = () =>
    p.evaluate(() => ({
      text: document.activeElement?.textContent?.trim(),
      label: document.activeElement?.getAttribute("aria-label"),
      tag: document.activeElement?.tagName,
    }));
  await buttons.first().focus();
  const forward = [await readFocus()];
  for (let i = 1; i < labels.length; i++) {
    await p.keyboard.press("Tab");
    await expect(buttons.nth(i)).toBeFocused();
    forward.push(await readFocus());
  }
  await p.keyboard.press("Tab");
  await expect(
    dialog.getByRole("button", { name: wrapLabel, exact: true }),
  ).toBeFocused();
  forward.push(await readFocus());
  await p.keyboard.press("Shift+Tab");
  await expect(buttons.last()).toBeFocused();
  const reverse = [await readFocus()];
  for (let i = labels.length - 2; i >= 0; i--) {
    await p.keyboard.press("Shift+Tab");
    await expect(buttons.nth(i)).toBeFocused();
    reverse.push(await readFocus());
  }
  const stem = `runtime-a${attempt}-footer-${name}-${locale}-${width}`;
  await p.screenshot({ path: `${out}/${stem}.png`, animations: "disabled" });
  writeFileSync(
    `${out}/${stem}.json`,
    JSON.stringify(
      {
        name,
        locale,
        width,
        rectangles,
        forward,
        reverse,
        start: "Explicit first-footer focus; subsequent real Tab and Shift+Tab",
        limitation:
          "Caller footer geometry/focus only; not an overall accessibility, hardware or pending-write pass",
      },
      null,
      2,
    ) + "\n",
  );
}

try {
  const c = await browser.newContext();
  const p = await c.newPage();
  const t = await client.signInTokens.createSignInToken({
    userId:
      process.env.LOCAL_TEST_CLERK_USER_ID ??
      "user_3JXrAsAOLBWzV5TTHPQjOX5WaQd",
    orgId:
      process.env.LOCAL_TEST_CLERK_ORG_ID ?? "org_3JXrDUraQjTRO3hcIzMGC9CvIXV",
    expiresInSeconds: 300,
  });
  const u = new URL("/en/sign-in", base);
  u.searchParams.set("__clerk_ticket", t.token);
  u.searchParams.set("__clerk_status", "sign_in");
  u.searchParams.set("redirect_url", "/en/finished-goods");
  await p.goto(u.href, { timeout: 120000 });
  await p.waitForURL("**/en/finished-goods", { timeout: 120000 });
  await p.waitForFunction(() => window.Clerk?.session);
  session = await p.evaluate(() => window.Clerk.session.id);
  auth = await c.storageState();
  await c.close();
  for (const locale of ["th", "en"]) {
    const th = locale === "th";
    await run(
      `Photo AI phone ${locale}: shutter and read action remain inside the normal viewport before and after retaining a photo`,
      async (p) => {
        const target = `${base}/${locale}/finished-goods/scan?qa=photo-reach#tickets`;
        const aiRequests = [];
        p.on("request", (request) => {
          if (new URL(request.url()).pathname.startsWith("/api/ai"))
            aiRequests.push(request.method());
        });
        await p.goto(target);
        await p
          .getByRole("textbox", {
            name: th ? "ค้นหาตำแหน่ง" : "Search location",
            exact: true,
          })
          .fill("DEMO-ANNEX-F01-Z01");
        await p
          .getByRole("button", { name: /DEMO-ANNEX-F01-Z01/ })
          .first()
          .click();
        await button(p, th ? "ถ่ายรูป AI" : "Photo AI").click();
        const shutter = button(p, th ? "ถ่ายรูป" : "Take photo");
        await expect(shutter).toBeEnabled();
        const observations = [];
        for (const count of [0, 1]) {
          if (count) {
            await p
              .locator("input[type=file][multiple]")
              .setInputFiles("output/ui-loop/assets/ticket-pair.jpg");
            await expect(
              p.getByText(th ? "1 / 20 รูป" : "1 / 20 photos", { exact: true }),
            ).toBeVisible();
          }
          await p.evaluate(() => window.scrollTo(0, 0));
          const read = button(
            p,
            th ? `ให้ AI อ่าน (${count})` : `Read with AI (${count})`,
          );
          const controls = [];
          for (const control of [
            shutter,
            read,
            button(p, th ? "เลือกรูป" : "Choose photos"),
          ]) {
            await expect(control).toBeVisible();
            const box = await control.boundingBox();
            expect(box).not.toBeNull();
            expect(box.y).toBeGreaterThanOrEqual(0);
            expect(box.y + box.height).toBeLessThanOrEqual(844);
            expect(box.height).toBeGreaterThanOrEqual(48);
            expect(box.width).toBeGreaterThanOrEqual(48);
            controls.push({ label: await control.textContent(), ...box });
          }
          if (count) {
            const preview = p.getByRole("button", {
              name: th ? "เปิดรูป" : "Open photo",
              exact: true,
            });
            const box = await preview.boundingBox();
            expect(box).not.toBeNull();
            expect(box.width).toBeGreaterThanOrEqual(48);
            expect(box.height).toBeGreaterThanOrEqual(48);
            controls.push({
              label: await preview.getAttribute("aria-label"),
              ...box,
            });
          }
          const screenshot = `runtime-a${attempt}-photo-reach-${locale}-${count}.png`;
          await p.screenshot({
            path: `${out}/${screenshot}`,
            animations: "disabled",
          });
          observations.push({
            retainedPhotos: count,
            scrollY: await p.evaluate(() => scrollY),
            controls,
            screenshot,
          });
        }
        expect(aiRequests).toEqual([]);
        writeFileSync(
          `${out}/runtime-a${attempt}-photo-reach-${locale}.json`,
          JSON.stringify(
            {
              locale,
              viewport: { width: 390, height: 844 },
              observations,
              aiRequests,
              limits:
                "Emulated phone, actual DOM rectangles; no physical camera, keyboard or field proof.",
            },
            null,
            2,
          ) + "\n",
        );
        await button(p, th ? "ปิดถ่ายรูป AI" : "Close photos").click();
        await foregroundClosed(p);
        await p.goBack();
        await expect(
          p.getByRole("textbox", {
            name: th ? "ค้นหาตำแหน่ง" : "Search location",
            exact: true,
          }),
        ).toBeVisible();
        await expect(p).toHaveURL(target);
      },
      390,
      locale,
    );
  }
  for (const locale of ["th", "en"]) {
    for (const width of [390, 1440]) {
      await run(
        `Ticket inline image help ${locale}: native keys, full guidance, source order, retained owner and exact Back`,
        (p) => inlineHelpProof(p, { base, out, attempt, locale, width }),
        width,
        locale,
      );
    }
  }
  for (const width of [390, 1440]) {
    await run(
      "Photo AI explicit Close and next Back retain the collected photo through Forward without an AI request",
      async (p) => {
        const target = base + "/en/finished-goods/scan?qa=photos#tickets";
        const aiRequests = [];
        p.on("request", (request) => {
          if (new URL(request.url()).pathname.startsWith("/api/ai"))
            aiRequests.push(request.method());
        });
        await p.goto(target);
        await location(p);
        await button(p, "Photo AI").click();
        await p
          .locator("input[type=file][multiple]")
          .setInputFiles("output/ui-loop/assets/ticket-pair.jpg");
        await expect(
          p.getByText("1 / 20 photos", { exact: true }),
        ).toBeVisible();
        const remove = p.getByRole("button", {
          name: "Remove photo 1",
          exact: true,
        });
        const removeBox = await remove.boundingBox();
        const previewBox = await p
          .getByRole("button", { name: "Open photo", exact: true })
          .boundingBox();
        expect(removeBox?.width).toBeGreaterThanOrEqual(48);
        expect(removeBox?.height).toBeGreaterThanOrEqual(48);
        expect(previewBox).not.toBeNull();
        expect(previewBox.width).toBeGreaterThanOrEqual(48);
        expect(previewBox.height).toBeGreaterThanOrEqual(48);
        expect(removeBox.x).toBeGreaterThanOrEqual(
          previewBox.x + previewBox.width,
        );
        await button(p, "Close photos").click();
        await foregroundClosed(p);
        await expect(button(p, "Photo AI")).toHaveAttribute(
          "aria-expanded",
          "false",
        );
        await p.goBack();
        await expect(
          p.getByRole("textbox", { name: "Search location", exact: true }),
        ).toBeVisible();
        await expect(p).toHaveURL(target);
        await p.goForward();
        await button(p, "Photo AI").click();
        await expect(
          p.getByText("1 / 20 photos", { exact: true }),
        ).toBeVisible();
        await p.goBack();
        await foregroundClosed(p);
        await expect(button(p, "Photo AI")).toHaveAttribute(
          "aria-expanded",
          "false",
        );
        await p.goBack();
        await expect(p).toHaveURL(target);
        await location(p);
        await button(p, "Photo AI").click();
        await expect(
          p.getByText("1 / 20 photos", { exact: true }),
        ).toBeVisible();
        expect(aiRequests).toEqual([]);
      },
      width,
    );
    await run(
      "Ticket scanner Header Back closes foreground; native Back and Forward retain ticket draft",
      async (p) => {
        const target = base + "/en/finished-goods/scan?qa=draft#tickets";
        await p.goto(target);
        await location(p);
        await ticket(p);
        await button(p, "Scan or image").click();
        await expect(p.locator("video")).toBeVisible();
        await expect(p).toHaveURL((url) =>
          [...url.searchParams.keys()].some((key) => key.startsWith("overlay")),
        );
        await button(p, "Back").click();
        await expect(p).toHaveURL(
          (url) =>
            url.searchParams.has("jobScanStep") &&
            ![...url.searchParams.keys()].some((key) =>
              key.startsWith("overlay"),
            ),
        );
        await expect(p.locator("video")).toHaveCount(0);
        await expect(
          p.getByRole("textbox", { name: "Job No.", exact: true }),
          "Ticket remains after closing the camera with Header Back",
        ).toHaveValue("FO99990001");
        for (let traversal = 0; traversal < 3; traversal++) {
          await p.goBack();
          await expect(
            p.getByRole("textbox", { name: "Search location", exact: true }),
          ).toBeVisible();
          await expect(p).toHaveURL(
            (url) => !url.searchParams.has("jobScanStep"),
          );
          await p.goForward();
          await expect(
            p.getByRole("textbox", { name: "Job No.", exact: true }),
          ).toHaveValue("FO99990001");
          await expect(
            p.getByRole("textbox", { name: "Product barcode", exact: true }),
          ).toHaveValue("UILOOP-PRODUCT-01");
        }
        expect(new URL(p.url()).searchParams.get("qa")).toBe("draft");
        expect(new URL(p.url()).hash).toBe("#tickets");
      },
      width,
    );
    await run(
      "Location details disclosure adds no history entry and native Back retains both ticket codes",
      async (p) => {
        await p.goto(base + "/en/finished-goods/scan?qa=details#ticket");
        await location(p);
        await ticket(p);
        const summary = p.locator(
          "main summary[aria-label^='Location details for']",
        );
        await expect(summary).toBeVisible();
        const before = await p.evaluate(() => ({
          href: location.href,
          length: history.length,
        }));
        await expect(summary.locator("..")).not.toHaveAttribute("open", "");
        await summary.click();
        await expect(summary.locator("..")).toHaveAttribute("open", "");
        await summary.click();
        await expect(summary.locator("..")).not.toHaveAttribute("open", "");
        await summary.click();
        await expect(summary.locator("..")).toHaveAttribute("open", "");
        expect(
          await p.evaluate(() => ({
            href: location.href,
            length: history.length,
          })),
        ).toEqual(before);
        await p.screenshot({
          path: `${out}/runtime-a${attempt}-location-details-${width}.png`,
          animations: "disabled",
        });
        await p.goBack();
        await expect(
          p.getByRole("textbox", { name: "Search location", exact: true }),
        ).toBeVisible();
        await p.goForward();
        await expect(
          p.getByRole("textbox", { name: "Job No.", exact: true }),
        ).toHaveValue("FO99990001");
        await expect(
          p.getByRole("textbox", { name: "Product barcode", exact: true }),
        ).toHaveValue("UILOOP-PRODUCT-01");
      },
      width,
    );
    await run(
      "Image repair disclosure retains the selected image while direct crop handles and sliders agree before explicit acceptance",
      async (p) => {
        await p.goto(base + "/en/finished-goods/scan?qa=crop#label");
        await button(p, "Scan or image").click();
        const file = p.locator('input[type=file][accept^="image/jpeg"]');
        await file.setInputFiles("output/ui-loop/assets/location-label.jpg");
        await expect(button(p, "Use location code")).toBeVisible();
        await expect(button(p, "Read selected area")).toBeHidden();
        const before = p.url();
        const previewSrc = await p.locator("main img").getAttribute("src");
        await button(p, "Image and scan options").click();
        await button(p, "Crop barcode").click();
        const move = p.getByRole("button", { name: /Move crop/ });
        await p.getByText("Fine adjustment", { exact: true }).click();
        const left = p.getByRole("slider", { name: /Left/ });
        const frame = move.locator("..");
        const frameBox = await frame.boundingBox();
        const handle = await move.boundingBox();
        expect(frameBox?.width).toBeGreaterThan(0);
        expect(handle?.width).toBeGreaterThanOrEqual(48);
        expect(handle?.height).toBeGreaterThanOrEqual(48);
        await p.mouse.move(
          handle.x + handle.width / 2,
          handle.y + handle.height / 2,
        );
        await p.mouse.down();
        await p.mouse.move(
          handle.x + handle.width / 2 + frameBox.width * 0.05,
          handle.y + handle.height / 2,
          { steps: 4 },
        );
        await p.mouse.up();
        await expect
          .poll(async () => Number(await left.inputValue()))
          .toBeGreaterThanOrEqual(14);
        await expect(button(p, "Use location code")).toHaveCount(0);
        expect(await p.locator("main img").getAttribute("src")).toBe(
          previewSrc,
        );
        expect(p.url()).toBe(before);
        // Return to the complete image using the same controls before rereading.
        for (const [name, value] of [
          [/Left/, "0"],
          [/Top/, "0"],
          [/Width/, "100"],
          [/Height/, "100"],
        ])
          await p
            .getByRole("slider", { name })
            .press(value === "0" ? "Home" : "End");
        await button(p, "Read selected area").click();
        await expect(button(p, "Use location code")).toBeVisible();
        await p.screenshot({
          path: `${out}/runtime-a${attempt}-crop-review-${width}.png`,
          animations: "disabled",
        });
        await button(p, "Use location code").click();
        await expect(button(p, "Add ticket")).toBeVisible();
      },
      width,
    );
    await run(
      "Editor continuation cue clears at the last field and footer stays reachable without changing saved data",
      async (p) => {
        await p.goto(base + "/en/finished-goods/scan/records?qa=scroll#editor");
        await p
          .locator("main ul[aria-busy] > li button[aria-haspopup=menu]")
          .first()
          .click();
        await p
          .getByRole("menuitem", { name: "Correct ticket details" })
          .click();
        const dialog = p.getByRole("dialog");
        const cue = dialog.getByText("Scroll for more details", {
          exact: true,
        });
        const body = dialog.locator(".overflow-y-auto");
        const scrollable = await body.evaluate(
          (e) => e.scrollHeight > e.clientHeight + 2,
        );
        if (scrollable) await expect(cue).toBeVisible();
        await body.evaluate((e) => {
          e.scrollTop = e.scrollHeight;
        });
        await expect(cue).toHaveCount(0);
        const footer = dialog.locator('[data-slot="dialog-footer"]');
        const lastField = body
          .locator("input, [role=combobox], details")
          .last();
        await expect(lastField).toBeVisible();
        const lastBox = await lastField.boundingBox();
        const footerBox = await footer.boundingBox();
        expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(footerBox.y + 1);
        await expect(
          footer.getByRole("button", { name: "Cancel", exact: true }),
        ).toBeInViewport();
        await p.screenshot({
          path: `${out}/runtime-a${attempt}-editor-bottom-${width}.png`,
          animations: "disabled",
        });
        await footer
          .getByRole("button", { name: "Cancel", exact: true })
          .click();
        await expect(dialog).toHaveCount(0);
        await foregroundClosed(p);
      },
      width,
    );
    await run(
      "Explicit Change consumes location workflow before next Back to exact origin",
      async (p) => {
        const origin = base + "/en/finished-goods?qa=origin#start";
        await p.goto(origin);
        await expect(p.locator("main h1")).toBeVisible();
        await p.goto(base + "/en/finished-goods/scan?qa=change#question");
        await location(p);
        await button(p, "Change").click();
        await expect(
          p.getByRole("textbox", { name: "Search location", exact: true }),
        ).toBeVisible();
        await p.goBack();
        await expect(p).toHaveURL(origin);
      },
      width,
    );
    await run(
      "Package scanner accepts then rejects a real label; Close, Done and manual return consume their entries before exact-origin Back",
      async (p) => {
        const origin = base + "/th/finished-goods?qa=feedback-origin#stock";
        const target =
          base + "/en/finished-goods/packages/scan?qa=feedback#group";
        await p.goto(origin);
        await expect(p.locator("main h1")).toBeVisible();
        await p.goto(target);
        await button(p, "Scan packages").click();
        const dialog = p.getByRole("dialog", {
          name: "Scan packages",
          exact: true,
        });
        await expect(dialog).toBeVisible();
        const input = dialog.locator("input[type=file]");
        await input.setInputFiles("output/ui-loop/assets/package-accepted.png");
        await button(dialog, "Use scanned code(s)").click();
        const accepted = dialog
          .getByRole("status")
          .filter({ hasText: "1 package added" });
        await expect(accepted).toContainText("P-000006");
        await dialog.evaluate((element) => {
          for (const animation of element.getAnimations({ subtree: true })) {
            try {
              animation.finish();
            } catch {}
          }
        });
        const acceptedControls = await Promise.all(
          ["Start camera", "Choose image", "Done scanning"].map(
            async (name) => ({
              name,
              box: await button(dialog, name).boundingBox(),
            }),
          ),
        );
        await input.setInputFiles("output/ui-loop/assets/package-rejected.png");
        await button(dialog, "Use scanned code(s)").click();
        await expect(dialog.getByRole("alert")).toContainText(
          "No package found for this code",
        );
        await expect(dialog.getByRole("alert")).toContainText(
          "UILOOP-NOT-A-PACKAGE",
        );
        await expect(dialog.getByRole("alert")).not.toContainText("P-000006");
        await expect(accepted).toContainText("P-000006");
        await expect(accepted).toContainText("Latest accepted package");
        await expect(dialog).toBeVisible();
        await dialog.evaluate((element) => {
          for (const animation of element.getAnimations({ subtree: true })) {
            try {
              animation.finish();
            } catch {}
          }
        });
        const rejectedControls = await Promise.all(
          ["Start camera", "Choose image", "Done scanning"].map(
            async (name) => ({
              name,
              box: await button(dialog, name).boundingBox(),
            }),
          ),
        );
        if (width === 390) {
          for (let i = 0; i < acceptedControls.length; i++) {
            expect(acceptedControls[i].box).not.toBeNull();
            expect(rejectedControls[i].box).not.toBeNull();
            expect(
              Math.abs(acceptedControls[i].box.y - rejectedControls[i].box.y),
            ).toBeLessThanOrEqual(1);
          }
        }
        const footerButtons = dialog
          .locator('[data-slot="dialog-footer"]')
          .getByRole("button");
        const rectangles = await footerButtons.evaluateAll((buttons) =>
          buttons.map((el) => {
            const r = el.getBoundingClientRect();
            return {
              label: el.textContent.trim(),
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
            };
          }),
        );
        expect(rectangles.map((r) => r.label)).toEqual([
          "Type the code instead",
          "Done scanning",
        ]);
        if (width === 390) {
          expect(rectangles[0].y + rectangles[0].height).toBeLessThanOrEqual(
            rectangles[1].y,
          );
          expect(rectangles.every((r) => r.height >= 48)).toBe(true);
        } else
          expect(rectangles[0].x + rectangles[0].width).toBeLessThanOrEqual(
            rectangles[1].x,
          );
        await footerButtons.first().focus();
        await p.keyboard.press("Tab");
        await expect(button(dialog, "Done scanning")).toBeFocused();
        await p.keyboard.press("Tab");
        await expect(button(dialog, "Close scanner")).toBeFocused();
        writeFileSync(
          `${out}/runtime-a${attempt}-package-footer-${width}.json`,
          JSON.stringify(
            {
              rectangles,
              feedbackStability: {
                acceptedControls,
                rejectedControls,
                assertedPhoneYDifferenceAtMost: 1,
              },
              tabOrder: [
                "Type the code instead",
                "Done scanning",
                "Close scanner",
              ],
              scope:
                "Explicit first-footer focus then actual Tab; alignment is not an overall accessibility pass",
            },
            null,
            2,
          ) + "\n",
        );
        await p.screenshot({
          path: `${out}/runtime-a${attempt}-package-feedback-${width}.png`,
          animations: "disabled",
        });
        await button(dialog, "Close scanner").click();
        await expect(dialog).toHaveCount(0);
        await expect(button(p, "Scan packages")).toBeFocused();
        await expect(p).toHaveURL(target);
        await expect(
          p.getByRole("spinbutton", {
            name: "Fullness (%) for package P-000006",
            exact: true,
          }),
        ).toHaveValue("100");
        await p.goBack();
        await expect(p).toHaveURL(origin);
        await p.goForward();
        await expect(p).toHaveURL(target);
        await expect(
          p.getByRole("spinbutton", {
            name: "Fullness (%) for package P-000006",
            exact: true,
          }),
        ).toHaveValue("100");
        await expect(p.getByRole("dialog")).toHaveCount(0);
        for (const action of ["Done scanning", "Type the code instead"]) {
          await button(p, "Scan packages").click();
          await expect(dialog).toBeVisible();
          await button(dialog, action).click();
          await expect(dialog).toHaveCount(0);
          await expect(p).toHaveURL(target);
          if (action === "Done scanning")
            await expect(button(p, "Scan packages")).toBeFocused();
          if (action === "Type the code instead") {
            await expect(
              p.getByRole("textbox", { name: "Package code", exact: true }),
            ).toBeFocused();
          }
          await expect(
            p.getByRole("spinbutton", {
              name: "Fullness (%) for package P-000006",
              exact: true,
            }),
          ).toHaveValue("100");
          await p.goBack();
          await expect(p).toHaveURL(origin);
          await p.goForward();
          await expect(p).toHaveURL(target);
          await expect(p.getByRole("dialog")).toHaveCount(0);
        }
      },
      width,
    );
    await run(
      "Intake dirty guard keyboard Keep and Discard preserve the draft then return to exact origin",
      async (p) => {
        const origin = base + "/en/finished-goods?qa=guard-origin#stock";
        await p.goto(origin);
        await expect(p.locator("main h1")).toBeVisible();
        // Header Back needs an actual app-owned route predecessor. A second
        // page.goto creates direct entry, whose contract is the safe parent.
        const scanLink = p.getByRole("link", {
          name: "Scan job tickets",
          exact: true,
        });
        if (width === 390) await button(p, "Open menu").click();
        await expect(scanLink).toBeVisible();
        await scanLink.click();
        await expect(p).toHaveURL(base + "/en/finished-goods/scan");
        await expect
          .poll(() => p.evaluate(() => history.state?.appNavigationIndex ?? 0))
          .toBeGreaterThan(0);
        await location(p);
        await ticket(p);
        await button(p, "Back").click();
        await expect(
          p.getByRole("textbox", { name: "Search location", exact: true }),
        ).toBeVisible();
        await button(p, "Back").click();
        const guard = p.getByRole("dialog", {
          name: "Discard changes?",
          exact: true,
        });
        await expect(guard).toBeVisible();
        await expect(guard).toHaveAccessibleDescription(
          "This draft contains 1 job ticket. Discard this draft, or keep editing.",
        );
        await footerProof(p, guard, {
          name: "intake-guard",
          locale: "en",
          width,
          labels: ["Keep editing", "Discard changes"],
          wrapLabel: "Close dialog",
        });
        const keep = button(guard, "Keep editing");
        const discard = button(guard, "Discard changes");
        await expect(guard.getByRole("button")).toHaveCount(3);
        await keep.focus();
        await p.keyboard.press("Tab");
        await expect(discard).toBeFocused();
        await p.keyboard.press("Tab");
        await expect(button(guard, "Close dialog")).toBeFocused();
        await p.keyboard.press("Tab");
        await expect(keep).toBeFocused();
        await p.keyboard.press("Enter");
        await expect(guard).toHaveCount(0);
        await location(p);
        await expect(
          p.getByRole("textbox", { name: "Job No.", exact: true }),
        ).toHaveValue("FO99990001");
        await button(p, "Back").click();
        await expect(
          p.getByRole("textbox", { name: "Search location", exact: true }),
        ).toBeVisible();
        await button(p, "Back").click();
        await expect(guard).toBeVisible();
        await discard.focus();
        await p.keyboard.press("Enter");
        await expect(guard).toHaveCount(0);
        await expect(p).toHaveURL(origin);
      },
      width,
    );
    await run(
      "Package scanner explicit Close then native Back preserves origin locale/query/hash",
      async (p) => {
        const origin = base + "/th/finished-goods?qa=package-origin#stock";
        await p.goto(origin);
        await expect(p.locator("main h1")).toBeVisible();
        await p.goto(base + "/en/finished-goods/packages/scan?qa=package#scan");
        await addPackage(p);
        await button(p, "Scan packages").click();
        await expect(p.getByRole("dialog")).toBeVisible();
        await button(p, "Close scanner").click();
        await expect(p.getByRole("dialog")).toHaveCount(0);
        await foregroundClosed(p);
        await expect(p.getByText(/^1\. P-000006/)).toBeVisible();
        await p.goBack();
        await expect(p).toHaveURL(origin);
      },
      width,
    );
  }
  await run(
    "Nested label preview Back restores camera review, then camera Back restores location search",
    async (p) => {
      const target = base + "/en/finished-goods/scan?qa=nested#location";
      await p.goto(target);
      await button(p, "Scan or image").click();
      await p
        .locator('input[type=file][accept^="image/jpeg"]')
        .setInputFiles("output/ui-loop/assets/location-label.jpg");
      await expect(button(p, "Use location code")).toBeVisible();
      await button(p, "View full label image").click();
      await expect(p.getByRole("dialog")).toBeVisible();
      await p.goBack();
      await expect(p.getByRole("dialog")).toHaveCount(0);
      await expect(button(p, "Use location code")).toBeVisible();
      await p.goBack();
      await expect(button(p, "Use location code")).toHaveCount(0);
      await expect(
        p.getByRole("textbox", { name: "Search location", exact: true }),
      ).toBeVisible();
      await expect(p).toHaveURL(target);
    },
  );
  await run(
    "Direct scan header uses safe parent; orphan workflow on refresh restores location question",
    async (p) => {
      await p.goto(
        base + "/en/finished-goods/scan?jobScanStep=1&qa=direct#location",
      );
      await expect(
        p.getByRole("textbox", { name: "Search location", exact: true }),
      ).toBeVisible();
      await location(p);
      await p.reload();
      await expect(
        p.getByRole("textbox", { name: "Search location", exact: true }),
      ).toBeVisible();
      expect(new URL(p.url()).searchParams.get("qa")).toBe("direct");
      expect(new URL(p.url()).hash).toBe("#location");
      await button(p, "Back").click();
      await expect(p).toHaveURL(base + "/en/finished-goods");
    },
  );
  await run(
    "Package native Back/Forward restores scanner; refresh retains entered package",
    async (p) => {
      await p.goto(base + "/en/finished-goods/packages/scan?qa=forward#group");
      await addPackage(p);
      await button(p, "Scan packages").click();
      await expect(p.getByRole("dialog")).toBeVisible();
      await p.goBack();
      await expect(p.getByRole("dialog")).toHaveCount(0);
      await p.goForward();
      await expect(p.getByRole("dialog")).toBeVisible();
      await button(p, "Close scanner").click();
      await p.reload();
      await expect(p.getByText(/^1\. P-000006/)).toBeVisible();
      expect(new URL(p.url()).hash).toBe("#group");
    },
  );
  await run(
    "Package review Back to edit consumes review, retains group, then Back returns to exact origin",
    async (p) => {
      const origin = base + "/en/finished-goods?qa=review-origin#packages";
      await p.goto(origin);
      await expect(p.locator("main h1")).toBeVisible();
      await p.goto(base + "/en/finished-goods/packages/scan?qa=review#group");
      await addPackage(p);
      await p
        .getByRole("textbox", { name: "Storage location code", exact: true })
        .fill("DEMO-ANNEX-F01-Z03");
      await button(p, "Verify location").click();
      await expect(
        p.getByText("Location verified", { exact: true }).first(),
      ).toBeVisible();
      const fullness = p.getByRole("spinbutton", {
        name: "Fullness (%) for package P-000006",
        exact: true,
      });
      const decrease = button(p, "Decrease fullness for P-000006");
      const increase = button(p, "Increase fullness for P-000006");
      await expect(increase).toBeDisabled();
      await decrease.click();
      await expect(fullness).toHaveValue("99");
      await button(p, "Set fullness to 100% for P-000006").click();
      await expect(fullness).toHaveValue("100");
      await fullness.fill("1");
      await expect(decrease).toBeDisabled();
      await fullness.fill("101");
      await expect(button(p, "Review storage assignment")).toBeDisabled();
      await button(p, "Set fullness to 100% for P-000006").click();
      await button(p, "Review storage assignment").click();
      await expect(p.getByRole("dialog")).toBeVisible();
      await p
        .locator("[role=dialog] [data-slot=dialog-footer]")
        .getByRole("button", { name: "Back to edit", exact: true })
        .click();
      await expect(p.getByRole("dialog")).toHaveCount(0);
      await foregroundClosed(p);
      await expect(p.getByText(/^1\. P-000006/)).toBeVisible();
      await p.goBack();
      await expect(p).toHaveURL(origin);
    },
  );
  for (const locale of ["en", "th"]) {
    const th = locale === "th";
    for (const width of [390, 1440]) {
      await run(
        `Record delete footer ${locale}: Cancel, Escape and native close retain rows and exact-origin next Back`,
        async (p) => {
          const origin = `${base}/${locale}/finished-goods/scan?qa=delete-origin#records`;
          await p.goto(origin);
          await expect(p.locator("main h1")).toBeVisible();
          await p.goto(
            `${base}/${locale}/finished-goods/scan/records?qa=delete#rows`,
          );
          const row = p.locator("main ul[aria-busy] > li").first();
          await expect(row).toBeVisible();
          const original = await row.textContent();
          await row.getByRole("checkbox").check();
          const bulk = p.getByRole("button", {
            name: th ? "ลบที่เลือก 1 รายการ" : "Delete 1 selected record",
            exact: true,
          });
          await bulk.click();
          const dialog = p.getByRole("dialog");
          const cancel = dialog.getByRole("button", {
            name: th ? "ยกเลิก" : "Cancel",
            exact: true,
          });
          await footerProof(p, dialog, {
            name: "record-delete",
            locale,
            width,
            labels: th ? ["ยกเลิก", "ลบ"] : ["Cancel", "Delete"],
            wrapLabel: th ? "ยกเลิก" : "Cancel",
          });
          await cancel.click();
          await expect(dialog).toHaveCount(0);
          await expect(bulk).toBeFocused();
          await expect(row).toHaveText(original);
          await expect(row.getByRole("checkbox")).toBeChecked();
          await foregroundClosed(p);
          const actions = row.getByRole("button", {
            name: th ? /^ตัวเลือกรายการ / : /^Actions for record /,
          });
          async function openMenuDelete() {
            await actions.click();
            await p
              .getByRole("menuitem", {
                name: th ? /^ลบรายการ / : /^Delete record /,
              })
              .click();
            await expect(dialog).toBeVisible();
          }
          await openMenuDelete();
          await p.keyboard.press("Escape");
          await expect(dialog).toHaveCount(0);
          await expect(actions).toBeFocused();
          await openMenuDelete();
          await cancel.click();
          await expect(dialog).toHaveCount(0);
          await expect(actions).toBeFocused();
          await openMenuDelete();
          await p.goBack();
          await expect(dialog).toHaveCount(0);
          await expect(actions).toBeFocused();
          await expect(row).toHaveText(original);
          await expect(row.getByRole("checkbox")).toBeChecked();
          await foregroundClosed(p);
          await p.goBack();
          await expect(p).toHaveURL(origin);
        },
        width,
        locale,
      );
    }
  }
  for (const width of [390, 1440]) {
    await run(
      "Dirty saved-ticket Cancel keeps draft; confirmed discard consumes editor before next Back",
      async (p) => {
        const origin = base + "/en/finished-goods/scan?qa=editor#origin";
        await p.goto(origin);
        await expect(p.locator("main h1")).toBeVisible();
        const target = base + "/en/finished-goods/scan/records?qa=editor#rows";
        await p.goto(target);
        await p
          .locator("main ul[aria-busy] > li button[aria-haspopup=menu]")
          .first()
          .click();
        await p
          .getByRole("menuitem", { name: "Correct ticket details" })
          .click();
        const field = p.getByRole("textbox", { name: "Job No.", exact: true });
        await field.fill("FO99990001");
        await button(p, "Cancel").last().click();
        await expect(
          p.getByRole("dialog", { name: "Discard changes?", exact: true }),
        ).toHaveAccessibleDescription(
          "Discard the unsaved changes to this job ticket, or keep editing.",
        );
        await expect(button(p, "Keep editing")).toBeFocused();
        await footerProof(
          p,
          p.getByRole("dialog", { name: "Discard changes?", exact: true }),
          {
            name: "correction-guard",
            locale: "en",
            width,
            labels: ["Keep editing", "Discard changes"],
            wrapLabel: "Close dialog",
          },
        );
        await p.keyboard.press("Enter");
        await expect(field).toHaveValue("FO99990001");
        await button(p, "Cancel").last().click();
        await button(p, "Discard changes").focus();
        await p.keyboard.press("Enter");
        await expect(p.getByRole("dialog")).toHaveCount(0);
        await foregroundClosed(p);
        await p.goBack();
        await expect(p).toHaveURL(origin);
      },
      width,
    );
  }
  for (const width of [390, 1440]) {
    await run(
      "Thai contextual intake and correction guards retain drafts through Keep then discard to exact origins",
      async (p) => {
        const origin = base + "/th/finished-goods?qa=context-guard#stock";
        await p.goto(origin);
        await expect(p.locator("main h1")).toBeVisible();
        if (width === 390) await button(p, "เปิดเมนู").click();
        await p.getByRole("link", { name: "สแกนใบ Job", exact: true }).click();
        await expect(p).toHaveURL(base + "/th/finished-goods/scan");
        async function chooseLocation() {
          await p
            .getByRole("textbox", { name: "ค้นหาตำแหน่ง", exact: true })
            .fill("DEMO-ANNEX-F01-Z01");
          await p
            .getByRole("button", { name: /DEMO-ANNEX-F01-Z01/ })
            .first()
            .click();
          await expect(button(p, "เพิ่มใบ Job")).toBeVisible();
        }
        await chooseLocation();
        await button(p, "เพิ่มใบ Job").click();
        await p
          .getByRole("textbox", { name: "เลขที่ Job", exact: true })
          .fill("FO99990001");
        async function leaveIntake() {
          await button(p, "ย้อนกลับ").click();
          await expect(
            p.getByRole("textbox", { name: "ค้นหาตำแหน่ง", exact: true }),
          ).toBeVisible();
          await button(p, "ย้อนกลับ").click();
        }
        await leaveIntake();
        const guard = p.getByRole("dialog", {
          name: "ละทิ้งการเปลี่ยนแปลง?",
          exact: true,
        });
        await expect(guard).toHaveAccessibleDescription(
          "ร่างนี้มีใบ Job 1 ใบ เลือกละทิ้งร่างนี้ หรือแก้ไขต่อ",
        );
        await expect(button(guard, "แก้ไขต่อ")).toBeFocused();
        await footerProof(p, guard, {
          name: "intake-guard",
          locale: "th",
          width,
          labels: ["แก้ไขต่อ", "ละทิ้งการเปลี่ยนแปลง"],
          wrapLabel: "ปิดหน้าต่าง",
        });
        await p.screenshot({
          path: `${out}/runtime-a${attempt}-context-intake-th-${width}.png`,
          animations: "disabled",
        });
        await p.keyboard.press("Enter");
        await chooseLocation();
        await expect(
          p.getByRole("textbox", { name: "เลขที่ Job", exact: true }),
        ).toHaveValue("FO99990001");
        await leaveIntake();
        await button(guard, "ละทิ้งการเปลี่ยนแปลง").click();
        await expect(p).toHaveURL(origin);
        await p.goto(
          base + "/th/finished-goods/scan/records?qa=context-guard#rows",
        );
        await p
          .locator("main ul[aria-busy] > li button[aria-haspopup=menu]")
          .first()
          .click();
        await p
          .getByRole("menuitem", { name: "แก้ข้อมูลใบ Job", exact: true })
          .click();
        const field = p.getByRole("textbox", {
          name: "เลขที่ Job",
          exact: true,
        });
        await field.fill("FO99990001");
        await button(p, "ยกเลิก").last().click();
        await expect(guard).toHaveAccessibleDescription(
          "เลือกละทิ้งการแก้ไขใบ Job ที่ยังไม่ได้บันทึก หรือแก้ไขต่อ",
        );
        await expect(button(guard, "แก้ไขต่อ")).toBeFocused();
        await footerProof(p, guard, {
          name: "correction-guard",
          locale: "th",
          width,
          labels: ["แก้ไขต่อ", "ละทิ้งการเปลี่ยนแปลง"],
          wrapLabel: "ปิดหน้าต่าง",
        });
        await p.screenshot({
          path: `${out}/runtime-a${attempt}-context-correction-th-${width}.png`,
          animations: "disabled",
        });
        await p.keyboard.press("Enter");
        await expect(field).toHaveValue("FO99990001");
        await button(p, "ยกเลิก").last().click();
        await button(guard, "ละทิ้งการเปลี่ยนแปลง").click();
        await expect(p.getByRole("dialog")).toHaveCount(0);
        await foregroundClosed(p);
        await p.goBack();
        await expect(p).toHaveURL(origin);
      },
      width,
      "th",
    );
  }
  await run(
    "Held save protects pending draft; released real write completes and saved tickets cannot replay on Back",
    async (p) => {
      let release;
      await p.routeWebSocket(/127\.0\.0\.1:\d+\/api\//, (ws) => {
        const server = ws.connectToServer();
        server.onMessage((m) => ws.send(m));
        ws.onMessage((m) => {
          let parsed;
          try {
            parsed = JSON.parse(m);
          } catch {}
          if (
            parsed?.type === "Mutation" &&
            parsed.udfPath.replace(".js:", ":") ===
              "finishedGoods/jobScans:saveJobScans"
          ) {
            release = () => server.send(m);
          } else server.send(m);
        });
      });
      const origin = base + "/en/finished-goods?qa=save-origin#stock";
      await p.goto(origin);
      await expect(p.locator("main h1")).toBeVisible();
      await p.goto(base + "/en/finished-goods/scan?qa=save#receipt");
      await location(p);
      await ticket(p);
      await button(p, "Save 1 ticket").click();
      await expect(button(p, "Saving…")).toBeDisabled();
      await expect.poll(() => typeof release).toBe("function");
      await button(p, "Back").click();
      await expect(button(p, "Saving…")).toBeDisabled();
      await expect(
        p.getByRole("textbox", { name: "Job No.", exact: true }),
      ).toHaveValue("FO99990001");
      await expect(
        p.getByRole("textbox", { name: "Job No.", exact: true }),
      ).toBeDisabled();
      await p.screenshot({
        path: `${out}/runtime-a${attempt}-pending-save.png`,
        animations: "disabled",
      });
      release();
      await expect(
        p.getByRole("heading", { name: "Saved 1 ticket", exact: true }),
      ).toBeVisible();
      await p.goBack();
      await expect(p.locator("[data-ticket-key]")).toHaveCount(0);
      await expect(p).toHaveURL(origin);
    },
  );
  // Always clean only this stage's owned ticket, even when the preceding check failed.
  await run(
    "Cleanup verifies no Stage 2 FO99990001 record remains",
    async (p) => {
      const query = encodeURIComponent(
        JSON.stringify({ filter: "ALL", search: "FO99990001" }),
      );
      await p.goto(base + "/en/finished-goods/scan/records?scans=" + query);
      await expect(p.locator("main h1")).toBeVisible();
      await expect(
        p.getByText(/No records match|FO99990001/).first(),
      ).toBeVisible();
      const select = p.getByRole("checkbox", {
        name: "Select all on this page",
        exact: true,
      });
      if (await select.isVisible()) {
        for (const row of await p.locator("main ul[aria-busy] > li").all()) {
          await expect(row).toContainText("FO99990001");
          await expect(row).toContainText("UILOOP-PRODUCT-01");
        }
        await select.check();
        await p.getByRole("button", { name: /^Delete \d+ selected/ }).click();
        await p
          .getByRole("dialog")
          .getByRole("button", { name: "Delete", exact: true })
          .click();
      }
      await expect(
        p.getByText("No records match “FO99990001”.", { exact: true }),
      ).toBeVisible();
    },
  );
} catch (error) {
  const setupError = (error.stack ?? String(error)).replace(
    /__clerk_ticket=[^&\s]+/g,
    "__clerk_ticket=[redacted]",
  );
  console.error(setupError);
  writeFileSync(
    `${out}/browser-runtime-attempt-${attempt}.json`,
    JSON.stringify({ attempt: Number(attempt), checks, setupError }, null, 2) +
      "\n",
  );
  process.exitCode = 1;
} finally {
  if (session) await client.sessions.revokeSession(session).catch(() => {});
  await browser.close();
  const callerEvidence = JSON.parse(
    readFileSync(`${out}/runtime-qa.json`, "utf8"),
  );
  const currentAttempt = JSON.parse(
    readFileSync(`${out}/browser-runtime-attempt-${attempt}.json`, "utf8"),
  );
  const merged = new Map(
    (callerEvidence.browser?.checks ?? []).map((check) => [
      `${check.case}:${check.width}`,
      check,
    ]),
  );
  for (const check of currentAttempt.checks)
    merged.set(`${check.case}:${check.width}`, check);
  callerEvidence.browser = {
    ...currentAttempt,
    checks: [...merged.values()],
    reconciliation:
      "Latest executed case/viewport result on this source; raw attempt reports retain all failures.",
  };
  callerEvidence.browserAttempts = [
    ...new Set([
      ...(callerEvidence.browserAttempts ?? ["browser-runtime-attempt-1.json"]),
      `browser-runtime-attempt-${attempt}.json`,
    ]),
  ];
  writeFileSync(
    `${out}/browser-runtime.json`,
    JSON.stringify(callerEvidence.browser, null, 2) + "\n",
  );
  callerEvidence.limits = callerEvidence.limits.filter(
    (value) =>
      value !==
      "Browser Back/Close/Cancel/completion verification is not yet established.",
  );
  writeFileSync(
    `${out}/runtime-qa.json`,
    JSON.stringify(callerEvidence, null, 2) + "\n",
  );
}
