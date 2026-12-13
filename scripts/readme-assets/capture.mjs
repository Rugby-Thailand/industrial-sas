#!/usr/bin/env node
// Records the README demo clips from this worktree's local app.
//   pnpm readme:demo-data   # once: fictional English demo data
//   pnpm readme:capture [scene ...]   # tour storage scan goods hr
//   pnpm readme:capture --encode-only [scene ...]   # re-encode saved frames; no app needed
// Raw frames go to output/readme/<scene>/, finished clips to output/readme/final/,
// and a sheet to check before publishing to output/readme/review.png.
// Needs ffmpeg and img2webp (`brew install ffmpeg webp`).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QRCodeSVG } from "qrcode.react";
import { chromium } from "@playwright/test";

import { localEnvironment, signedInContext } from "./demo-data.mjs";
import { Director, record } from "./director.mjs";
import { encode } from "./encode.mjs";
import { reviewSheet } from "./review.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = resolve(ROOT, "output/readme");
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

// Names the public demo seed cannot change (or that older local seeds used).
// Swapped on screen only.
const RENAME = [
  ["Lotus Bay Supermarkets", "Bluebay Supermarkets"],
  ["Industrial SAS Local Demo", "Acme Foods"],
  ["คลังทดสอบ Local Demo", "Bangna Distribution Center"],
  ["Local Tester", "Natthapong S."],
];

async function rename(page) {
  await page.addInitScript((pairs) => {
    const swap = (node) => {
      for (const [from, to] of pairs)
        if (node.nodeValue.includes(from))
          node.nodeValue = node.nodeValue.replaceAll(from, to);
    };
    const walk = (root) => {
      const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (it.nextNode()) swap(it.currentNode);
    };
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") swap(r.target);
        r.addedNodes.forEach((n) =>
          n.nodeType === 3 ? swap(n) : n.nodeType === 1 && walk(n),
        );
      }
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    document.addEventListener("DOMContentLoaded", () => {
      walk(document.body);
      const hide = document.createElement("style");
      hide.textContent = "nextjs-portal{display:none!important}";
      document.head.append(hide);
    });
  }, RENAME);
}

const settle = (page, ms = 600) =>
  page
    .waitForLoadState("networkidle")
    .catch(() => {})
    .then(() => page.waitForTimeout(ms));

async function collapseSidebar(page) {
  const button = page.getByRole("button", { name: "Collapse sidebar" });
  if (await button.isVisible().catch(() => false)) await button.click();
  await page.waitForTimeout(500);
}

