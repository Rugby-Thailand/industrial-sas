#!/usr/bin/env node
// Times the signed-in app on a throttled mid-range Android profile.
// See scripts/performance/README.md.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, devices } from "@playwright/test";

import { devLoginUrl } from "../dev-login.mjs";
import { MAIN_APP_PORT, readWorktree } from "../lib/worktree.mjs";
import {
  classifyRequest,
  hostSlug,
  isLoopback,
  markdownTable,
  parseOptions,
  selectVisibleControl,
  summarize,
} from "./lib.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const DEVICE = "Galaxy A55";
const CPU_RATE = 4;
// 4G: 9 Mbps down, 1.5 Mbps up, 60 ms added latency.
const NETWORK = {
  offline: false,
  latency: 60,
  downloadThroughput: (9_000_000 / 8) | 0,
  uploadThroughput: (1_500_000 / 8) | 0,
};
const TIMEOUT_MS = 60_000;

const TARGETS = {
  home: {
    path: "/th/dashboard",
    selector: 'section[aria-labelledby="quick-menu-heading"] li a[href]',
  },
  catalogue: {
    path: "/th/finished-goods",
    // Rendered with the first settled page of rows, or with an empty list.
    selector: '[data-testid="catalogue-page-count"]',
  },
  scan: {
    path: "/th/finished-goods/scan",
    // The location list follows its status line; busy lists don't count.
    selector: '[data-testid="location-search-status"] ~ ul button',
  },
  "signed-out": {
    path: "/",
    readyPath: "/th/sign-in",
    selector: ".cl-signIn-start :is(input, button)",
  },
};

class SignedOutError extends Error {}

// Runs in the page before any app script. Hidden, inert or busy content
// (skeletons, closed drawers, collapsed sidebars) never counts as ready.
function installVisible() {
  globalThis.__perfVisible = (node) =>
    node.getClientRects().length > 0 &&
    node.checkVisibility({ visibilityProperty: true }) &&
    !node.closest(
      '[hidden], [inert], [aria-hidden="true"], [aria-busy="true"]',
    );
}

/** Epoch ms when a visible match for `selector` appears at `pathname`. */
async function waitReady(page, { path, readyPath = path, selector }) {
  const handle = await page.waitForFunction(
    ({ pathname, selector, signedIn }) => {
      if (signedIn && location.pathname.includes("/sign-in"))
        return "signed-out";
      if (location.pathname !== pathname) return false;
      const ready = [...document.querySelectorAll(selector)].some(
        globalThis.__perfVisible,
      );
      return ready && performance.timeOrigin + performance.now();
    },
    { pathname: readyPath, selector, signedIn: readyPath === path },
    { polling: "raf", timeout: TIMEOUT_MS },
  );
  const value = await handle.jsonValue();
  if (value === "signed-out") throw new SignedOutError();
  return value;
}

async function clickVisibleLink(page, href) {
  const links = page.locator(`a[href="${href}"]`);
  const index = selectVisibleControl(
    await links.evaluateAll((nodes) =>
      nodes.map((node) => ({
        visible: globalThis.__perfVisible(node),
        disabled: node.getAttribute("aria-disabled") === "true",
      })),
    ),
  );
  if (typeof index === "string") throw new Error(index);
  await links.nth(index).click();
}

/** Counts documents, RSC requests and Convex frames while armed. */
function trackTraffic(page) {
  let counts;
  const arm = () => {
    counts = { documents: 0, rsc: 0, prefetch: 0, wsFramesSent: 0 };
  };
  const take = () => {
    const taken = counts;
    counts = undefined;
    return taken;
  };
  page.on("request", (request) => {
    const kind =
      counts && classifyRequest(request.resourceType(), request.headers());
    if (kind) counts[kind] += 1;
  });
  page.on("websocket", (socket) => {
    if (!new URL(socket.url()).pathname.endsWith("/sync")) return;
    socket.on("framesent", () => {
      if (counts) counts.wsFramesSent += 1;
    });
  });
  return { arm, take };
}

async function newPage(browser, options, storageState) {
  const context = await browser.newContext({
    ...(options.mobile ? devices[DEVICE] : {}),
    locale: "th-TH",
    timezoneId: "Asia/Bangkok",
    ...(storageState ? { storageState } : {}),
  });
  await context.addInitScript(installVisible);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  if (options.cpu)
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });
  if (options.network) {
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", NETWORK);
  }
  return page;
}

