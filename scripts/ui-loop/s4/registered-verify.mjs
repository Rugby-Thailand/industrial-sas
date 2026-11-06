// Offline-only evidence phase. Run through the shared wrapper; never invokes
// registered-fixture's CLI or loads environment/auth/real-backend fixtures.
import { spawnSync, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readdirSync,
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
} from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { helperHash } from "./registered-fixture.mjs";
const directory = "scripts/ui-loop/s4";
const paths = readdirSync(directory)
  .filter((name) => name.startsWith("registered-") && name.endsWith(".mjs"))
  .sort()
  .map((name) => `${directory}/${name}`);
const digest = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
const hashes = () =>
  Object.fromEntries(paths.map((path) => [path, digest(path)]));
const before = hashes();
const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const log = "output/ui-loop/s4/registered-review-final.log";
const fd = openSync(log, "w");
const command = [
  "--test",
  "--test-concurrency=1",
  "--test-reporter=spec",
  `${directory}/registered-guards.test.mjs`,
  `${directory}/registered-workers.test.mjs`,
];
let result;
try {
  result = spawnSync(process.execPath, command, {
    env: { ...process.env, VITEST_MAX_WORKERS: "1" },
    stdio: ["ignore", fd, fd],
    timeout: 60000,
  });
} finally {
  closeSync(fd);
}
const contents = readFileSync(log, "utf8");
const counts = Object.fromEntries(
  ["tests", "pass", "fail", "cancelled"].map((name) => [
    name,
    Number(contents.match(new RegExp(`ℹ ${name} (\\d+)`))?.[1] ?? NaN),
  ]),
);
const sourceUnchanged = isDeepStrictEqual(before, hashes());
const receipt = {
  sourceCommit,
  helperHash: helperHash(),
  files: before,
  sourceUnchanged,
  command: [process.execPath, ...command],
  exitCode: result.status,
  signal: result.signal,
  error: result.error?.message,
  counts,
  log,
  logSha256: digest(log),
  fixtureExecution: false,
  backendAccess:
    "Only disposable in-memory loopback servers; no auth or real backend",
  window: "CLOSED",
};
writeFileSync(
  "output/ui-loop/s4/registered-review-final.json",
  JSON.stringify(receipt, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    exitCode: result.status,
    counts,
    sourceUnchanged,
    helperHash: receipt.helperHash,
  }),
);
if (
  result.status !== 0 ||
  !sourceUnchanged ||
  counts.tests !== 21 ||
  counts.pass !== 21 ||
  counts.fail ||
  counts.cancelled
)
  process.exitCode = 1;
