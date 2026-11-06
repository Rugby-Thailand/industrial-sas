// Immutable source evidence, not a checkout. All paths come from tracked files.
// Run after capture on the exact built source, before beginning the next loop.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
const dir = resolve(process.argv[2] ?? "output/ui-loop/s4/loop-0");
if (existsSync(`${dir}/source-identity.json`))
  throw Error("Source snapshot already frozen");
const files = execFileSync("git", ["ls-files", "src", "messages", "convex"], {
  encoding: "utf8",
})
  .trim()
  .split("\n");
const app = createHash("sha256");
const records = [];
for (const path of files) {
  const contents = readFileSync(path);
  if (path.startsWith("src/") || path.startsWith("messages/")) {
    app.update(path);
    app.update(contents);
  }
  const destination = `${dir}/source/${path}`;
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, contents, { flag: "wx", mode: 0o444 });
  records.push({
    path,
    sha256: createHash("sha256").update(contents).digest("hex"),
  });
}
const identity = {
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  appHash: app.digest("hex"),
  trackedChanges: execFileSync(
    "git",
    ["diff", "--name-only", "HEAD", "--", "src", "messages", "convex"],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .filter(Boolean),
  createdAt: new Date().toISOString(),
  files: records,
};
writeFileSync(
  `${dir}/source-identity.json`,
  JSON.stringify(identity, null, 2) + "\n",
  { flag: "wx", mode: 0o444 },
);
console.log(
  JSON.stringify({
    sourceCommit: identity.sourceCommit,
    appHash: identity.appHash,
    trackedChanges: identity.trackedChanges,
    files: records.length,
  }),
);