async function measure(browser, options, scenario, storageState) {
  const page = await newPage(
    browser,
    options,
    scenario === "signed-out" ? undefined : storageState,
  );
  const traffic = trackTraffic(page);
  const url = (path) => new URL(path, options.baseUrl).toString();
  try {
    if (scenario === "back") {
      await page.goto(url(TARGETS.home.path), { waitUntil: "commit" });
      await waitReady(page, TARGETS.home);
      await clickVisibleLink(page, TARGETS.catalogue.path);
      await waitReady(page, TARGETS.catalogue);
      traffic.arm();
      const start = Date.now();
      await page.evaluate(() => history.back());
      const ready = await waitReady(page, TARGETS.home);
      return { readyMs: ready - start, ...traffic.take() };
    }
    const target = TARGETS[scenario];
    traffic.arm();
    const start = Date.now();
    await page.goto(url(target.path), { waitUntil: "commit" });
    const ready = await waitReady(page, target);
    const counts = traffic.take();
    const ttfbMs = await page.evaluate(
      () => performance.getEntriesByType("navigation")[0]?.responseStart,
    );
    return { readyMs: ready - start, ttfbMs, ...counts };
  } finally {
    await page.context().close();
  }
}

async function login(options, stateFile) {
  const local = isLoopback(options.baseUrl);
  const browser = await chromium.launch({ headless: local });
  try {
    const page = await (await browser.newContext()).newPage();
    if (local) {
      const { url } = await devLoginUrl(TARGETS.home.path);
      if (new URL(url).origin !== options.baseUrl)
        throw new Error(
          `Local login uses ${new URL(url).origin}; pass that as --base-url`,
        );
      await page.goto(url);
    } else {
      await page.goto(new URL("/th/sign-in", options.baseUrl).toString());
      console.log(
        "Sign in with the performance test account in the opened browser.",
      );
    }
    await page.waitForURL((url) => url.pathname === TARGETS.home.path, {
      timeout: 5 * 60_000,
    });
    const state = await page.context().storageState();
    await mkdir(dirname(stateFile), { recursive: true });
    await writeFile(stateFile, JSON.stringify(state), { mode: 0o600 });
    console.log(`Saved the signed-in state to ${stateFile}`);
  } finally {
    await browser.close();
  }
}

async function readState(stateFile, needed) {
  if (!needed) return undefined;
  try {
    return JSON.parse(await readFile(stateFile, "utf8"));
  } catch {
    throw new Error(`No saved sign-in at ${stateFile}; run with --login first`);
  }
}

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

async function main() {
  const worktree = readWorktree(ROOT, { required: false });
  const options = parseOptions(
    process.argv.slice(2),
    `http://localhost:${worktree?.ports.app ?? MAIN_APP_PORT}`,
  );
  const host = hostSlug(options.baseUrl);
  const stateFile = join(ROOT, ".cache/perf", `storage-${host}.json`);
  if (options.login) return login(options, stateFile);

  const storageState = await readState(
    stateFile,
    options.scenarios.some((scenario) => scenario !== "signed-out"),
  );
  const browser = await chromium.launch();
  const results = [];
  try {
    // Locally, a discarded warm-up round lets the dev server compile routes.
    const first = isLoopback(options.baseUrl) ? 0 : 1;
    for (let run = first; run <= options.runs; run += 1) {
      for (const scenario of options.scenarios) {
        let result;
        try {
          result = await measure(browser, options, scenario, storageState);
        } catch (error) {
          if (error instanceof SignedOutError)
            throw new Error(
              `The saved sign-in for ${options.baseUrl} has expired; run with --login again`,
            );
          result = {
            error:
              error?.name === "TimeoutError"
                ? "timeout"
                : String(error?.message).split("\n")[0],
          };
        }
        if (run > 0) results.push({ scenario, run, ...result });
        process.stderr.write(result.error ? "x" : ".");
      }
    }
  } finally {
    process.stderr.write("\n");
    await browser.close();
  }

  const summary = summarize(results);
  const date = new Date().toISOString();
  const report = {
    gitSha: git(["rev-parse", "HEAD"]),
    dirty: git(["status", "--porcelain"]) !== "",
    baseUrl: options.baseUrl,
    date,
    profile: {
      device: options.mobile ? DEVICE : "desktop",
      cpuThrottle: options.cpu ? CPU_RATE : 1,
      network: options.network ? NETWORK : "unthrottled",
      chromium: browser.version(),
    },
    runs: options.runs,
    summary,
    results,
  };
  const file = join(
    ROOT,
    ".cache/perf/results",
    `${date.replace(/[:.]/gu, "-")}-${host}.json`,
  );
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `${options.baseUrl} · ${report.gitSha.slice(0, 9)}${report.dirty ? " (dirty)" : ""} · ${report.profile.device}, CPU ×${report.profile.cpuThrottle}, ${options.network ? "4G" : "no network throttle"} · ${options.runs} runs · ${date}\n`,
  );
  console.log(markdownTable(summary));
  console.log(`\nJSON: ${file}`);
  if (summary.some((row) => row.failed)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
