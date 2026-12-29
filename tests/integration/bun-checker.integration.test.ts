import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  BUN_CHECKER,
  bunAsset,
  cachedArchivePath,
  installedBinDir,
  pinnedVersion,
  versionProblems,
} from "../../scripts/ci/install-bun-checker.mjs";

const read = (path: string) => readFileSync(path, "utf8");
const manifest = JSON.parse(read("package.json")) as {
  scripts: Record<string, string>;
  devDependencies: Record<string, string>;
};
const installer = join(process.cwd(), "scripts/ci/install-bun-checker.mjs");

/** Runs the installer CLI with a minimal environment and the given PATH. */
function runInstaller(
  args: string[],
  { cwd = process.cwd(), path = process.env.PATH ?? "" } = {},
) {
  return spawnSync(process.execPath, [installer, ...args], {
    cwd,
    encoding: "utf8",
    env: { NODE_ENV: "test", PATH: path },
  });
}

describe("pinned Bun checker", () => {
  it("pins one Bun version and checksum per supported platform", () => {
    expect(pinnedVersion(read(".bun-version"))).toBe("1.4.3");
    expect(BUN_CHECKER).toMatchObject({
      version: "1.4.3",
      typescript: "7.0.2",
    });
    expect(bunAsset("linux", "x64")).toEqual({
      name: "bun-linux-x64",
      sha256:
        "3e730528d89775f03f87f05c06787c4df4099d0a37f3f252e7b829cb23816e18",
      url: "https://github.com/oven-sh/bun/releases/download/bun-v1.4.3/bun-linux-x64.zip",
    });
    expect(bunAsset("darwin", "arm64").name).toBe("bun-darwin-aarch64");
    expect(cachedArchivePath("/r", "linux", "x64")).toBe(
      "/r/.cache/bun-checker/bun-linux-x64-v1.4.3.zip",
    );
    expect(installedBinDir("/r", "linux", "x64")).toBe(
      "/r/.cache/bun-checker/bun-v1.4.3-bun-linux-x64",
    );
    for (const [platform, arch] of [
      ["linux", "arm64"],
      ["darwin", "x64"],
      ["win32", "x64"],
    ])
      expect(() => bunAsset(platform, arch)).toThrow(/No pinned Bun/);
  });

  it("refuses a version file it has no reviewed digests for", () => {
    expect(() => pinnedVersion("1.4.4\n")).toThrow(/pins 1\.4\.3/);
    expect(() => pinnedVersion("latest")).toThrow(/exact x\.y\.z/);
    expect(() => pinnedVersion("1.4")).toThrow(/exact x\.y\.z/);
  });

  it("requires the exact Bun and embedded TypeScript versions", () => {
    expect(versionProblems({ version: "1.4.3", typescript: "7.0.2" })).toEqual(
      [],
    );
    expect(versionProblems({ version: "1.4.2", typescript: "7.0.2" })).toEqual([
      "Bun 1.4.2 found; 1.4.3 is required",
    ]);
    expect(versionProblems({ version: "", typescript: "" })).toHaveLength(2);
  });

  it("keeps the ordinary and fallback checks explicit", () => {
    const { scripts } = manifest;
    expect(scripts.typecheck).toBe(
      'next typegen && HEAVY_DIR="$HOME/.cache/agent-typecheck" HEAVY_SLOTS="${HEAVY_SLOTS:-2}" node scripts/heavy.mjs node scripts/ci/install-bun-checker.mjs --run --check --no-pretty',
    );
    expect(scripts["typecheck:ts6"]).toBe(
      "next typegen && node node_modules/typescript/bin/tsc --noEmit",
    );
    // Bare `bun check` would dispatch the aggregate `check` script.
    for (const command of Object.values(scripts))
      expect(command).not.toMatch(/\bbun check\b/);
    const heavy = "node scripts/heavy.mjs";
    expect(scripts.check).toBe(
      `${heavy} sh -c 'pnpm format:check && pnpm typecheck && pnpm lint && pnpm test "$@"' check`,
    );
    // Next runs under Bun with Bun's dotenv preload off (also for workers
    // Next re-spawns, via BUN_OPTIONS); framework flags are unchanged and
    // each default has an explicit Node fallback.
    const bunNext =
      "BUN_OPTIONS=--no-env-file bun run --bun --no-env-file next";
    expect(scripts.build).toBe(
      `BUN_OPTIONS=--no-env-file ${heavy} bun run --bun --no-env-file next build`,
    );
    expect(scripts.start).toBe(`${bunNext} start --port 3100`);
    expect(scripts["build:node"]).toBe(`${heavy} next build`);
    expect(scripts["start:node"]).toBe("next start --port 3100");
    expect(scripts["dev:web:node"]).toBe("next dev --port 3100");
    // Tests stay on Node runners; Convex keeps its Node CLI.
    expect(scripts.test).toBe(`${heavy} vitest run`);
    expect(scripts["test:e2e"]).toBe(
      `${heavy} playwright test --config playwright.config.ts`,
    );
    expect(scripts["dev:backend"]).toBe("convex dev");
    // TypeScript 6 stays for compiler API consumers and the build gate.
    expect(manifest.devDependencies.typescript).toBe("6.0.3");
    expect(read("next.config.ts")).toMatch(
      /ignoreBuildErrors: process\.env\.CI_EXTERNAL_TYPECHECK === "1"/,
    );
  });
});

