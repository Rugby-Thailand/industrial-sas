import { spawnSync } from "node:child_process";

import { graphEntryPoints } from "../../dependency-cruiser.config.mjs";
import "./check-graph-rule-docs.mjs";

if (!process.exitCode) {
  const result = spawnSync(
    "depcruise",
    [
      "--config",
      "dependency-cruiser.config.mjs",
      ...graphEntryPoints,
      ...process.argv.slice(2),
    ],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
