// Tie each current-loop browser phase to the production build and owned server.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export function applicationHash() {
  const paths = execFileSync("git", ["ls-files", "src", "messages"], {
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  const hash = createHash("sha256");
  for (const path of paths) {
    hash.update(path);
    hash.update(readFileSync(path));
  }
  return hash.digest("hex");
}

export function buildEvidence(dir, { requireServer = true } = {}) {
  const build = JSON.parse(readFileSync(`${dir}/build-result.json`, "utf8"));
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const buildId = readFileSync(".next-loop/BUILD_ID", "utf8").trim();
  const appHash = applicationHash();
  if (
    build.exitCode !== 0 ||
    !build.sourceUnchanged ||
    !build.tsconfigRestored ||
    build.sourceCommit !== sourceCommit ||
    build.buildId !== buildId ||
    build.appHash !== appHash
  )
    throw Error(
      "Current source does not match this loop's successful production build",
    );
  const evidence = { sourceCommit, appHash, buildId };
  if (requireServer) {
    const server = JSON.parse(readFileSync(`${dir}/server-build.json`, "utf8"));
    if (
      server.endedAt ||
      server.buildId !== buildId ||
      server.appHash !== appHash ||
      server.sourceCommit !== sourceCommit ||
      server.port !== 3174
    )
      throw Error("Owned Stage 4 server does not match this loop's build");
    process.kill(server.pid, 0); // Existence check only; sends no signal.
    evidence.serverPid = server.pid;
    evidence.serverStartedAt = server.startedAt;
  }
  return evidence;
}
