// One bounded production build phase under /tmp/industrial-ui-heavy.py.
// Baseline .next-loop and its independent preservation copy are never overwritten.
import { spawnSync, execFileSync } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  readdirSync,
} from "node:fs";
import { resolve } from "node:path";
import { sha256 } from "./recorded-build.mjs";
const loop = process.argv[2];
if (!/^[1-9]\d*$/.test(loop ?? ""))
  throw Error("Only new positive loops may build here");
const dir = `output/ui-loop/s3/loop-${loop}`;
mkdirSync(dir, { recursive: true });
const distDir = `${dir}/app-build`;
if (existsSync(resolve(distDir, "BUILD_ID")))
  throw Error("Never overwrite a completed recorded build; select a new loop");
const sourcePaths = execFileSync(
  "git",
  [
    "ls-files",
    "-z",
    "src",
    "messages",
    "convex",
    "public",
    "next.config.ts",
    "package.json",
    "pnpm-lock.yaml",
    "postcss.config.mjs",
    "tsconfig.json",
    "next-env.d.ts",
    "pnpm-workspace.yaml",
  ],
  { encoding: "utf8" },
)
  .split("\0")
  .filter(Boolean)
  .sort();
execFileSync("git", ["diff", "--quiet", "HEAD", "--", ...sourcePaths]);
const files = Object.fromEntries(
  sourcePaths.map((p) => [p, sha256(readFileSync(p))]),
);
const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const tsconfig = readFileSync("tsconfig.json");
const attemptPath = `${dir}/build-attempt-${Date.now()}.json`;
const attempt = {
  sourceCommit,
  files,
  distDir,
  startedAt: new Date().toISOString(),
  tsconfigSha256: sha256(tsconfig),
};
writeFileSync(attemptPath, JSON.stringify(attempt, null, 2) + "\n");
const checker = resolve(".cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64/bun");
const preflight = spawnSync(checker, ["--check", "--no-pretty"], {
  stdio: "inherit",
  timeout: 120_000,
});
if (preflight.status !== 0) {
  writeFileSync(
    attemptPath,
    JSON.stringify(
      {
        ...attempt,
        preflightExitCode: preflight.status,
        tsconfigRestored: true,
      },
      null,
      2,
    ) + "\n",
  );
  throw Error(`Pinned typecheck preflight failed: ${preflight.status}`);
}
let code;
try {
  const build = spawnSync("pnpm", ["exec", "next", "build", "--webpack"], {
    env: {
      ...process.env,
      NEXT_DIST_DIR: distDir,
      NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3173",
    },
    stdio: "inherit",
    timeout: 12 * 60_000,
  });
  code = build.status ?? 1;
  if (code !== 0) throw Error(`Production build failed: ${code}`);
} finally {
  writeFileSync("tsconfig.json", tsconfig);
  writeFileSync(
    attemptPath,
    JSON.stringify(
      {
        ...attempt,
        buildFinishedAt: new Date().toISOString(),
        buildExitCode: code ?? null,
        tsconfigRestored:
          Buffer.compare(readFileSync("tsconfig.json"), tsconfig) === 0,
      },
      null,
      2,
    ) + "\n",
  );
}
for (const [p, digest] of Object.entries(files))
  if (sha256(readFileSync(p)) !== digest)
    throw Error(`Source changed during build: ${p}`);
const buildId = readFileSync(resolve(distDir, "BUILD_ID"), "utf8").trim();
writeFileSync(
  `${dir}/build-source.json`,
  JSON.stringify({ files, buildId, distDir, sourceCommit }, null, 2) + "\n",
);
const check = spawnSync(
  resolve(".cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64/bun"),
  ["--check", "--no-pretty"],
  { stdio: "inherit", timeout: 120_000 },
);
writeFileSync(
  `${dir}/build-receipt.json`,
  JSON.stringify(
    {
      sourceCommit,
      buildId,
      distDir,
      buildExitCode: code,
      typecheckExitCode: check.status,
      tsconfigRestored:
        Buffer.compare(readFileSync("tsconfig.json"), tsconfig) === 0,
    },
    null,
    2,
  ) + "\n",
);
process.exitCode = check.status ?? 1;

if (check.status === 0) {
  const buildFiles = {};
  function inventory(dir, prefix = "") {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const relative = prefix + entry.name;
      if (entry.isDirectory())
        inventory(resolve(dir, entry.name), relative + "/");
      else if (entry.isFile())
        buildFiles[relative] = sha256(readFileSync(resolve(dir, entry.name)));
      else throw Error("Unexpected build file type");
    }
  }
  inventory(resolve(distDir));
  writeFileSync(
    `${dir}/build-identity.json`,
    JSON.stringify(
      {
        sourceCommit,
        buildId,
        buildSourceSha256: sha256(readFileSync(`${dir}/build-source.json`)),
        helperSha256: sha256(readFileSync(import.meta.filename)),
        buildFiles,
        completedAt: new Date().toISOString(),
      },
      null,
      2,
    ) + "\n",
    { flag: "wx", mode: 0o444 },
  );
}
