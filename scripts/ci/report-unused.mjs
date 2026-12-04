import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
if (args.length !== 0 && !(args.length === 1 && args[0] === "--markdown")) {
  console.error("Usage: pnpm report:unused [--markdown]");
  process.exitCode = 1;
} else {
  const result = spawnSync(
    "knip",
    [
      "--no-progress",
      "--include",
      "files,dependencies,exports,nsExports,types,nsTypes",
      ...(args.length ? ["--reporter", "markdown"] : []),
    ],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