describe("install-bun-checker --run", () => {
  const directories: string[] = [];
  afterEach(() => {
    for (const directory of directories.splice(0))
      rmSync(directory, { recursive: true, force: true });
  });
  const temporary = (prefix: string) => {
    const directory = mkdtempSync(join(tmpdir(), prefix));
    directories.push(directory);
    return directory;
  };

  /** A `bun` that reports the given versions and echoes any other call. */
  function fakeBun(directory: string, version: string, typescript = "7.0.2") {
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, "bun"),
      [
        "#!/bin/sh",
        `if [ "$1" = "--version" ]; then echo ${version}; exit 0; fi`,
        `if [ "$1" = "-p" ]; then echo ${typescript}; exit 0; fi`,
        `echo "${version} ran: $*"`,
        'echo "BUN_OPTIONS=$BUN_OPTIONS"',
        "exit 3",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    return directory;
  }

  /** A copy of the installer in a repository whose pinned bun is a fake. */
  function repository() {
    const repo = temporary("bun-repo-");
    mkdirSync(join(repo, "scripts/ci"), { recursive: true });
    copyFileSync(installer, join(repo, "scripts/ci/install-bun-checker.mjs"));
    copyFileSync(".bun-version", join(repo, ".bun-version"));
    fakeBun(installedBinDir(repo), "1.4.3");
    return join(repo, "scripts/ci/install-bun-checker.mjs");
  }
  const run = (script: string, path: string) =>
    spawnSync(process.execPath, [script, "--run", "--check", "--no-pretty"], {
      encoding: "utf8",
      env: { NODE_ENV: "test", PATH: path },
    });

  it("runs the installed pin with no bun on PATH and keeps its exit code", () => {
    const result = run(repository(), temporary("no-bun-"));
    expect(result.stdout).toContain("1.4.3 ran: --check --no-pretty");
    expect(result.status).toBe(3);
  });

  it("shares the main checkout's cache across linked worktrees and falls back without Git", () => {
    const main = realpathSync(join(repository(), "../../.."));
    const linked = join(temporary("bun-worktrees-"), "linked checkout");
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: main, stdio: "pipe" });
    git("init", "--quiet");
    git("add", "--", ".bun-version", "scripts/ci/install-bun-checker.mjs");
    git(
      "-c",
      "user.name=Bun fixture",
      "-c",
      "user.email=bun@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "-m",
      "Add installer",
    );
    git("worktree", "add", "--quiet", "--detach", linked);

    const linkedRoot = realpathSync(linked);
    expect(installedBinDir(linkedRoot)).toBe(installedBinDir(main));
    expect(cachedArchivePath(linkedRoot)).toBe(cachedArchivePath(main));
    const script = join(linked, "scripts/ci/install-bun-checker.mjs");
    const shared = run(script, process.env.PATH ?? "");
    expect(shared.stdout).toContain("1.4.3 ran: --check --no-pretty");
    expect(shared.status).toBe(3);

    fakeBun(
      join(linkedRoot, ".cache/bun-checker", basename(installedBinDir(main))),
      "1.4.3",
    );
    rmSync(installedBinDir(main), { recursive: true });
    const local = run(script, "");
    expect(local.stdout).toContain("1.4.3 ran: --check --no-pretty");
    expect(local.status).toBe(3);
  });

  it("ignores another bun that is first on PATH", () => {
    const older = fakeBun(temporary("old-bun-"), "1.3.14");
    const result = run(repository(), [older, process.env.PATH].join(delimiter));
    expect(result.stdout).toContain("1.4.3 ran: --check --no-pretty");
    expect(result.stdout).not.toContain("1.3.14");
  });

  it.each(["SIGINT", "SIGTERM"] as const)(
    "forwards %s to a long-running pinned command",
    async (signal) => {
      const script = repository();
      const repo = realpathSync(join(script, "../../.."));
      writeFileSync(
        join(installedBinDir(repo), "bun"),
        `#!${process.execPath}
if (process.argv[2] === "--version") { console.log("1.4.3"); process.exit(0); }
if (process.argv[2] === "-p") { console.log("7.0.2"); process.exit(0); }
process.on("${signal}", () => { console.log("stopped"); process.exit(0); });
console.log(process.pid);
setInterval(() => {}, 1000);
`,
        { mode: 0o755 },
      );
      const child = spawn(process.execPath, [script, "--run", "serve"], {
        stdio: ["ignore", "pipe", "pipe"],
        env: { NODE_ENV: "test", PATH: temporary("no-bun-") },
      });
      let commandPid: number | undefined;
      let output = "";
      child.stdout.on("data", (data) => {
        output += data;
      });
      try {
        const [ready] = await once(child.stdout, "data", {
          signal: AbortSignal.timeout(3_000),
        });
        commandPid = Number(String(ready).trim());
        expect(commandPid).toBeGreaterThan(0);
        const closed = once(child, "close", {
          signal: AbortSignal.timeout(3_000),
        });
        child.kill(signal);
        const [code] = await closed;
        expect(code).toBe(0);
        expect(output).toContain("stopped");
      } finally {
        child.kill("SIGKILL");
        if (commandPid !== undefined) {
          try {
            process.kill(commandPid, "SIGKILL");
          } catch {
            /* already exited */
          }
        }
      }
    },
  );

  it("runs through a symlink without silently skipping the command", () => {
    const script = repository();
    const alias = join(temporary("bun-alias-"), "repo");
    symlinkSync(join(script, "../../.."), alias, "dir");
    const result = run(join(alias, "scripts/ci/install-bun-checker.mjs"), "");
    expect(result.stdout).toContain("1.4.3 ran: --check --no-pretty");
    expect(result.status).toBe(3);
  });

  it("can be imported from a stdin Node program without running the CLI", () => {
    const script = repository();
    const result = spawnSync(process.execPath, ["--input-type=module", "-"], {
      cwd: realpathSync(join(script, "../../..")),
      input:
        'import { BUN_CHECKER } from "./scripts/ci/install-bun-checker.mjs"; console.log(BUN_CHECKER.version);',
      encoding: "utf8",
      env: { NODE_ENV: "test", PATH: temporary("no-bun-") },
    });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe("1.4.3");
  });

  it.each([false, true])(
    "dev:web uses the pin and preserves Next flags (older Bun on PATH: %s)",
    (olderOnPath) => {
      const script = repository();
      const repo = realpathSync(join(script, "../../.."));
      const path = temporary("dev-path-");
      symlinkSync(process.execPath, join(path, "node"));
      if (olderOnPath) fakeBun(path, "1.3.14");
      const result = spawnSync(
        "/bin/sh",
        ["-c", `${manifest.scripts["dev:web"]} --hostname 127.0.0.1`],
        {
          cwd: repo,
          encoding: "utf8",
          env: { NODE_ENV: "test", PATH: path },
          timeout: 5_000,
        },
      );
      expect(result.stdout).toContain(
        "1.4.3 ran: run --bun --no-env-file next dev --port 3100 --hostname 127.0.0.1",
      );
      expect(result.stdout).toContain("BUN_OPTIONS=--no-env-file");
      expect(result.status).toBe(3);
    },
  );

  it.each([false, true])(
    "dev runs pinned Next and stops Convex on exit (older Bun on PATH: %s)",
    (olderOnPath) => {
      const script = repository();
      const repo = realpathSync(join(script, "../../.."));
      mkdirSync(join(repo, "scripts/lib"), { recursive: true });
      for (const file of [
        "scripts/dev.mjs",
        "scripts/heavy.mjs",
        "scripts/ci/check-convex-codegen.mjs",
        "scripts/lib/childLifecycle.mjs",
        "scripts/lib/dev-slot.mjs",
        "scripts/lib/loopback-ports.mjs",
        "scripts/lib/worktree.mjs",
        "scripts/lib/worktree-convex.mjs",
      ])
        copyFileSync(file, join(repo, file));
      writeFileSync(
        join(repo, ".env.local"),
        "CONVEX_DEPLOYMENT=local:fixture\n",
      );
      mkdirSync(join(repo, "node_modules/.bin"), { recursive: true });
      writeFileSync(
        join(repo, "node_modules/.bin/convex"),
        `#!${process.execPath}\nsetInterval(() => {}, 1000);\n`,
        { mode: 0o755 },
      );
      const path = temporary("dev-path-");
      if (olderOnPath) fakeBun(path, "1.3.14");
      const result = spawnSync(
        process.execPath,
        [join(repo, "scripts/dev.mjs")],
        {
          cwd: repo,
          encoding: "utf8",
          env: { DEV_SLOTS: "0", NODE_ENV: "test", PATH: path, PORT: "3199" },
          timeout: 5_000,
        },
      );
      expect(result.stdout).toContain(
        "1.4.3 ran: run --bun --no-env-file next dev --port 3199",
      );
      expect(result.stdout).toContain("BUN_OPTIONS=--no-env-file");
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(3);
      expect(result.stderr).toContain("stopped both");
    },
  );

  it("rejects unknown arguments", () => {
    const result = runInstaller(["--version=1.4.4"]);
    expect(result.status).toBe(2);
  });
});
