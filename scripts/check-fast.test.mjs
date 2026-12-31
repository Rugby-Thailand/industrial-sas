import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  affectsEveryFile,
  checkFast,
  parseArguments,
  selectFiles,
  selectGates,
} from "./check-fast.mjs";

const gitIn =
  (cwd) =>
  (...args) =>
    execFileSync("git", args, {
      cwd,
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.invalid",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.invalid",
      },
      stdio: "pipe",
    });
const writeIn =
  (cwd) =>
  (file, text = file) => {
    mkdirSync(join(cwd, dirname(file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  };

describe("check:fast file selection", () => {
  it("includes committed, staged, unstaged and untracked changes since the merge base", () => {
    const cwd = mkdtempSync(join(tmpdir(), "check-fast-"));
    const git = gitIn(cwd);
    const write = writeIn(cwd);

    try {
      git("init", "--quiet", "--template=");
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

describe("check:fast last green run", () => {
  let root, cwd, git, write, stateFile;

  // Runs the selection with stand-in checks. `selected` stays undefined when
  // the checks never start.
  async function check(
    argv = [],
    { directory = cwd, passes = true, during } = {},
  ) {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    let selected;
    try {
      const passed = await checkFast(directory, argv, async (selection) => {
        selected = selection.changed;
        during?.();
        return passes;
      });
      return { header: log.mock.calls.flat().join("\n"), passed, selected };
    } finally {
      log.mockRestore();
    }
  }

  // A work branch with one committed change, as `origin/main` stays behind.
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "check-fast-green-"));
    cwd = join(root, "checkout");
    mkdirSync(cwd);
    git = gitIn(cwd);
    write = writeIn(cwd);
    stateFile = join(cwd, ".git/check-fast.json");
    git("init", "--quiet", "--template=");
    for (const file of ["kept.ts", "other.ts", "package.json"]) write(file);
    git("add", ".");
    git("commit", "-qm", "Base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("switch", "-qc", "work");
    write("branch.ts");
    git("add", ".");
    git("commit", "-qm", "Change on the work branch");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("skips an unchanged tree until --full, also after a commit", async () => {
    write("other.ts", "edited");
    const first = await check();
    expect(first.selected).toEqual(["branch.ts", "other.ts"]);
    expect(first.header).toContain("no green run saved yet");

    git("commit", "-qam", "Commit the checked edit");
    const second = await check();
    expect(second).toMatchObject({ passed: true, selected: undefined });
    expect(second.header).toContain("unchanged since the last green run");

    const full = await check(["--full"]);
    expect(full.selected).toEqual(["branch.ts", "other.ts"]);
    expect(full.header).toContain("--full");
  });

  it("selects an edit, and nothing once it returns to the green content", async () => {
    await check();
    write("kept.ts", "edited");
    const edited = await check([], { passes: false });
    expect(edited.selected).toEqual(["kept.ts"]);
    expect(edited.header).toContain("1 changed paths (since the last green");

    write("kept.ts");
    expect((await check()).selected).toBeUndefined();
  });

  it("sees a same-length edit made in the same second as staging", async () => {
    const staged = new Date("2026-01-01");
    const setTime = (file) => utimesSync(join(cwd, file), staged, staged);
    git("config", "core.trustctime", "false");
    write("kept.ts", "one");
    setTime("kept.ts");
    git("add", "kept.ts");
    setTime(".git/index");
    await check();
    write("kept.ts", "two");
    setTime("kept.ts");
    expect((await check()).selected).toEqual(["kept.ts"]);
  });

  it("keeps failing files selected", async () => {
    expect((await check([], { passes: false })).passed).toBe(false);
    expect((await check()).header).toContain("no green run saved yet");

    write("kept.ts", "broken");
    await check([], { passes: false });
    write("other.ts", "edited");
    expect((await check()).selected).toEqual(["kept.ts", "other.ts"]);
    expect((await check()).selected).toBeUndefined();
  });

  it("selects new untracked, deleted and renamed files", async () => {
    write("[locale]/page.ts");
    await check();
    write("[locale]/new page.ts");
    write("notes.md");
    write("notes.txt");
    rmSync(join(cwd, "[locale]/page.ts"));
    git("mv", "kept.ts", "renamed.ts");
    rmSync(join(cwd, "other.ts"));
    expect((await check()).selected).toEqual([
      "[locale]/new page.ts",
      "[locale]/page.ts",
      "kept.ts",
      "notes.md",
      "other.ts",
      "renamed.ts",
    ]);
    expect((await check()).selected).toBeUndefined();
  });

  it("returns to the merge base when a shared config changed", async () => {
    await check();
    write("package.json", "changed");
    const { header, selected } = await check();
    expect(selected).toEqual(["branch.ts", "package.json"]);
    expect(header).toContain("package.json changed since the last green run");
  });

  it("returns to the merge base once main is merged in", async () => {
    await check();
    git("switch", "-qc", "upstream", "origin/main");
    write("upstream.ts");
    git("add", ".");
    git("commit", "-qm", "Advance main");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("switch", "-q", "work");
    expect((await check()).selected).toBeUndefined();

    git("merge", "-q", "--no-edit", "origin/main");
    const { header, selected } = await check();
    expect(selected).toEqual(["branch.ts"]);
    expect(header).toContain("the merge base moved");
  });

  it("returns to the merge base when the saved state can't be used", async () => {
    write("other.ts", "only in the green tree");
    await check();
    const { tree } = JSON.parse(readFileSync(stateFile, "utf8"));
    rmSync(join(cwd, ".git/objects", tree.slice(0, 2), tree.slice(2)));
    write("other.ts", "edited");
    const missing = await check([], { passes: false });
    expect(missing.selected).toEqual(["branch.ts", "other.ts"]);
    expect(missing.header).toContain("no longer has the last green tree");

    writeFileSync(stateFile, "{");
    const unreadable = await check();
    expect(unreadable.selected).toEqual(["branch.ts", "other.ts"]);
    expect(unreadable.header).toContain("unreadable");
  });

  it("neither reads nor saves the state for explicit paths or --base", async () => {
    await check();
    const saved = readFileSync(stateFile, "utf8");
    expect((await check(["kept.ts"])).selected).toEqual(["kept.ts"]);
    expect((await check(["--base", "origin/main"])).selected).toEqual([
      "branch.ts",
    ]);
    write("kept.ts", "edited");
    await check(["kept.ts"]);
    await check(["--base=origin/main"]);
    expect(readFileSync(stateFile, "utf8")).toBe(saved);
    expect((await check()).selected).toEqual(["kept.ts"]);
  });

  it("keeps an edit made while the checks run selected", async () => {
    await check([], { during: () => write("kept.ts", "edited") });
    expect((await check()).selected).toEqual(["kept.ts"]);
  });

  it("leaves the real index unchanged", async () => {
    write("kept.ts", "staged");
    git("add", "kept.ts");
    write("kept.ts", "unstaged");
    write("untracked.ts");
    rmSync(join(cwd, "other.ts"));
    const index = readFileSync(join(cwd, ".git/index"));
    await check();
    write("untracked.ts", "edited");
    await check();
    expect(readFileSync(join(cwd, ".git/index")).equals(index)).toBe(true);
  });

  it("keeps a separate state for each linked worktree", async () => {
    const linked = join(root, "linked");
    git("worktree", "add", "-q", "-b", "linked", linked);
    await check();
    const first = await check([], { directory: linked });
    expect(first.header).toContain("no green run saved yet");
    writeIn(linked)("kept.ts", "edited");
    expect((await check([], { directory: linked })).selected).toEqual([
      "kept.ts",
    ]);
    expect((await check()).selected).toBeUndefined();
  });
});

describe("check:fast guard selection", () => {
  it("knows which inputs affect every file", () => {
    const shared = [
      "package.json",
      "pnpm-lock.yaml",
      "vitest.config.mts",
      "vitest.setup.ts",
      "eslint.config.mjs",
      ".oxlintrc.json",
      ".prettierrc.json",
      ".prettierignore",
      ".gitignore",
      "tsconfig.json",
      "convex/tsconfig.json",
      "scripts/check-fast.mjs",
    ];
    expect(
      [
        ...shared,
        "messages/th/common.json",
        "scripts/check-fast.test.mjs",
        "src/lib/navigation.ts",
      ].filter(affectsEveryFile),
    ).toEqual(shared);
  });

  it("matches graph roots, literal route paths, and policy inputs", () => {
    const graph = [
      "src/features/purchasing/OrderReceiving.tsx",
      "src/features/hr/HrShared.tsx",
      "src/components/shell/search/SearchDialog.tsx",
      "src/lib/navigation.ts",
      "src/app/[locale]/(desktop)/finished-goods/new/page.tsx",
      "src/app/[locale]/(desktop)/hr/employees/page.tsx",
      "dependency-cruiser.config.mjs",
      "docs/architecture/module-map.md",
    ];
    expect(
      selectGates([
        ...graph,
        "src/features-old/file.ts",
        "src/app/[locale]/(desktop)/hr/page.tsx",
        "README.md",
      ]).graph,
    ).toEqual(graph);
  });
});
