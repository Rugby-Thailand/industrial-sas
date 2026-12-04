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
