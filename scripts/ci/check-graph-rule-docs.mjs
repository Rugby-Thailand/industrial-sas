import { readFileSync } from "node:fs";

import graphConfig, {
  backendSeamRule,
  frontendSeamRules,
} from "../../dependency-cruiser.config.mjs";
import cyclesConfig from "../../dependency-cruiser.cycles.mjs";

const map = readFileSync(
  new URL("../../docs/architecture/module-map.md", import.meta.url),
  "utf8",
);
const documentedRules = new Set(
  Array.from(map.matchAll(/^- `([^`]+)`(?=\s|$)/gm), ([, name]) => name),
);
const missingRules = [
  graphConfig,
  cyclesConfig,
  { forbidden: [backendSeamRule, ...frontendSeamRules] },
]
  .flatMap(({ forbidden, required }) => [
    ...(forbidden ?? []),
    ...(required ?? []),
  ])
  .map((rule) => rule.name)
  .filter((name) => name && !documentedRules.has(name));

if (missingRules.length > 0) {
  console.error(
    `List these dependency-cruiser rules in docs/architecture/module-map.md: ${missingRules.join(", ")}`,
  );
  process.exitCode = 1;
}
