#!/usr/bin/env node
// Records the silent Thai how-to videos from this worktree's local app.
//   pnpm how-to:data                  # once: Thai box-factory demo data
//   pnpm how-to:serve                 # in another terminal: the app, built for production
//   pnpm how-to:videos [module|module/task ...]   # record, then join each module
//   pnpm how-to:videos --film-only [...]          # re-caption saved frames; no app needed
// Finished videos: output/how-to/<module>.mp4. Needs ffmpeg and macOS (Sukhumvit Set).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import { chromium } from "@playwright/test";

import { readWorktree } from "../lib/worktree.mjs";
import {
  localEnvironment,
  signedInContext,
} from "../readme-assets/demo-data.mjs";
import { record, swapText } from "../readme-assets/director.mjs";
import { cameraFile } from "../readme-assets/ticket.mjs";
import { filmTask, joinModule, SHAPES } from "./film.mjs";
import { Guide } from "./guide.mjs";
import { th } from "./labels.mjs";
import { MODULES } from "./modules/index.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const OUT = join(ROOT, "output/how-to");
// Shared test names, swapped on screen only.
const NAMES = [
  ["Industrial SAS Local Demo", "โรงงานกล่องตัวอย่าง"],
  ["คลังทดสอบ Local Demo", "คลังบางนา"],
  ["LOCAL-DEMO", "BKN"],
  ["Fictional demo customer", "ลูกค้าประจำ"],
  ["Local Tester", "ณัฐพงษ์ ศ."],
  ["local.tester@example.com", "ณัฐพงษ์ ศ."],
];

const args = process.argv.slice(2);
const filmOnly = args.includes("--film-only");
const picked = args.filter((arg) => !arg.startsWith("--"));
const chosen = (module, task) =>
  picked.length === 0 ||
  picked.includes(module) ||
  picked.includes(`${module}/${task}`);
for (const name of picked) {
  const [module, task] = name.split("/");
  if (!MODULES[module] || (task && !MODULES[module].tasks[task]))
    throw new Error(`Unknown video ${name}: ${Object.keys(MODULES)}`);
}

async function recordTask(env, key, module, taskKey, task) {
  const shape = SHAPES[module.shape];
  const tall = module.shape === "tall";
  const dir = join(OUT, key, taskKey);
  mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({
    args: task.camera
      ? [
          "--use-fake-ui-for-media-stream",
          "--use-fake-device-for-media-stream",
          `--use-file-for-fake-video-capture=${cameraFile(dir)}`,
        ]
      : [],
  });
  let session;
  try {
    session = await signedInContext(browser, {
      env,
      locale: "th",
      path: "/dashboard",
      contextOptions: {
        viewport: shape.viewport,
        deviceScaleFactor: 2,
        colorScheme: "light",
        reducedMotion: "no-preference",
        bypassCSP: true,
        isMobile: tall,
        hasTouch: tall,
        permissions: task.camera ? ["camera"] : [],
      },
    });
    const { page, app } = session;
    page.setDefaultTimeout(15_000);
    await swapText(page, NAMES);
    // A narrow sidebar leaves the lesson more room.
    if (!tall)
      await page
        .getByRole("button", { name: th("Navigation.collapseSidebar") })
        .click();
    const context = (await task.prepare?.(session)) ?? {};
    // Chromium opens the feed only when a page starts the camera.
    await task.camera?.(painter, dir, context);
    const guide = new Guide(page, { touch: tall });
    guide.at = {
      x: shape.viewport.width * 0.7,
      y: shape.viewport.height * 0.8,
    };
    try {
      await page.goto(`${app}/th${context.start ?? task.start}`);
      await task.ready(page, context);
      await guide.wait(500);
      await guide.ready();
      guide.recorder = await record(page, join(dir, "frames"), {
        width: shape.viewport.width * 2,
        height: shape.viewport.height * 2,
      });
      await task.run(guide, page, context);
      const { frames, end } = await guide.recorder.stop();
      writeFileSync(
        join(dir, "meta.json"),
        JSON.stringify({ frames, end, steps: guide.steps }),
      );
    } catch (error) {
      await page.screenshot({ path: join(dir, "error.png") }).catch(() => {});
      throw new Error(
        `${key}/${taskKey} failed after step ${guide.steps.length}; see ${dir}/error.png`,
        { cause: error },
      );
    }
  } finally {
    await session?.close();
    await browser.close();
  }
}

if (!filmOnly && !process.env.DEMO_APP_URL) {
  const worktree = readWorktree(ROOT);
  process.env.DEMO_APP_URL = `http://localhost:${worktree?.ports.capture}`;
}
const env = filmOnly ? undefined : await localEnvironment();
const painter = await chromium.launch();
try {
  for (const [key, module] of Object.entries(MODULES)) {
    const tasks = Object.entries(module.tasks);
    if (!tasks.some(([taskKey]) => chosen(key, taskKey))) continue;
    for (const [taskKey, task] of tasks) {
      if (!chosen(key, taskKey)) continue;
      try {
        if (!filmOnly) await recordTask(env, key, module, taskKey, task);
      } catch (error) {
        console.error(error.message, error.cause?.message ?? error);
        process.exitCode = 1;
        continue;
      }
      const { seconds } = await filmTask(
        painter,
        module.shape,
        { module: module.title, task: task.title },
        join(OUT, key, taskKey),
      );
      console.log(`${key}/${taskKey}: ${seconds.toFixed(1)} s`);
    }
    const clips = tasks.map(([taskKey, task]) => ({
      task: task.title,
      file: join(OUT, key, taskKey, "clip.mp4"),
    }));
    const missing = clips.filter((clip) => !existsSync(clip.file));
    if (missing.length) {
      console.log(`${key}: ${missing.length} task(s) left before joining`);
      continue;
    }
    const out = join(OUT, `${key}.mp4`);
    await joinModule(
      painter,
      module.shape,
      module.title,
      clips,
      join(OUT, key),
      out,
    );
    console.log(`→ ${out}`);
  }
} finally {
  await painter.close();
}
