import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { parseEnv } from "node:util";

import {
  downloadPinnedBackend,
  LOCAL_BACKEND_VERSION,
} from "../ci/check-convex-codegen.mjs";
import { waitForHttp } from "./loopback-ports.mjs";
import { readAppEnv, worktreeEnvironment } from "./worktree.mjs";

const backendSettings = [
  "CLERK_JWT_ISSUER_DOMAIN",
  "CLERK_WEBHOOK_SIGNING_SECRET",
  "OPENROUTER_API_KEY",
  "OPENROUTER_MODEL",
  "OPENROUTER_SEARCH_MODEL",
  "OPENAI_API_KEY",
  "OPENAI_IMAGE_MODEL",
  "AI_IMAGE_PROVIDER",
  "AI_USAGE_ENVIRONMENT",
  "AI_USAGE_BILLING_ACCOUNT_REF",
  "LINE_SECRETS_KEY",
  "JOB_SCAN_DEMO_AI",
  "HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED",
  "HR_PAYSLIP_PRIVATE_STORAGE_ENABLED",
  "CUSTOMER_AUTO_LINK_PAUSED",
  "JOB_PHOTO_STORAGE",
  "R2_BUCKET",
  "R2_ENDPOINT",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
];

const stateDir = (root) => join(root, ".convex", "worktree");
export const convexCli = (root) =>
  join(root, "node_modules", "convex", "bin", "main.js");
const convexSelector = (root) => join(stateDir(root), "deployment.env");

export function convexCliEnvironment() {
  // The CLI reads override selectors even with --env-file. Pass only the
  // platform settings it needs and disable telemetry for the private project.
  return {
    PATH: process.env.PATH,
    LANG: process.env.LANG,
    SystemRoot: process.env.SystemRoot,
    CI: "1",
    CONVEX_TELEMETRY_DISABLED: "1",
  };
}

export async function assertWorktreeConvex(
  config,
  signal = AbortSignal.timeout(3_000),
) {
  const { NEXT_PUBLIC_CONVEX_URL: url } = worktreeEnvironment(config);
  await waitForHttp(
    `${url}/instance_name`,
    async (response) => {
      if (!response.ok) return false;
      if ((await response.text()).trim() !== config.instanceName)
        throw new Error(
          "Convex port answered with a different deployment identity.",
        );
      return true;
    },
    signal,
  );
}

export function worktreeSeedSelector(root, config) {
  const path = convexSelector(root);
  const env = parseEnv(readFileSync(path, "utf8"));
  if (
    env.CONVEX_SELF_HOSTED_URL !==
      worktreeEnvironment(config).NEXT_PUBLIC_CONVEX_URL ||
    !env.CONVEX_SELF_HOSTED_ADMIN_KEY?.startsWith(`${config.instanceName}|`) ||
    Object.keys(env).length !== 2
  ) {
    throw new Error(
      "The Convex selector does not match this worktree. Restart pnpm dev.",
    );
  }
  return path;
}

export async function prepareWorktreeConvex(root, config, signal) {
  const appEnv = readAppEnv(root);
  const state = stateDir(root);
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const project = join(state, "project");
  mkdirSync(project, { mode: 0o700, recursive: true });
  // Convex 1.46's dev command writes URLs even with --env-file.
  // Its working directory is private, with live links to the package files.
  for (const name of ["shared", "node_modules", "package.json"]) {
    const link = join(project, name);
    if (!existsSync(link)) symlinkSync(join(root, name), link);
  }
  // The functions directory is reached by a relative path, not a symlink:
  // esbuild resolves convex/convex.config.ts to its real path, and the CLI
  // then finds no app bundle under a symlinked root ("found wrong number of
  // app bundles"). Earlier setups linked both names; replace those links.
  for (const name of ["convex", "convex.json"]) {
    const path = join(project, name);
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) rmSync(path);
  }
  const projectConfig = JSON.parse(
    readFileSync(join(root, "convex.json"), "utf8"),
  );
  projectConfig.functions = relative(project, join(root, "convex"));
  writeFileSync(
    join(project, "convex.json"),
    `${JSON.stringify(projectConfig, null, 2)}\n`,
  );

  const binary = join(state, `convex-local-backend-${LOCAL_BACKEND_VERSION}`);
  if (!existsSync(binary)) {
    const staging = mkdtempSync(join(state, "download-"));
    try {
      renameSync(
        await downloadPinnedBackend(
          staging,
          convexCliEnvironment(),
          fetch,
          signal,
        ),
        binary,
      );
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }

  const { instanceName, instanceSecret, ports } = config;
  const identity = [
    "--instance-name",
    instanceName,
    "--instance-secret",
    instanceSecret,
  ];
  const adminKey = execFileSync(binary, ["keygen", "admin-key", ...identity], {
    env: convexCliEnvironment(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 10_000,
  }).trim();
  if (!adminKey)
    throw new Error("Could not generate the worktree Convex admin key.");

  const url = worktreeEnvironment(config).NEXT_PUBLIC_CONVEX_URL;
  const selector = convexSelector(root);
  writeFileSync(
    selector,
    `CONVEX_SELF_HOSTED_URL=${url}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${adminKey}\n`,
    { mode: 0o600 },
  );

  const backendArgs = [
    "--interface",
    "127.0.0.1",
    "--port",
    String(ports.cloud),
    "--site-proxy-port",
    String(ports.site),
    ...identity,
    "--disable-beacon",
    "--local-storage",
    join(state, "storage"),
    join(state, "database.sqlite3"),
  ];

  async function configureBackend() {
    await assertWorktreeConvex(config, signal);
    const changes = backendSettings
      .filter((name) => appEnv[name]?.trim())
      .map((name) => ({ name, value: appEnv[name] }));
    changes.push({ name: "ALLOW_LOCAL_TEST_SEED", value: "true" });
    // Same endpoint used by Convex 1.46 env set, after checking the instance.
    // A single loopback request keeps credentials out of arguments and logs.
    const response = await fetch(`${url}/api/update_environment_variables`, {
      method: "POST",
      body: JSON.stringify({ changes }),
      headers: {
        Authorization: `Convex ${adminKey}`,
        "Content-Type": "application/json",
      },
      redirect: "error",
      signal,
    });
    await response.body?.cancel();
    if (!response.ok)
      throw new Error(
        `Could not configure the worktree Convex environment (HTTP ${response.status}).`,
      );
  }

  return { binary, backendArgs, configureBackend, project, selector };
}
