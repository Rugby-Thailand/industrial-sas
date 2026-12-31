import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

import {
  frontendSeamRoots,
  graphEntryPoints,
} from "../dependency-cruiser.config.mjs";

const scriptFile = /\.[cm]?[jt]sx?$/;
const relatedInput = /\.(?:[cm]?[jt]sx?|css|json)$/;
// New files worth recording: large untracked captures stay out of Git's objects.
const recordedInput = /\.(?:[cm]?[jt]sx?|css|json|md|ya?ml)$/;
// A change to one of these can change the result for files nobody edited.
const sharedInputs = [
  /^(?:package\.json|pnpm-lock\.yaml|scripts\/check-fast\.mjs)$/,
  /^vitest\.(?:config\.[^/]+|setup\.ts)$/,
  /^(?:eslint\.config\.[^/]+|\.oxlintrc\.json)$/,
  /^(?:\.prettierrc[^/]*|prettier\.config\.[^/]+|\.prettierignore|\.gitignore)$/,
  /(?:^|\/)tsconfig[^/]*\.json$/,
];
const graphInputs = [
  ...graphEntryPoints,
  ...frontendSeamRoots,
  "convex",
  "dependency-cruiser.config.mjs",
  "dependency-cruiser.cycles.mjs",
  "docs/architecture/module-map.md",
  "scripts/ci/check-graph.mjs",
  "scripts/ci/check-graph-rule-docs.mjs",
  "scripts/ci/feature-seams.mjs",
  "scripts/ci/architecture-baseline.json",
  "tsconfig.json",
];

export function parseArguments(args) {
  let base = "origin/main";
  let customBase = false;
  let full = false;
  const files = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--") {
      files.push(...args.slice(index + 1));
      break;
    }
    if (arg === "--base" || arg.startsWith("--base=")) {
      base = arg === "--base" ? args[++index] : arg.slice("--base=".length);
      if (!base || base.startsWith("-"))
        throw new Error("--base requires a Git ref");
      customBase = true;
    } else if (arg === "--full") {
      full = true;
    } else if (arg.startsWith("-")) {
      throw new Error(
        `Unknown argument ${arg}. Use -- before filenames that start with a dash.`,
      );
    } else {
      files.push(arg);
    }
  }
  // Only a default run reads or saves the last green state.
  return { base, files, full, isDefault: !customBase && !files.length };
}

function gitIn(cwd, env) {
  return (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: { ...process.env, ...env },
      maxBuffer: 16 * 1024 * 1024,
      stdio: "pipe",
    });
}

const names = (output) => output.split("\0").filter(Boolean);
const diffNames = (git, ...range) =>
  names(git("diff", "--name-only", "--no-renames", "-z", ...range, "--"));
const untracked = (git) =>
  names(git("ls-files", "--others", "--exclude-standard", "-z"));

export function selectFiles(cwd, { base, files }) {
  const git = gitIn(cwd);
  const paths = files.length
    ? files.map((file) => {
        const path = relative(cwd, resolve(cwd, file));
        if (
          !path ||
          path === ".." ||
          path.startsWith(`..${sep}`) ||
          isAbsolute(path)
        ) {
          throw new Error(`Expected a file inside the worktree: ${file}`);
        }
        return path.split(sep).join("/");
      })
    : [
        diffNames(git, git("merge-base", "HEAD", base).trim(), "HEAD"),
        diffNames(git, "--cached"),
        diffNames(git),
        untracked(git),
      ].flat();
  return splitExisting(cwd, paths);
}

function splitExisting(cwd, paths) {
  // Keep removed paths for gate selection. File-based tools read the worktree.
  const changed = [...new Set(paths)].sort();
  const existing = changed.filter((file) => {
    try {
      return lstatSync(resolve(cwd, file), { throwIfNoEntry: false })?.isFile();
    } catch (error) {
      // A removed directory may have been replaced by a file.
      if (error.code !== "ENOTDIR") throw error;
      return false;
    }
  });
  return { changed, existing };
}

