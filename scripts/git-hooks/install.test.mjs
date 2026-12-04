import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";

for (const { name, git, env, installed } of [
  { name: "clones", git: "directory", env: {}, installed: true },
  { name: "linked worktrees", git: "file", env: {}, installed: true },
  { name: "CI", git: "directory", env: { CI: "" }, installed: false },
  { name: "Vercel", git: "directory", env: { VERCEL: "1" }, installed: false },
  { name: "source archives", env: {}, installed: false },
]) {
  await test(`hook installation in ${name}`, ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), "industrial-install-hooks-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, "scripts/git-hooks"), { recursive: true });
    mkdirSync(join(root, "node_modules/lefthook/bin"), { recursive: true });
    if (git === "directory") mkdirSync(join(root, ".git"));
    if (git === "file")
      writeFileSync(
        join(root, ".git"),
        "gitdir: ../main/.git/worktrees/example\n",
      );

    const script = join(root, "scripts/git-hooks/install.mjs");
    const marker = join(root, "installed");
    copyFileSync(new URL("./install.mjs", import.meta.url), script);
    writeFileSync(
      join(root, "node_modules/lefthook/bin/index.js"),
      `
      require("node:fs").writeFileSync("installed", process.argv[2]);
    `,
    );
    const result = spawnSync(process.execPath, [script], {
      cwd: tmpdir(),
      env,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(marker), installed);
    if (installed) assert.equal(readFileSync(marker, "utf8"), "install");
  });
}
