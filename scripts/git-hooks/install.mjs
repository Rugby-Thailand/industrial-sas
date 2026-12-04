import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

// In a linked worktree .git is a file pointing to its Git directory.
if (
  process.env.CI === undefined &&
  process.env.VERCEL === undefined &&
  existsSync(join(root, ".git"))
) {
  const result = spawnSync(
    process.execPath,
    ["node_modules/lefthook/bin/index.js", "install"],
    {
      cwd: root,
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
