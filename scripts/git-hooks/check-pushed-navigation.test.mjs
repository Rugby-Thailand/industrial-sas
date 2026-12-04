import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { fileURLToPath } from "node:url";

await test("the navigation gate checks pushed commits, including reverted inputs", ({
  onTestFinished,
}) => {
  const root = mkdtempSync(join(tmpdir(), "industrial-push-navigation-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    PATH: `${root}:${process.env.PATH}`,
    GIT_AUTHOR_NAME: "Hook fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.test",
    GIT_COMMITTER_NAME: "Hook fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.test",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, env, encoding: "utf8" }).trim();
  const push = (local, remote) => {
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(
          new URL("./pre-push/check-navigation.mjs", import.meta.url),
        ),
        "origin",
      ],
      {
        cwd: root,
        env,
        input: `refs/heads/topic ${local} refs/heads/topic ${remote}\n`,
        encoding: "utf8",
      },
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const commit = () => {
    git("add", "src", "notes.md");
    git("commit", "-qm", "Fixture update");
    return git("rev-parse", "HEAD");
  };

  git("init", "-q");
  writeFileSync(join(root, "pnpm"), '#!/bin/sh\nprintf "run %s\\n" "$1"\n', {
    mode: 0o700,
  });
  mkdirSync(join(root, "src/app"), { recursive: true });
  writeFileSync(join(root, "src/app/page.tsx"), "base");
  writeFileSync(join(root, "notes.md"), "base");
  const base = commit();
  git("update-ref", "refs/remotes/origin/main", base);

  writeFileSync(join(root, "notes.md"), "changed");
  const docs = commit();
  const zero = "0".repeat(base.length);
  assert.match(push(docs, base), /skipped/);
  assert.match(push(docs, zero), /skipped/);
  assert.match(push(zero, base), /skipped/);

  writeFileSync(join(root, "src/app/page.tsx"), "changed");
  commit();
  writeFileSync(join(root, "src/app/page.tsx"), "base");
  const reverted = commit();
  assert.equal(git("diff", "--name-only", docs, reverted), "");
  assert.equal(push(reverted, docs), "run check:navigation");
  assert.equal(push(reverted, zero), "run check:navigation");
});