/** Each scene: viewport, frame kind, window title and the directed steps. */
const SCENES = {
  tour: {
    viewport: DESKTOP,
    kind: "desktop",
    title: "Yongkit",
    start: "/finished-goods",
    warm: ["/finished-goods/scan/records", "/master-data/storage-layouts"],
    async prepare(page, app) {
      // Compile the building route, then come back to the start.
      await page.goto(`${app}/en/master-data/storage-layouts`);
      await page
        .getByRole("link", { name: /Main Warehouse A/ })
        .first()
        .click();
      await settle(page, 3000);
      await page.goto(`${app}/en/finished-goods`);
      await page.getByRole("button", { name: "Products", exact: true }).click();
      await page.getByRole("table").waitFor({ timeout: 60_000 });
      await settle(page, 800);
    },
    async run(d, page) {
      await d.wait(700);
      await d.move(page.getByRole("row").nth(2));
      await d.move(page.getByRole("row").nth(5), 450);
      await d.click(
        page.getByRole("link", { name: "Buildings", exact: true }).first(),
      );
      await d.cut(() =>
        page
          .getByRole("link", { name: /Main Warehouse A/ })
          .first()
          .waitFor(),
      );
      await d.wait(700);
      await d.click(
        page.getByRole("link", { name: /Main Warehouse A/ }).first(),
      );
      await d.cut(() =>
        page
          .getByRole("button", { name: "3D view" })
          .waitFor({ timeout: 30_000 }),
      );
      await d.wait(900);
      await d.click(page.getByRole("button", { name: "3D view" }));
      await d.wait(1100);
      await d.click(page.getByRole("button", { name: "Zoom in" }), {
        pause: 1200,
      });
      await d.click(
        page
          .getByRole("link", { name: "Scanned records", exact: true })
          .first(),
      );
      await d.cut(() =>
        page
          .getByText("Needs location", { exact: true })
          .first()
          .waitFor({ timeout: 30_000 }),
      );
      await d.wait(900);
      await d.click(page.getByText("All", { exact: true }).first());
      await d.wait(1800);
    },
  },
  storage: {
    viewport: DESKTOP,
    kind: "card",
    title: "Main Warehouse A",
    start: "/master-data/storage-layouts",
    async prepare(page) {
      await page
        .getByRole("link", { name: /Main Warehouse A/ })
        .first()
        .click();
      await settle(page, 2500);
      await collapseSidebar(page);
    },
    async run(d, page) {
      const option = async (name) => {
        await d.click(page.getByRole("button", { name: "Display options" }));
        await d.click(page.getByRole("button", { name }), { ms: 500 });
        await page.keyboard.press("Escape");
      };
      await d.wait(500);
      await option("Show pallet footprints");
      await d.wait(1100);
      await d.click(page.getByRole("button", { name: "3D view" }));
      await d.wait(1200);
      await d.click(page.getByRole("button", { name: "Zoom in" }), {
        pause: 600,
      });
      await option("Rotate view");
      await d.wait(1600);
    },
  },
  goods: {
    viewport: DESKTOP,
    kind: "card",
    title: "Finished goods",
    start: "/finished-goods",
    fps: 15,
    async prepare(page, app) {
      // Open a pallet once so its route is compiled before recording.
      await page
        .getByRole("button", { name: "Storage units", exact: true })
        .waitFor({ timeout: 60_000 });
      await page
        .getByRole("button", { name: "Storage units", exact: true })
        .click();
      await settle(page, 1500);
      await page.getByText("View details", { exact: true }).first().click();
      await settle(page, 4000);
      await page.goto(`${app}/en/finished-goods`);
      await page
        .getByRole("button", { name: "Products", exact: true })
        .waitFor({ timeout: 60_000 });
      await page.getByRole("button", { name: "Products", exact: true }).click();
      await settle(page, 1000);
      await collapseSidebar(page);
    },
    async run(d, page) {
      await d.wait(600);
      await d.type(page.getByPlaceholder("Search name or SKU"), "coconut");
      await d.cut(() =>
        page
          .getByRole("link", { name: /Coconut Milk 400/ })
          .first()
          .waitFor(),
      );
      await d.zoom({ x: 260, y: 360 }, 1.3);
      await d.move(
        page.getByRole("link", { name: /Coconut Milk 400/ }).first(),
      );
      await d.wait(600);
      await d.zoom(null, 1, 600);
      await d.click(
        page.getByRole("button", { name: "Storage units", exact: true }),
      );
      await settle(page, 600);
      await d.type(
        page.getByPlaceholder("Search unit code, product, SKU or lot"),
        "CCM-400",
      );
      await d.cut(() =>
        page.getByText("View details", { exact: true }).first().waitFor(),
      );
      await d.click(page.getByText("View details", { exact: true }).first());
      await d.cut(() =>
        page.getByText("Exact destination").waitFor({ timeout: 30_000 }),
      );
      await d.wait(900);
      await d.zoom({ x: 520, y: 560 }, 1.3);
      await d.wait(1800);
      await d.zoom(null);
      await d.wait(500);
    },
  },
  scan: {
    viewport: PHONE,
    kind: "phone",
    mobile: true,
    camera: true,
    title: "",
    start: "/finished-goods/scan",
    async run(d, page) {
      await d.wait(700);
      await d.type(page.getByPlaceholder("Search").first(), "Noodles");
      await d.cut(() =>
        page
          .getByRole("button", { name: /WH-A.*Noodles/ })
          .first()
          .waitFor(),
      );
      await d.click(
        page.getByRole("button", { name: /WH-A.*Noodles/ }).first(),
      );
      await settle(page, 700);
      await d.click(page.getByRole("button", { name: "Scan code" }));
      await d.wait(3800);
      await d.click(page.getByRole("button", { name: "Done" }));
      await d.wait(1200);
      await d.click(page.getByRole("button", { name: /^Save/ }));
      await d.wait(1800);
    },
  },
  hr: {
    viewport: PHONE,
    kind: "phone",
    mobile: true,
    title: "",
    start: "/hr/today",
    warm: ["/hr/leave"],
    fps: 15,
    async run(d, page) {
      await d.wait(900);
      // Punch when the day allows it (the first run of a day); otherwise show the finished day.
      const punch = page
        .getByRole("button", { name: /^Clock (out|in)$/ })
        .first();
      if (await punch.isVisible().catch(() => false)) {
        await d.click(punch, { pause: 400 });
        await d.wait(1400);
      } else {
        await d.move(page.getByText("Clock-out").first());
        await d.wait(900);
      }
      await d.scroll(520);
      await d.click(page.getByRole("link", { name: /leave balance/i }).first());
      await d.cut(() =>
        page
          .getByText("Reconciled leave accounts")
          .waitFor({ timeout: 30_000 }),
      );
      await d.wait(700);
      await d.scroll(760, 1600);
      const day = (offset) =>
        new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
      await page.getByLabel("Start date").fill(day(25));
      await d.click(page.getByLabel("Start date"), { pause: 150 });
      await page.getByLabel("End date").fill(day(26));
      await d.click(page.getByLabel("End date"), { pause: 150 });
      await d.type(page.getByLabel("Reason"), "Family trip to Chiang Mai");
      await d.click(
        page.getByRole("button", { name: "Preview leave charges" }),
      );
      await d.wait(900);
      await d.scroll(320, 900);
      await d.wait(1800);
    },
  },
};

