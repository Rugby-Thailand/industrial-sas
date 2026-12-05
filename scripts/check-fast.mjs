import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";

import { graphEntryPoints } from "../dependency-cruiser.config.mjs";

const scriptFile = /\.[cm]?[jt]sx?$/;
const relatedInput = /\.(?:[cm]?[jt]sx?|css|json)$/;
const graphInputs = [
  ...graphEntryPoints,
  "convex",
  "dependency-cruiser.config.mjs",
  "dependency-cruiser.cycles.mjs",
  "docs/architecture/module-map.md",
  "scripts/ci/check-graph.mjs",
  "scripts/ci/check-graph-rule-docs.mjs",
  "scripts/ci/backend-seams.mjs",
  "scripts/ci/architecture-baseline.json",
  "tsconfig.json",
];
const navigationInputs = [
  /^src\/(app|components\/navigation)\//,
  /^docs\/contracts\/back-navigation\./,
  /^scripts\/(eslint\/navigation[.-]|ci\/check-navigation-contract[.-])/,
  /^eslint\.config\.mjs$/,
  /^src\/i18n\/(navigation(?:Base|Client)?|routing)\./,
  /^src\/lib\/(navigation(?:Guard)?|pageBackFallback|taskNavigation|deepLink|auth\/returnPath|browser\/(?:appHistory(?:Markers)?|history|workflowControllers))\./,
  /^src\/hooks\/(useBackDisclosure|useWorkflowStep|useQueryHistoryWriter|useTaskCompletion|useAsyncOperation)\./,
  /^src\/components\/ui\/(dialog|sheet|ConfirmDialog|PageBackButton|PageBackLink|PageHeader)\./,
  /^src\/features\/finishedGoods\/shared\./,
];

export function parseArguments(args) {
  let base = "origin/main";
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
    } else if (arg.startsWith("-")) {
      throw new Error(
        `Unknown argument ${arg}. Use -- before filenames that start with a dash.`,
      );
    } else {
      files.push(arg);
    }
  }
  return { base, files };
}

export function selectFiles(cwd, { base, files }) {
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
  const diff = (...range) =>
    git("diff", "--name-only", "--no-renames", "-z", ...range, "--");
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
        diff(git("merge-base", "HEAD", base).trim(), "HEAD"),
        diff("--cached"),
        diff(),
        git("ls-files", "--others", "--exclude-standard", "-z"),
      ].flatMap((output) => output.split("\0").filter(Boolean));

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

export function selectGates(paths) {
  return {
    graph: paths.filter((file) =>
      graphInputs.some(
        (entry) => file === entry || file.startsWith(`${entry}/`),
      ),
    ),
    navigation: paths.filter((file) =>
      navigationInputs.some((pattern) => pattern.test(file)),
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

async function main() {
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  const args = parseArguments(process.argv.slice(2));
  const { changed, existing } = selectFiles(cwd, args);
  const { graph, navigation } = selectGates(changed);
  const scripts = existing.filter((file) => scriptFile.test(file));
  const related = existing.filter((file) => relatedInput.test(file));
  console.log(
    `check:fast — ${changed.length} changed paths (${args.files.length ? "explicit selection" : `merge base with ${args.base} plus working tree`})`,
  );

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

  await step("ESLint", async () => {
    if (!scripts.length) return { skip: "no changed script files" };
    const { ESLint } = await import("eslint");
    const eslint = new ESLint({ cwd });
    const files = (
      await Promise.all(
        scripts.map(async (file) =>
          (await eslint.isPathIgnored(file)) ? null : file,
        ),
      )
    ).filter(Boolean);
    if (!files.length)
      return { skip: "no changed files matched the ESLint config" };
    run(
      "pnpm",
      ["exec", "eslint", "--cache", "--max-warnings", "0", "--", ...files],
      cwd,
    );
    return { covers: coverage(files) };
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
  for (const [name, inputs, reason] of [
    ["check:graph", graph, "no graph inputs changed"],
    [
      "check:navigation",
      navigation,
      "no route, Back contract or navigation infrastructure changed",
    ],
  ]) {
    await step(name, () => {
      if (!inputs.length) return { skip: reason };
      run("pnpm", [name], cwd);
      return { covers: coverage(inputs) };
    });
  }
  console.log("The pre-push hook runs pnpm typecheck.");
  if (failed) process.exitCode = 1;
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
