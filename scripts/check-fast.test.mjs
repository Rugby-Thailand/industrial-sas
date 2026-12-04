import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseArguments, selectFiles, selectGates } from "./check-fast.mjs";

describe("check:fast file selection", () => {
  it("includes committed, staged, unstaged and untracked changes since the merge base", () => {
    const cwd = mkdtempSync(join(tmpdir(), "check-fast-"));
    const git = (...args) =>
      execFileSync("git", args, {
        cwd,
        env: {
          ...process.env,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
        },
        stdio: "pipe",
      });
    const write = (file, text = file) => {
      mkdirSync(join(cwd, dirname(file)), { recursive: true });
      writeFileSync(join(cwd, file), text);
    };

    try {
      git("init", "--quiet", "--template=");
      git("config", "user.name", "Test");
      git("config", "user.email", "test@example.invalid");
      git("config", "commit.gpgsign", "false");
      write(".gitignore", "scratch.md\n");
      write("unstaged.ts");
      write("staged then reverted.ts");
      write("src/app/removed/page.tsx");
      git("add", ".");
      git("commit", "-qm", "Base");
      git("branch", "comparison");

      write("only-on-base.ts");
      git("add", "only-on-base.ts");
      git("commit", "-qm", "Advance comparison");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      git("switch", "-q", "comparison");

      write("committed.ts");
      git("add", "committed.ts");
      git("commit", "-qm", "Change on the work branch");
      git("rm", "-q", "src/app/removed/page.tsx");
      write("staged.ts");
      write("staged then reverted.ts", "staged edit");
      git("add", "staged.ts", "staged then reverted.ts");
      write("staged then reverted.ts");
      write("unstaged.ts", "working tree edit");
      write("untracked with a space.ts");
      write("scratch.md");

      const selected = selectFiles(cwd, parseArguments([]));
      const existing = [
        "committed.ts",
        "staged then reverted.ts",
        "staged.ts",
        "unstaged.ts",
        "untracked with a space.ts",
      ];
      expect(selected).toEqual({
        changed: [...existing, "src/app/removed/page.tsx"].sort(),
        existing,
      });
      expect(selectGates(selected.changed).navigation).toEqual([
        "src/app/removed/page.tsx",
      ]);
      expect(
        selectFiles(cwd, parseArguments(["--base", "HEAD"])).existing,
      ).toEqual(existing.filter((file) => file !== "committed.ts"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("uses explicit paths without needing Git state or a valid base", () => {
    const cwd = mkdtempSync(join(tmpdir(), "check-fast-explicit-"));
    try {
      writeFileSync(join(cwd, "-source.ts"), "");
      writeFileSync(join(cwd, "unrelated.ts"), "");
      const args = parseArguments([
        "--base=missing",
        "--",
        "-source.ts",
        "./-source.ts",
        "deleted.ts",
      ]);
      expect(selectFiles(cwd, args)).toEqual({
        changed: ["-source.ts", "deleted.ts"],
        existing: ["-source.ts"],
      });
      expect(() => selectFiles(cwd, parseArguments(["../outside.ts"]))).toThrow(
        "inside the worktree",
      );
      expect(() => parseArguments(["--base"])).toThrow("requires a Git ref");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("check:fast guard selection", () => {
  it("matches graph roots, literal route paths, and policy inputs", () => {
    const graph = [
      "src/features/purchasing/OrderReceiving.tsx",
      "src/components/shell/search/SearchDialog.tsx",
      "src/app/[locale]/(desktop)/master-data/storage-layouts/new/page.tsx",
      "src/app/[locale]/(desktop)/finished-goods/new/page.tsx",
      "src/app/[locale]/(desktop)/hr/employees/page.tsx",
      "dependency-cruiser.config.mjs",
      "docs/architecture/module-map.md",
    ];
    expect(
      selectGates([
        ...graph,
        "src/features/purchasing-old/file.ts",
        "README.md",
      ]).graph,
    ).toEqual(graph);
  });

  it("matches route files, the Back inventory, the rule and its shared runtime owners", () => {
    const navigation = [
      "src/app/[locale]/(desktop)/dashboard/loading.tsx",
      "docs/contracts/back-navigation.json",
      "docs/contracts/back-navigation.md",
      "scripts/ci/check-navigation-contract.mjs",
      "scripts/eslint/navigation-analysis.mjs",
      "src/components/navigation/NavigationGuardProvider.tsx",
      "src/components/ui/ConfirmDialog.tsx",
      "src/hooks/useWorkflowStep.ts",
      "src/lib/browser/appHistoryMarkers.ts",
      "src/i18n/navigationClient.tsx",
    ];
    expect(
      selectGates([
        ...navigation,
        "src/features/hr/unrelated.ts",
        "scripts/eslint/unrelated.mjs",
      ]).navigation,
    ).toEqual(navigation);
  });
});