/** A job ticket on a desk, as a looping camera feed with a slight hand-held drift. */
async function ticketCamera(browser) {
  const qr = (value) =>
    renderToStaticMarkup(
      createElement(QRCodeSVG, { value, size: 170, marginSize: 2 }),
    );
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  const code = (label, value) =>
    `<div style="text-align:center;font-size:15px;font-weight:600;color:#333">${qr(value)}<div>${label}</div></div>`;
  await page.setContent(`<body style="margin:0;height:720px;display:grid;place-items:center;
background:radial-gradient(circle at 30% 20%,#8a7560,#4b3d30);font-family:Helvetica,Arial,sans-serif">
<div style="transform:rotate(-2deg);background:#fdfcf8;width:980px;padding:30px 40px;border-radius:8px;box-shadow:0 30px 60px rgb(0 0 0/.45)">
<div style="display:flex;justify-content:space-between;font-weight:700;font-size:32px">JOB TICKET<span style="font-size:22px;color:#555">Line 3 · Acme Foods</span></div>
<div style="display:flex;gap:34px;margin-top:22px;align-items:center">${code("Job No.", "FO264131")}
<div style="flex:1;font-size:24px;line-height:1.65"><b>Job No.</b> FO264131<br><b>Part</b> Coconut Milk 400 ml × 24<br><b>Customer</b> Bluebay Supermarkets<br><b>Qty / pallet</b> 120</div>
${code("Product", "8850999400024")}</div>
</div></body>`);
  const png = resolve(OUT, "ticket.png");
  await page.screenshot({ path: png });
  await page.close();
  const feed = resolve(OUT, "ticket.y4m");
  // Pan across the ticket like a phone: Job No. first, then the product code.
  const pan = "740*(0.5-0.5*cos(PI*min(max(t-1.2\\,0)/2.2\\,1)))+10*sin(t*1.7)";
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-loop",
    "1",
    "-i",
    png,
    "-t",
    "14",
    "-r",
    "15",
    "-vf",
    `scale=1700:-1,crop=960:540:${pan}:205+8*cos(t*1.3),format=yuv420p`,
    feed,
  ]);
  return feed;
}

