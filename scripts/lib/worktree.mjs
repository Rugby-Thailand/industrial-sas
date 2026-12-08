import { execFileSync } from "node:child_process";
import {
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";

export const WORKTREE_FILE = ".worktree.json";
export const MAIN_APP_PORT = 3100;
export const MAIN_CONVEX_PORT = 3320;
export const MAIN_LOOP_PORT = 3171;
const portNames = ["app", "cloud", "site", "capture"];
const reservedPorts = [MAIN_APP_PORT, MAIN_CONVEX_PORT, 3321, MAIN_LOOP_PORT];
const requiredAppSettings = [
  "CLERK_JWT_ISSUER_DOMAIN",
  "CLERK_SECRET_KEY",
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
];

export function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trimEnd();
}

export function mainCheckout(root) {
  return dirname(
    git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
  );
}

export function linkWorktreeEnv(root, main) {
  const filename = ".env.local";
  if (!statSync(join(main, filename), { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Missing ${filename} in the main checkout (${main})`);
  }
  for (const name of readdirSync(main)) {
    if (!name.startsWith(".env") || name.endsWith(".example")) continue;
    const source = join(main, name);
    if (!statSync(source, { throwIfNoEntry: false })?.isFile()) continue;
    const target = join(root, name);
    if (lstatSync(target, { throwIfNoEntry: false })) continue;
    try {
      symlinkSync(source, target);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  const target = join(root, filename);
  if (
    !lstatSync(target).isSymbolicLink() ||
    realpathSync(target) !== realpathSync(join(main, filename))
  ) {
    throw new Error(
      `${filename} must be a symlink to the main checkout's ${filename}`,
    );
  }
}

/** Outside Git (an exported copy), behave as the main checkout. */
function isMainCheckout(root) {
  try {
    return realpathSync(root) === realpathSync(mainCheckout(root));
  } catch {
    return true;
  }
}

export function readWorktree(root, { required = true } = {}) {
  const path = join(root, WORKTREE_FILE);
  let config;
  try {
    config = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    if (!required || isMainCheckout(root)) return null;
    throw new Error("Run pnpm worktree:setup from this worktree first.");
  }
  const ports = portNames.map((name) => config?.ports?.[name]);
  if (
    new Set(ports).size !== ports.length ||
    ports.some(
      (port) =>
        !Number.isInteger(port) ||
        port < 1024 ||
        port > 65535 ||
        reservedPorts.includes(port),
    ) ||
    !/^anonymous-agent-[0-9a-f]{16}$/u.test(config?.instanceName ?? "") ||
    !/^[0-9a-f]{64}$/u.test(config?.instanceSecret ?? "")
  ) {
    throw new Error(
      `Invalid ${WORKTREE_FILE}; expected distinct worktree ports and a local Convex identity.`,
    );
  }
  return config;
}

export function worktreeEnvironment(config) {
  const { app, cloud, site } = config.ports;
  return {
    CONVEX_DEPLOYMENT: `anonymous:${config.instanceName}`,
    NEXT_PUBLIC_CONVEX_URL: `http://127.0.0.1:${cloud}`,
    NEXT_PUBLIC_CONVEX_SITE_URL: `http://127.0.0.1:${site}`,
    NEXT_PUBLIC_APP_URL: `http://localhost:${app}`,
    PORT: String(app),
    ALLOW_LOCAL_TEST_SEED: "true",
  };
}

export function readAppEnv(root) {
  const env = parseEnv(readFileSync(join(root, ".env.local"), "utf8"));
  for (const name of requiredAppSettings) {
    if (!env[name]?.trim())
      throw new Error(`${name} is required in the main checkout's .env.local`);
  }
  return env;
}

export function assignedPorts(root) {
  const assigned = new Set(reservedPorts);
  const records = git(root, ["worktree", "list", "--porcelain", "-z"]);
  for (const entry of records.split("\0")) {
    if (!entry.startsWith("worktree ")) continue;
    const config = readWorktree(entry.slice("worktree ".length), {
      required: false,
    });
    if (config)
      for (const port of Object.values(config.ports)) assigned.add(port);
  }
  return assigned;
}

/**
 * @typedef {object} WorktreeFreshness
 * @property {"fresh" | "stale" | "skipped"} status
 * @property {string | null} baseRef Remote default ref, e.g. `origin/main`.
 * @property {string} branch Current branch, or `(detached)`.
 * @property {string} headSha
 * @property {string | null} baseSha
 * @property {number} behind Commits on `baseRef` missing from `HEAD`.
 * @property {string} [warning]
 */

/**
 * Compares `HEAD` with the remote default branch. Fetch failures fall back to
 * the cached remote ref so offline worktrees still work.
 *
 * @param {string} root
 * @param {{ remote?: string, fetch?: boolean, timeoutMs?: number }} [options]
 * @returns {WorktreeFreshness}
 */
export function checkWorktreeFreshness(
  root,
  { remote = "origin", fetch = true, timeoutMs = 8000 } = {},
) {
  const run = (args, options) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      ...options,
    }).trimEnd();
  const attempt = (args) => {
    try {
      return run(args);
    } catch {
      return null;
    }
  };
  const result = {
    status: "skipped",
    baseRef: null,
    branch:
      attempt(["symbolic-ref", "--quiet", "--short", "HEAD"]) ?? "(detached)",
    headSha: run(["rev-parse", "HEAD"]),
    baseSha: null,
    behind: 0,
  };
  if (attempt(["remote", "get-url", remote]) === null)
    return {
      ...result,
      warning: `No ${remote} remote; skipped the freshness check.`,
    };

  let warning;
  if (fetch) {
    try {
      run(["fetch", remote, "--quiet"], { timeout: timeoutMs });
    } catch {
      warning = `Could not fetch ${remote}; compared against the cached ref.`;
    }
  }
  const defaultRef = attempt([
    "symbolic-ref",
    "--quiet",
    "--short",
    `refs/remotes/${remote}/HEAD`,
  ]);
  for (const baseRef of [defaultRef, `${remote}/main`]) {
    if (!baseRef) continue;
    const baseSha = attempt([
      "rev-parse",
      "--verify",
      "--quiet",
      `${baseRef}^{commit}`,
    ]);
    if (!baseSha) continue;
    const behind = Number(run(["rev-list", "--count", `HEAD..${baseSha}`]));
    return {
      ...result,
      status: behind > 0 ? "stale" : "fresh",
      baseRef,
      baseSha,
      behind,
      ...(warning && { warning }),
    };
  }
  return {
    ...result,
    warning:
      `${warning ?? ""} No ${remote}/main ref; skipped the freshness check.`.trim(),
  };
}

