import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import { readWorktree, worktreeEnvironment } from "./worktree.mjs";
import {
  assertWorktreeConvex,
  convexCli,
  convexCliEnvironment,
  worktreeSeedSelector,
} from "./worktree-convex.mjs";

export const root = resolve(import.meta.dirname, "../..");

/**
 * The local backend of this worktree and its test user, for the seeds. It
 * refuses every deployment that is not on this computer.
 */
export async function connectLocalSeed() {
  process.chdir(root);
  process.loadEnvFile(".env.local");
  const worktree = readWorktree(root);
  if (worktree) Object.assign(process.env, worktreeEnvironment(worktree));

  const deployment = process.env.CONVEX_DEPLOYMENT?.trim() ?? "";
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL?.trim() ?? "";
  if (
    !deployment.startsWith("anonymous:") &&
    !deployment.startsWith("local:")
  ) {
    throw new Error(
      "Refusing local test seed: CONVEX_DEPLOYMENT is not anonymous/local",
    );
  }
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(convexUrl)) {
    throw new Error(
      "Refusing local test seed: NEXT_PUBLIC_CONVEX_URL is not loopback",
    );
  }
  if (process.env.ALLOW_LOCAL_TEST_SEED !== "true") {
    throw new Error(
      "Refusing local test seed: set ALLOW_LOCAL_TEST_SEED=true first",
    );
  }

  const selector = worktree ? worktreeSeedSelector(root, worktree) : null;
  if (worktree) await assertWorktreeConvex(worktree);

  const clerkUserId =
    process.env.LOCAL_TEST_CLERK_USER_ID ?? "user_3JXrAsAOLBWzV5TTHPQjOX5WaQd";
  const clerkOrganizationId =
    process.env.LOCAL_TEST_CLERK_ORG_ID ?? "org_3JXrDUraQjTRO3hcIzMGC9CvIXV";
  const email =
    process.env.LOCAL_TEST_CLERK_EMAIL ?? "local.tester@example.com";

  /** With `identity` it is a call as that person, with their rights. */
  function run(functionName, args, identity) {
    const runArgs = [
      "run",
      functionName,
      JSON.stringify(args),
      ...(identity ? ["--identity", JSON.stringify(identity)] : []),
    ];
    const command = worktree ? process.execPath : "pnpm";
    const commandArgs = worktree
      ? [convexCli(root), ...runArgs, "--env-file", selector]
      : ["exec", "convex", ...runArgs];
    const raw = execFileSync(command, commandArgs, {
      cwd: root,
      env: worktree ? convexCliEnvironment() : process.env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    try {
      return JSON.parse(raw);
    } catch {
      throw new Error(`Could not parse ${functionName} result:\n${raw}`);
    }
  }

  return { run, clerkUserId, clerkOrganizationId, email };
}
