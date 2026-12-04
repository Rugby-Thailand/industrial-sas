import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import { ensurePinnedBun } from "../ci/install-bun-checker.mjs";
import { tryAcquire } from "../heavy.mjs";
import {
  createChildRegistry,
  installShutdown,
  stopChild,
} from "../lib/childLifecycle.mjs";
import {
  requireWorktreePortFree,
  waitForHttp,
} from "../lib/loopback-ports.mjs";
import {
  MAIN_LOOP_PORT,
  readWorktree,
  worktreeEnvironment,
} from "../lib/worktree.mjs";

const root = process.cwd();
const output = join(root, "output", "ui-loop");
const script = join(root, "scripts", "ui-loop", "serve-loop.mjs");
const pidFile = join(output, "serve-loop.pid");
const logFile = join(output, "serve-loop.log");
const [mode] = process.argv.slice(2);

function isOwner({ pid, token }) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || !/^[a-f0-9-]{36}$/u.test(token))
    return false;
  const result = spawnSync("ps", ["-ww", "-p", String(pid), "-o", "command="], {
    encoding: "utf8",
  });
  return (
    result.stdout?.trimEnd().endsWith(` ${script} --serve ${token}`) ?? false
  );
}

async function stop() {
  let recorded;
  try {
    recorded = JSON.parse(readFileSync(pidFile, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  if (isOwner(recorded)) {
    try {
      process.kill(recorded.pid, "SIGTERM");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
    for (let i = 0; i < 70 && isOwner(recorded); i++) await setTimeout(100);
    if (isOwner(recorded)) throw new Error("The capture server did not stop.");
  }
  rmSync(pidFile, { force: true });
}

async function serve() {
  const children = createChildRegistry();
  installShutdown({
    registry: children,
    exit: (code) => {
      process.exitCode = code;
    },
  });
  const bun = await ensurePinnedBun();
  if (process.exitCode) return;
  const port = new URL(process.env.NEXT_PUBLIC_APP_URL).port;
  const child = children.track(
    spawn(
      bun,
      [
        "--bun",
        "--no-env-file",
        "node_modules/next/dist/bin/next",
        "start",
        "--hostname",
        "localhost",
        "--port",
        port,
      ],
      { stdio: "inherit" },
    ),
  );
  const [code] = await once(child, "close");
  process.exitCode = code ?? 1;
}

async function restart() {
  const config = readWorktree(root);
  const port = config?.ports.capture ?? MAIN_LOOP_PORT;
  const base = `http://localhost:${port}`;
  const env = {
    ...process.env,
    ...(config && worktreeEnvironment(config)),
    NEXT_PUBLIC_APP_URL: base,
    PORT: String(port),
    NEXT_DIST_DIR: ".next-loop",
    BUN_OPTIONS: "--no-env-file",
  };
  await requireWorktreePortFree(port);
  const bun = await ensurePinnedBun();
  execFileSync(
    process.execPath,
    [
      "scripts/heavy.mjs",
      bun,
      "--bun",
      "--no-env-file",
      "node_modules/next/dist/bin/next",
      "build",
      "--webpack",
    ],
    { env, stdio: "inherit" },
  );
  await requireWorktreePortFree(port);

  const token = randomUUID();
  const log = openSync(logFile, "w");
  let owner;
  try {
    owner = spawn(process.execPath, [script, "--serve", token], {
      detached: true,
      env,
      stdio: ["ignore", log, log],
    });
    await once(owner, "spawn");
    writeFileSync(pidFile, JSON.stringify({ pid: owner.pid, token }));
    const exited = new AbortController();
    owner.once("close", () =>
      exited.abort(new Error("The capture server exited.")),
    );
    await waitForHttp(
      `${base}/th/sign-in`,
      (response) => response.status >= 200 && response.status < 400,
      AbortSignal.any([AbortSignal.timeout(120_000), exited.signal]),
    );
    owner.unref();
    console.log(`UI_LOOP_BASE_URL=${base}`);
  } catch (error) {
    if (owner?.pid) await stopChild(owner);
    rmSync(pidFile, { force: true });
    throw new Error(`Capture server failed. See ${logFile}.`, { cause: error });
  } finally {
    closeSync(log);
  }
}

if (mode === "--serve") {
  await serve();
} else {
  if (mode !== undefined && mode !== "--stop")
    throw new Error("Usage: scripts/ui-loop/serve-loop.sh [--stop]");
  mkdirSync(output, { recursive: true });
  const release = tryAcquire({
    directory: join(output, "serve-loop-lock"),
    slots: 1,
    command: "ui-loop:serve",
  });
  if (!release)
    throw new Error("Another capture server command is running here.");
  try {
    await stop();
    if (mode !== "--stop") await restart();
  } finally {
    release();
  }
}
