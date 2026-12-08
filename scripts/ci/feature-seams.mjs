import { existsSync, readFileSync } from "node:fs";
import { cruise } from "dependency-cruiser";
import extractTSConfig from "dependency-cruiser/config-utl/extract-ts-config";

import graphConfig, {
  backendSeamRule,
  frontendSeamRoots,
  frontendSeamRules,
} from "../../dependency-cruiser.config.mjs";

export const architectureBaseline = new URL(
  "./architecture-baseline.json",
  import.meta.url,
);

export function readArchitectureBaseline() {
  return JSON.parse(readFileSync(architectureBaseline, "utf8"));
}

// Keep the frontend reachability pass synchronous. The seam passes also
// check type-only edges and resolvable dynamic imports.
async function scanSeams(baseDir, { roots, includeOnly, exclude = [], rules }) {
  const tsConfigPath = `${baseDir}/tsconfig.json`;
  const result = await cruise(
    roots.filter((root) => existsSync(`${baseDir}/${root}`)),
    {
      ...graphConfig.options,
      baseDir,
      includeOnly,
      exclude: { path: [...exclude, "\\.(test|spec)\\.tsx?$"] },
      tsPreCompilationDeps: true,
      tsConfig: { fileName: tsConfigPath },
      validate: true,
      ruleSet: { forbidden: rules },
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

export function scanBackendSeams(baseDir = process.cwd()) {
  return scanSeams(baseDir, {
    roots: ["convex"],
    includeOnly: "^convex/",
    exclude: ["^convex/_generated/"],
    rules: [backendSeamRule],
  });
}

export function scanFrontendSeams(baseDir = process.cwd()) {
  return scanSeams(baseDir, {
    roots: frontendSeamRoots,
    includeOnly: "^src/",
    rules: frontendSeamRules,
  });
}

/** The frontend seam rule an edge breaks; the rules' sources are disjoint. */
export function frontendSeamRule(edge) {
  const [from] = edge.split(" → ");
  return frontendSeamRules.find(({ from: { path } }) =>
    new RegExp(path).test(from),
  ).name;
}