/**
 * Throws when `HEAD` is behind the remote default branch, unless
 * `ALLOW_STALE_WORKTREE=1` or `allowStale` is set.
 *
 * @param {string} root
 * @param {Parameters<typeof checkWorktreeFreshness>[1] & {
 *   allowStale?: boolean,
 *   warn?: (message: string) => void,
 * }} [options]
 * @returns {WorktreeFreshness}
 */
export function assertWorktreeFresh(
  root,
  {
    allowStale = process.env.ALLOW_STALE_WORKTREE === "1",
    warn = console.warn,
    ...options
  } = {},
) {
  const freshness = checkWorktreeFreshness(root, options);
  const { status, baseRef, branch, headSha, baseSha, behind } = freshness;
  if (freshness.warning) warn(`[worktree] Warning: ${freshness.warning}`);
  if (status !== "stale") return freshness;
  const commits = `${behind} commit${behind === 1 ? "" : "s"}`;
  if (allowStale) {
    warn(
      `[worktree] Warning: ${branch} is ${commits} behind ${baseRef}; continuing because ALLOW_STALE_WORKTREE=1.`,
    );
    return freshness;
  }
  throw new Error(
    [
      `[worktree] ${branch} is ${commits} behind ${baseRef}.`,
      `  HEAD:       ${headSha.slice(0, 12)}`,
      `  ${baseRef}: ${baseSha.slice(0, 12)}`,
      "Fix it with one of:",
      `  git fetch ${options.remote ?? "origin"} && git rebase ${baseRef}`,
      `  recreate the worktree from ${baseRef}`,
      "  ALLOW_STALE_WORKTREE=1 pnpm worktree:setup  (only for intentional work on an older base)",
    ].join("\n"),
  );
}