// Records the working tree as a Git tree without touching the real index.
function snapshot(cwd, gitDirectory) {
  const directory = mkdtempSync(join(tmpdir(), "check-fast-index-"));
  try {
    const index = join(directory, "index");
    const source = join(gitDirectory, "index");
    const { atime, mtime } = statSync(source);
    copyFileSync(source, index);
    // Git compares this time with file times to catch an edit made right after
    // staging. A newer copy would hide it.
    utimesSync(index, atime, mtime);
    const git = gitIn(cwd, { GIT_INDEX_FILE: index });
    git("add", "--update");
    const added = untracked(git).filter((file) => recordedInput.test(file));
    git("update-index", "--add", "--remove", "--replace", "--", ...added);
    return git("write-tree").trim();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function affectsEveryFile(path) {
  return sharedInputs.some((pattern) => pattern.test(path));
}

// Returns the paths changed since the last green run, or why it can't be used.
function changedSinceGreen(git, stateFile, current) {
  let tree, mergeBase;
  try {
    ({ tree, mergeBase } = JSON.parse(readFileSync(stateFile, "utf8")));
  } catch (error) {
    return {
      reason:
        error.code === "ENOENT"
          ? "no green run saved yet"
          : "the saved green run is unreadable",
    };
  }
  if (mergeBase !== current.mergeBase)
    return { reason: "the merge base moved since the last green run" };
  let paths;
  try {
    paths = diffNames(git, tree, current.tree);
  } catch {
    return { reason: "Git no longer has the last green tree" };
  }
  const shared = paths.find(affectsEveryFile);
  return shared
    ? { reason: `${shared} changed since the last green run` }
    : { paths };
}

export async function checkFast(cwd, argv, runChecks) {
  const args = parseArguments(argv);
  const mergeBaseSource = `merge base with ${args.base} plus working tree`;

  if (!args.isDefault) {
    const selection = selectFiles(cwd, args);
    console.log(
      `check:fast — ${selection.changed.length} changed paths (${args.files.length ? "explicit selection" : mergeBaseSource})`,
    );
    return runChecks(selection);
  }

  const git = gitIn(cwd);
  const gitDirectory = resolve(cwd, git("rev-parse", "--git-dir").trim());
  const stateFile = join(gitDirectory, "check-fast.json");
  // Taken before the checks, so an edit made while they run stays selected.
  const current = {
    tree: snapshot(cwd, gitDirectory),
    mergeBase: git("merge-base", "HEAD", args.base).trim(),
  };
  const { paths, reason } = args.full
    ? { reason: "--full" }
    : changedSinceGreen(git, stateFile, current);
  if (paths?.length === 0) {
    console.log(
      "check:fast — unchanged since the last green run (--full checks the whole branch again)",
    );
    return true;
  }
  const selection = paths ? splitExisting(cwd, paths) : selectFiles(cwd, args);
  console.log(
    `check:fast — ${selection.changed.length} changed paths (${paths ? "since the last green run" : `${mergeBaseSource}; ${reason}`})`,
  );
  const passed = await runChecks(selection);
  if (passed) writeFileSync(stateFile, JSON.stringify(current));
  return passed;
}

export function selectGates(paths) {
  return {
    graph: paths.filter((file) =>
      graphInputs.some(
        (entry) => file === entry || file.startsWith(`${entry}/`),
      ),
    ),
  };
}

function coverage(paths) {
  if (paths.length <= 2)
    return paths.map((path) => JSON.stringify(path)).join(", ");
  return `${paths.length} files`;
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      [result.stdout?.trim(), result.stderr?.trim()]
        .filter(Boolean)
        .join("\n") ||
        `${command} exited with ${result.signal ?? result.status}`,
    );
  }
}

