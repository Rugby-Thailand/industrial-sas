#!/usr/bin/env node
// Builds this worktree's app for production and serves it on its capture port,
// against the local Convex that `pnpm dev` runs. Recordings then never wait on
// the dev server's compiler. `--start` skips the build.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { ensurePinnedBun } from "../ci/install-bun-checker.mjs";
import { readWorktree, worktreeEnvironment } from "../lib/worktree.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const worktree = readWorktree(root);
if (!worktree)
  throw new Error("Run this from a worktree set up with pnpm worktree:setup");
const port = String(worktree.ports.capture);
const env = {
  ...process.env,
  ...worktreeEnvironment(worktree),
  NEXT_PUBLIC_APP_URL: `http://localhost:${port}`,
  PORT: port,
  BUN_OPTIONS: "--no-env-file",
};
const bun = await ensurePinnedBun();
const next = ["--bun", "--no-env-file", "node_modules/next/dist/bin/next"];
const run = (command, args) => {
  const { status } = spawnSync(command, args, {
    cwd: root,
    env,
    stdio: "inherit",
  });
  if (status !== 0) process.exit(status ?? 1);
};
if (!process.argv.includes("--start"))
  run(process.execPath, ["scripts/heavy.mjs", bun, ...next, "build"]);
run(bun, [...next, "start", "--port", port, "--hostname", "localhost"]);
