import { spawnSync } from "node:child_process";

import { graphEntryPoints } from "../../dependency-cruiser.config.mjs";
import {
  frontendSeamRule,
  readArchitectureBaseline,
  scanBackendSeams,
  scanFrontendSeams,
} from "./feature-seams.mjs";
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
  const baseline = readArchitectureBaseline();
  const [backend, frontend] = await Promise.all([
    scanBackendSeams(),
    scanFrontendSeams(),
  ]);
  const unlisted = [
    ...backend
      .filter((edge) => !baseline.backendImports.includes(edge))
      .map((edge) => `no-convex-feature-internals: ${edge}`),
    ...frontend
      .filter((edge) => !baseline.frontendImports.includes(edge))
      .map((edge) => `${frontendSeamRule(edge)}: ${edge}`),
  ];
  for (const violation of unlisted) {
    console.error(`error ${violation}`);
    process.exitCode = 1;
  }
}