async function runRelated(root, files) {
  const { createVitest } = await import("vitest/node");
  let output = "";
  const stream = new Writable({
    write(chunk, _encoding, done) {
      output += chunk.toString();
      done();
    },
  });
  const context = await createVitest(
    "test",
    {
      root,
      run: true,
      watch: false,
      related: files,
      forceRerunTriggers: [],
    },
    {},
    { stdout: stream, stderr: stream },
  );

  try {
    const related = await context.getRelevantTestSpecifications();
    if (!related.length)
      return { skip: "no Vitest tests import the changed inputs" };
    if (related.length === (await context.globTestSpecifications()).length) {
      throw new Error(
        "The related selection covers the entire suite. Pass a smaller set of files to check:fast.",
      );
    }
    await context.standalone();
    const result = await context.runTestSpecifications(related);
    if (
      result.unhandledErrors.length ||
      result.testModules.length !== related.length ||
      result.testModules.some((test) => !test.ok())
    ) {
      throw new Error(
        output.trim() || "The selected Vitest files did not all pass.",
      );
    }
    return {
      covers: coverage(related.map(({ moduleId }) => relative(root, moduleId))),
    };
  } finally {
    await context.close();
  }
}

async function runSteps(cwd, { changed, existing }) {
  const { graph } = selectGates(changed);
  const scripts = existing.filter((file) => scriptFile.test(file));
  const related = existing.filter((file) => relatedInput.test(file));

  let failed = false;
  async function step(name, check) {
    const start = performance.now();
    const elapsed = () => `${((performance.now() - start) / 1000).toFixed(2)}s`;
    try {
      const result = await check();
      console.log(
        `${name} — ${result.skip ?? result.covers} — ${elapsed()} — ${result.skip ? "SKIP" : "PASS"}`,
      );
    } catch (error) {
      failed = true;
      console.log(
        `${name} — ${error.message.split("\n", 1)[0]} — ${elapsed()} — FAIL`,
      );
      if (error.message.includes("\n")) console.error(error.message);
    }
  }

  let unignoredScripts = [];
  if (scripts.length) {
    const { ESLint } = await import("eslint");
    const eslint = new ESLint({ cwd });
    unignoredScripts = (
      await Promise.all(
        scripts.map(async (file) =>
          (await eslint.isPathIgnored(file)) ? null : file,
        ),
      )
    ).filter(Boolean);
  }
  await step("Oxlint", () => {
    if (!scripts.length) return { skip: "no changed script files" };
    if (!unignoredScripts.length)
      return { skip: "no changed files matched the lint config" };
    run(
      "pnpm",
      [
        "exec",
        "oxlint",
        "--deny-warnings",
        "--report-unused-disable-directives",
        "--no-error-on-unmatched-pattern",
        "--",
        ...unignoredScripts,
      ],
      cwd,
    );
    return { covers: coverage(unignoredScripts) };
  });
  await step("ESLint", () => {
    if (!scripts.length) return { skip: "no changed script files" };
    if (!unignoredScripts.length)
      return { skip: "no changed files matched the ESLint config" };
    run(
      "pnpm",
      [
        "exec",
        "eslint",
        "--cache",
        "--max-warnings",
        "0",
        "--",
        ...unignoredScripts,
      ],
      cwd,
    );
    return { covers: coverage(unignoredScripts) };
  });
  await step("Prettier", async () => {
    if (!existing.length) return { skip: "no changed files on disk" };
    const { getFileInfo } = await import("prettier");
    const ignorePath = [".gitignore", ".prettierignore"].map((file) =>
      resolve(cwd, file),
    );
    const files = (
      await Promise.all(
        existing.map(async (file) => {
          const info = await getFileInfo(resolve(cwd, file), { ignorePath });
          return !info.ignored && info.inferredParser ? file : null;
        }),
      )
    ).filter(Boolean);
    if (!files.length) return { skip: "no supported, unignored changed files" };
    run("pnpm", ["exec", "prettier", "--check", "--", ...files], cwd);
    return { covers: coverage(files) };
  });
  await step("Related tests", async () => {
    if (!related.length) return { skip: "no changed source or test files" };
    return runRelated(cwd, related);
  });
  await step("check:graph", () => {
    if (!graph.length) return { skip: "no graph inputs changed" };
    run("pnpm", ["check:graph"], cwd);
    return { covers: coverage(graph) };
  });
  console.log("The pre-push hook runs pnpm typecheck.");
  return !failed;
}

async function main() {
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  const passed = await checkFast(cwd, process.argv.slice(2), (selection) =>
    runSteps(cwd, selection),
  );
  if (!passed) process.exitCode = 1;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(`check:fast — ${error.message}`);
    process.exitCode = 1;
  });
}
