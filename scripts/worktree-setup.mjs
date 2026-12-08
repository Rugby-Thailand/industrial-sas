import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import { ensurePinnedBun } from "./ci/install-bun-checker.mjs";
import { tryAcquire } from "./heavy.mjs";
import { findLoopbackPort } from "./lib/loopback-ports.mjs";
import {
  assertWorktreeFresh,
  assignedPorts,
  git,
  linkWorktreeEnv,
  mainCheckout,
  readAppEnv,
  readWorktree,
  WORKTREE_FILE,
} from "./lib/worktree.mjs";

const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
const main = mainCheckout(root);
if (main === root)
  throw new Error("Run pnpm worktree:setup in a linked Git worktree.");
assertWorktreeFresh(root);

linkWorktreeEnv(root, main);
readAppEnv(root);
execFileSync("pnpm", ["install", "--frozen-lockfile"], {
  cwd: root,
  env: { ...process.env, CI: "true" },
  stdio: "inherit",
});
await ensurePinnedBun();

const directory = join(
  git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
  "worktree-ports",
);
let release = tryAcquire({ directory, slots: 1, command: "worktree:setup" });
while (!release) {
  await setTimeout(100);
  release = tryAcquire({ directory, slots: 1, command: "worktree:setup" });
}
try {
  const existing = readWorktree(root, { required: false });
  const ports = existing?.ports ?? {};
  if (!existing) {
    const excluded = assignedPorts(root);
    for (const name of ["app", "cloud", "site", "capture"]) {
      ports[name] = await findLoopbackPort(excluded);
      excluded.add(ports[name]);
    }
    const path = join(root, WORKTREE_FILE);
    const temporary = `${path}.${process.pid}.tmp`;
    try {
      writeFileSync(
        temporary,
        `${JSON.stringify(
          {
            instanceName: `anonymous-agent-${randomBytes(8).toString("hex")}`,
            instanceSecret: randomBytes(32).toString("hex"),
            ports,
          },
          null,
          2,
        )}\n`,
        { mode: 0o600, flag: "wx" },
      );
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
  console.log(
    `[worktree] ${existing ? "Reusing" : "Assigned"} app ${ports.app}, Convex ${ports.cloud}/${ports.site}, capture ${ports.capture}.`,
  );
} finally {
  release();
}
