import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { selectGates } from "../../check-fast.mjs";

const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });

const updates = readFileSync(0, "utf8").trim().split("\n").filter(Boolean);
const remote = process.argv[2];
const zeroOid = /^0+$/;
const paths = new Set();
let historyUnavailable = false;

for (const update of updates) {
  const [, localOid, , remoteOid] = update.split(" ");
  if (zeroOid.test(localOid)) continue; // Deletion contains no commits.
  const localType = git("cat-file", "-t", `${localOid}^{}`).trim();
  if (localType !== "commit") continue; // Tags can point to trees or blobs.

  const range = [localOid];
  if (zeroOid.test(remoteOid)) {
    // A new ref has no old SHA. Exclude commits known to be on the remote.
    if (remote) range.push("--not", `--remotes=${remote}`);
  } else {
    const oldCommit = spawnSync(
      "git",
      ["rev-parse", "--verify", `${remoteOid}^{commit}`],
      { encoding: "utf8" },
    );
    if (oldCommit.status !== 0) {
      historyUnavailable = true;
      break;
    }
    range.push(`^${oldCommit.stdout.trim()}`);
  }

  // A net diff can hide inputs touched and then reverted within the push.
  const changed = git(
    "log",
    "--format=",
    "--name-only",
    "--no-renames",
    "--diff-merges=first-parent",
    "-z",
    ...range,
    "--",
  );
  for (const path of changed.split("\0").filter(Boolean)) paths.add(path);
}

const { navigation } = selectGates([...paths]);
if (navigation.length || historyUnavailable) {
  const result = spawnSync("pnpm", ["check:navigation"], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} else {
  console.log(
    "Back navigation check skipped. Pushed commits touch no Back inputs.",
  );
}
