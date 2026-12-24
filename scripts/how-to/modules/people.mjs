// Runs a function as the demo employee who reports to the test user, through
// this worktree's local Convex. Only that employee can send their own request.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { readWorktree } from "../../lib/worktree.mjs";
import {
  convexCli,
  convexCliEnvironment,
  worktreeSeedSelector,
} from "../../lib/worktree-convex.mjs";
import { value } from "./jobs.mjs";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

export async function asEmployee(name, args, organizationId) {
  const selector = worktreeSeedSelector(ROOT, readWorktree(ROOT));
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      convexCli(ROOT),
      "run",
      "--env-file",
      selector,
      "--identity",
      JSON.stringify({
        subject: "local_hr_staff",
        o: { id: organizationId },
      }),
      name,
      JSON.stringify(args),
    ],
    { cwd: ROOT, env: convexCliEnvironment() },
  );
  return value(JSON.parse(stdout));
}
