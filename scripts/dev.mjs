#!/usr/bin/env node

import { spawn } from "node:child_process";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

import { requireWorktreePortFree, waitForHttp } from "./lib/loopback-ports.mjs";
import { readWorktree, worktreeEnvironment } from "./lib/worktree.mjs";
import {
  convexCli,
  convexCliEnvironment,
  prepareWorktreeConvex,
} from "./lib/worktree-convex.mjs";

import { ensurePinnedBun } from "./ci/install-bun-checker.mjs";
import { tryAcquire } from "./heavy.mjs";
import { createChildRegistry } from "./lib/childLifecycle.mjs";
import { takeDevSlot } from "./lib/dev-slot.mjs";

const root = process.cwd();
const worktree = readWorktree(root);
const overrides = worktree ? worktreeEnvironment(worktree) : null;
const localEnvironment = readFileSync(join(root, ".env.local"), "utf8");
const deployment =
  overrides?.CONVEX_DEPLOYMENT ??
  /^CONVEX_DEPLOYMENT=(.+)$/m.exec(localEnvironment)?.[1]?.trim();
if (
  !/^(?:anonymous:|local:)[^:]+$/u.test(deployment ?? "") ||
  (!worktree &&
    ((process.env.CONVEX_DEPLOYMENT &&
      !/^(?:anonymous:|local:)[^:]+$/u.test(process.env.CONVEX_DEPLOYMENT)) ||
      process.env.CONVEX_DEPLOY_KEY ||
      process.env.CONVEX_SELF_HOSTED_URL))
) {
  throw new Error(
    "The planner dev runner requires its own local Convex deployment. See docs/operations/development.md.",
  );
}
const bin = (name) => join(root, "node_modules", ".bin", name);
// Resolve before starting either child so setup failure cannot leave Convex running.
const bun = await ensurePinnedBun();
const release = worktree
  ? tryAcquire({
      directory: join(root, ".convex", "worktree", "run-lock"),
      slots: 1,
      command: "dev",
    })
  : null;
if (worktree && !release)
  throw new Error("This worktree's dev stack is already running.");
// Wait for a slot before the startup timeout below begins.
const slot = await takeDevSlot();
const port = Number(overrides?.PORT ?? process.env.PORT ?? 3100);
const children = createChildRegistry();
const abort = new AbortController();
const startupSignal = AbortSignal.any([
  abort.signal,
  AbortSignal.timeout(240_000),
]);
let resolveFirstExit;
const firstExit = new Promise((resolve) => {
  resolveFirstExit = resolve;
});

let interrupted = false;
let cleanup;

function stopAll(signal) {
  cleanup ??= children.stopAll(signal === undefined ? {} : { signal });
  return cleanup;
}

function start(name, command, args, options = {}) {
  console.log(`[dev] Starting ${name}…`);
  const child = children.track(
    spawn(command, args, {
      cwd: root,
      env: process.env,
      stdio: "inherit",
      ...options,
    }),
  );
  child.once("error", (error) => {
    resolveFirstExit({ code: 1, error, name, signal: null });
  });
  child.once("close", (code, signal) => {
    resolveFirstExit({ code: code ?? 1, error: null, name, signal });
  });
  return child;
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    interrupted = true;
    abort.abort();
    void stopAll(signal);
  });
}

console.log("[dev] Convex and Next.js share this terminal. Ctrl+C stops both.");

// Convex stays on its Node CLI. Next runs under Bun (docs/operations/
// bun-runtime.md) from the cached pin rather than shell PATH. `bun run --bun`
// also makes `node` mean Bun for the helpers Turbopack starts for Tailwind and
// the React Compiler. Running Next's JS file directly leaves them on Node,
// which rejects --no-env-file, and every page then compiles forever.
// --no-env-file stops Bun preloading .env files before Next selects its own;
// BUN_OPTIONS carries the flag to the dev server Next forks with its own
// execArgv. `pnpm dev:web:node` is the Node fallback.
function startWeb() {
  return start(
    "Next.js web (Bun)",
    bun,
    [
      "run",
      "--bun",
      "--no-env-file",
      "next",
      "dev",
      "--port",
      String(port),
      // Match the public origin so next-intl rewrites stay internal.
      ...(worktree ? ["--hostname", "localhost"] : []),
    ],
    { env: { ...process.env, ...overrides, BUN_OPTIONS: "--no-env-file" } },
  );
}

async function startWorktree() {
  const { app, cloud, site } = worktree.ports;
  await Promise.all([app, cloud, site].map(requireWorktreePortFree));
  const local = await prepareWorktreeConvex(root, worktree, startupSignal);
  startupSignal.throwIfAborted();
  start("Convex backend", local.binary, local.backendArgs, {
    env: { ...convexCliEnvironment(), RUST_LOG: "warn" },
  });
  await local.configureBackend();
  startupSignal.throwIfAborted();
  const watcher = start(
    "Convex functions watcher",
    process.execPath,
    [
      convexCli(root),
      "dev",
      "--env-file",
      local.selector,
      "--typecheck",
      "disable",
    ],
    {
      cwd: local.project,
      env: convexCliEnvironment(),
      stdio: ["ignore", "inherit", "pipe"],
    },
  );
  // The pinned CLI emits this after its first successful function push.
  const pushed = new Promise((resolve) => {
    const lines = createInterface({ input: watcher.stderr });
    lines.on("line", (line) => {
      console.error(line);
      if (line.includes("Convex functions ready!")) resolve();
    });
  });

  startWeb();
  await Promise.all([
    pushed,
    waitForHttp(
      `${overrides.NEXT_PUBLIC_APP_URL}/`,
      (response) => response.status >= 200 && response.status < 400,
      startupSignal,
    ),
    waitForHttp(
      overrides.NEXT_PUBLIC_CONVEX_SITE_URL,
      () => true,
      startupSignal,
    ),
  ]);
  startupSignal.throwIfAborted();
  console.log(`[dev] Ready: ${overrides.NEXT_PUBLIC_APP_URL}`);
}

try {
  if (worktree) {
    await Promise.race([
      startWorktree(),
      firstExit,
      new Promise((_, reject) =>
        startupSignal.addEventListener(
          "abort",
          () => reject(startupSignal.reason),
          { once: true },
        ),
      ),
    ]);
  } else {
    start("Convex backend", bin("convex"), ["dev"]);
    startWeb();
  }
  const result = await Promise.race([
    firstExit,
    slot.untilYielded(port, abort.signal).then((yielded) => {
      // Stopping the stack settles firstExit; do not report it as a failure.
      if (!yielded) return firstExit;
      interrupted = true;
      console.log(
        "[dev] Stopped: nobody used this stack for 10 minutes and another one was waiting. Run pnpm dev to start it again.",
      );
      return null;
    }),
  ]);
  if (!interrupted) {
    if (result.error !== null) {
      console.error(`[dev] ${result.name} failed to start:`, result.error);
    } else {
      const reason =
        result.signal === null
          ? `code ${result.code}`
          : `signal ${result.signal}`;
      console.error(
        `[dev] ${result.name} stopped (${reason}); stopped ${worktree ? "the stack" : "both"}.`,
      );
    }
    process.exitCode = result.code === 0 ? 1 : result.code;
  }
} catch (error) {
  if (!interrupted) {
    console.error(`[dev] ${error.message}`);
    process.exitCode = 1;
  }
} finally {
  abort.abort();
  await stopAll();
  slot.release();
  release?.();
}
