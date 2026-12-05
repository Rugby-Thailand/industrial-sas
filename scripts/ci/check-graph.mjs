import { spawnSync } from "node:child_process";

import { graphEntryPoints } from "../../dependency-cruiser.config.mjs";
import {
  readArchitectureBaseline,
  scanBackendSeams,
} from "./backend-seams.mjs";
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
  const allowed = new Set(readArchitectureBaseline().backendImports);
  for (const edge of await scanBackendSeams()) {
    if (allowed.has(edge)) continue;
    console.error(`error no-convex-feature-internals: ${edge}`);
    process.exitCode = 1;
  }
}
