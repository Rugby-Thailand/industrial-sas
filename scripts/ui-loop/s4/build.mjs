// Run with the shared machine lock. Preserve tsconfig bytes, including on TERM.
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
} from "node:fs";
const dir = process.argv[2] ?? "output/ui-loop/s4/loop-0";
mkdirSync(dir, { recursive: true });
const before = readFileSync("tsconfig.json");
writeFileSync(`${dir}/tsconfig-before.json`, before);
const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const files = execFileSync("git", ["ls-files", "src", "messages"], {
  encoding: "utf8",
})
  .trim()
  .split("\n");
const appHash = () => {
  const hash = createHash("sha256");
  for (const path of files) {
    hash.update(path);
    hash.update(readFileSync(path));
  }
  return hash.digest("hex");
};
const sourceHash = appHash();
const fd = openSync(`${dir}/build.log`, "w");
let child, interrupted, result;
const stop = (signal) => {
  interrupted = signal;
  child?.kill(signal);
};
const term = () => stop("SIGTERM"),
  interrupt = () => stop("SIGINT");
process.on("SIGTERM", term);
process.on("SIGINT", interrupt);
try {
  result = await new Promise((resolve) => {
    child = spawn("pnpm", ["exec", "next", "build", "--webpack"], {
      env: {
        ...process.env,
        NEXT_DIST_DIR: ".next-loop",
        NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3174",
      },
      stdio: ["ignore", fd, fd],
    });
    child.on("error", (error) =>
      resolve({ exitCode: 1, error: error.message }),
    );
    child.on("close", (code, signal) =>
      resolve({ exitCode: code ?? 1, signal }),
    );
  });
} finally {
  writeFileSync("tsconfig.json", before);
  closeSync(fd);
  process.off("SIGTERM", term);
  process.off("SIGINT", interrupt);
}
const sourceUnchanged = sourceHash === appHash();
const report = {
  ...result,
  interrupted,
  sourceCommit,
  appHash: sourceHash,
  sourceUnchanged,
  distDir: ".next-loop",
  ...(result.exitCode === 0
    ? { buildId: readFileSync(".next-loop/BUILD_ID", "utf8").trim() }
    : {}),
  tsconfigRestored: readFileSync("tsconfig.json").equals(before),
};
writeFileSync(
  `${dir}/build-result.json`,
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report));
process.exitCode = sourceUnchanged && !interrupted ? result.exitCode : 1;
