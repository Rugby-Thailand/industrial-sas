import { readFileSync } from "node:fs";
import { cruise } from "dependency-cruiser";
import extractTSConfig from "dependency-cruiser/config-utl/extract-ts-config";

import graphConfig, {
  backendSeamRule,
} from "../../dependency-cruiser.config.mjs";

export const architectureBaseline = new URL(
  "./architecture-baseline.json",
  import.meta.url,
);

export function readArchitectureBaseline() {
  return JSON.parse(readFileSync(architectureBaseline, "utf8"));
}

export async function scanBackendSeams(baseDir = process.cwd()) {
  const tsConfigPath = `${baseDir}/tsconfig.json`;
  // Keep the frontend reachability pass synchronous. The backend pass also
  // checks type-only edges and resolvable dynamic imports.
  const result = await cruise(
    ["convex"],
    {
      ...graphConfig.options,
      baseDir,
      includeOnly: "^convex/",
      exclude: { path: ["^convex/_generated/", "\\.(test|spec)\\.tsx?$"] },
      tsPreCompilationDeps: true,
      tsConfig: { fileName: tsConfigPath },
      validate: true,
      ruleSet: { forbidden: [backendSeamRule] },
    },
    undefined,
    { tsConfig: extractTSConfig(tsConfigPath) },
  );
  return [
    ...new Set(
      result.output.summary.violations.map(({ from, to }) => `${from} → ${to}`),
    ),
  ].sort();
}
