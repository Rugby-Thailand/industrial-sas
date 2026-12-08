import { spawnSync } from "node:child_process";
import { writeSync } from "node:fs";

const args = process.argv.slice(2);
const markdown = args.length === 1 && args[0] === "--markdown";

function knip(options) {
  const result = spawnSync(
    "knip",
    [
      "--no-progress",
      ...options,
      ...(markdown ? ["--reporter", "markdown"] : []),
    ],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (args.length !== 0 && !markdown) {
  console.error("Usage: pnpm report:unused [--markdown]");
  process.exitCode = 1;
} else {
  process.exitCode = knip([
    "--include",
    "files,dependencies,exports,nsExports,types,nsTypes",
  ]);
  // Report-only: `!` entries in knip.js define shipped code, so this pass
  // lists everything shipped code doesn't use, including code only tests
  // keep alive. It never fails.
  // Namespace sections are left out: the generated Convex API imports every
  // module as a type-only namespace, which this pass reports export by export.
  writeSync(
    1,
    markdown
      ? "\n# Production pass (report-only)\n\n"
      : "\nProduction pass (report-only): unused in shipped code, including code only tests use\n",
  );
  knip(["--production", "--include", "files,dependencies,exports,types"]);
}