async function encodeScene(browser, name, { frames, end }) {
  const scene = SCENES[name];
  mkdirSync(resolve(OUT, "final"), { recursive: true });
  const size = await encode(browser, {
    dir: resolve(OUT, name),
    frames,
    end,
    viewport: scene.viewport,
    kind: scene.kind,
    title: scene.title,
    out: resolve(OUT, "final", name),
    fps: scene.fps ?? 20,
  });
  console.log(`${name}: ${(size / 1e6).toFixed(2)} MB`);
}

async function capture(name, env) {
  const scene = SCENES[name];
  const dir = resolve(OUT, name);
  let args = [];
  if (scene.camera) {
    const helper = await chromium.launch();
    const feed = await ticketCamera(helper).finally(() => helper.close());
    args = [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-video-capture=${feed}`,
    ];
  }
  const browser = await chromium.launch({ args });
  let session;
  try {
    session = await signedInContext(browser, {
      env,
      path: scene.start,
      contextOptions: {
        viewport: scene.viewport,
        deviceScaleFactor: 2,
        colorScheme: "light",
        reducedMotion: "no-preference",
        bypassCSP: true,
        isMobile: Boolean(scene.mobile),
        hasTouch: Boolean(scene.mobile),
        permissions: scene.camera ? ["camera"] : [],
      },
    });
  } catch (error) {
    await browser.close();
    throw error;
  }
  const { page, app } = session;
  try {
    await rename(page);
    // Compile each route once so the clip never waits on the dev server.
    for (const path of scene.warm ?? []) {
      await page.goto(`${app}/en${path}`);
      await settle(page, 300);
    }
    await page.goto(`${app}/en${scene.start}`);
    await settle(page, 1200);
    await scene.prepare?.(page, app);
    const d = new Director(page);
    d.at = { x: scene.viewport.width * 0.62, y: scene.viewport.height * 0.7 };
    await d.ready();
    d.recorder = await record(page, dir, {
      width: scene.viewport.width * 2,
      height: scene.viewport.height * 2,
    });
    await scene.run(d, page);
    const { frames, end } = await d.recorder.stop();
    writeFileSync(resolve(dir, "meta.json"), JSON.stringify({ frames, end }));
    await encodeScene(browser, name, { frames, end });
  } catch (error) {
    await page
      .screenshot({ path: resolve(OUT, `${name}-error.png`) })
      .catch(() => {});
    throw error;
  } finally {
    await session.close();
    await browser.close();
  }
}

const args = process.argv.slice(2);
const encodeOnly = args.includes("--encode-only");
const picked = args.filter((a) => a !== "--encode-only");
const names = picked.length ? picked : Object.keys(SCENES);
for (const name of names)
  if (!SCENES[name])
    throw new Error(`Unknown scene ${name}: ${Object.keys(SCENES).join(", ")}`);
if (encodeOnly) {
  const browser = await chromium.launch();
  try {
    for (const name of names) {
      const meta = resolve(OUT, name, "meta.json");
      if (!existsSync(meta))
        throw new Error(
          `No saved frames for ${name}: run pnpm readme:capture ${name}`,
        );
      await encodeScene(browser, name, JSON.parse(readFileSync(meta, "utf8")));
    }
  } finally {
    await browser.close();
  }
} else {
  const env = await localEnvironment();
  for (const name of names) await capture(name, env);
}
const browser = await chromium.launch();
try {
  const sheet = await reviewSheet(
    browser,
    resolve(OUT, "final"),
    Object.keys(SCENES),
    resolve(OUT, "review.png"),
  );
  console.log(`Check ${sheet} before pnpm readme:publish.`);
} finally {
  await browser.close();
}
