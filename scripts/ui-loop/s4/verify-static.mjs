// One bounded static-verification phase; invoke through the shared lock.
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
const dir = resolve(process.argv[2] ?? "output/ui-loop/s4/loop-1");
mkdirSync(dir, { recursive: true });
const files = execFileSync(
  "git",
  ["ls-files", "src", "messages", "docs/contracts/back-navigation.json"],
  { encoding: "utf8" },
)
  .trim()
  .split("\n");
const fingerprint = () => {
  const hash = createHash("sha256");
  for (const path of files) {
    hash.update(path);
    hash.update(readFileSync(path));
  }
  return hash.digest("hex");
};
const sourceBefore = fingerprint();
const results = [];
for (const [name, command] of [
  ["navigation", ["pnpm", "check:navigation"]],
  ["lint", ["pnpm", "lint"]],
  ["typecheck", ["pnpm", "typecheck"]],
  ["format", ["pnpm", "format:check"]],
]) {
  const fd = openSync(`${dir}/${name}.log`, "w");
  let result;
  try {
    result = spawnSync(command[0], command.slice(1), {
      env: {
        ...process.env,
        VITEST_MAX_WORKERS: "1",
        PATH: `${resolve(".cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64")}:${process.env.PATH}`,
      },
      stdio: ["ignore", fd, fd],
    });
  } finally {
    closeSync(fd);
  }
  results.push({
    name,
    command,
    exitCode: result.status,
    error: result.error?.message,
  });
  console.log(`${name}: exit ${result.status}`);
  if (result.status !== 0) break;
}
const unchanged = fingerprint() === sourceBefore;
writeFileSync(
  `${dir}/static-checks.json`,
  JSON.stringify(
    {
      sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim(),
      sourceHash: sourceBefore,
      sourceUnchanged: unchanged,
      checks: results,
    },
    null,
    2,
  ) + "\n",
);
if (!unchanged || results.some((r) => r.exitCode !== 0)) process.exitCode = 1;
