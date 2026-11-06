#!/usr/bin/env node
// Validate process exits, frozen schema and exact coverage before frozen scoring.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const [loop, auditor] = process.argv.slice(2);
if (!/^\d+$/.test(loop ?? "") || !["sol", "opus"].includes(auditor))
  throw Error("Provide a loop number and sol or opus");
const require = createRequire(import.meta.url);
// Use the schema validator already installed with the pinned ESLint toolchain.
const Ajv = createRequire(require.resolve("eslint"))("ajv");
const schemaPath = "scripts/ui-loop/audit.schema.json";
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const hash = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const validate = new Ajv({ allErrors: true }).compile(read(schemaPath));
const dir = resolve(`output/ui-loop/s2/loop-${loop}`);
const expected = read(
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s2/screens.json",
).screens.map((screen) => screen.id);
const prompts = readdirSync(dir)
  .filter((file) => new RegExp(`^prompt-${auditor}-g\\d+\\.md$`).test(file))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
if (!prompts.length) throw Error("No frozen prompts found");
const groups = prompts.map((prompt) => {
  const group = Number(prompt.match(/-g(\d+)\.md$/)[1]);
  const expectedIds = [
    ...readFileSync(resolve(dir, prompt), "utf8").matchAll(
      /### Screen `([^`]+)`/g,
    ),
  ].map((match) => match[1]);
  const rawFile = `raw-${auditor}-g${group}.json`;
  const resultFile = `${auditor === "sol" ? "sol" : "kiro"}-run-results-g${group}.json`;
  const raw = read(resolve(dir, rawFile));
  const result = read(resolve(dir, resultFile));
  const run =
    auditor === "sol"
      ? result
      : result.length === 1 && result[0].status === "fulfilled"
        ? result[0].value
        : null;
  if (!run || run.exitCode !== 0 || run.group !== group)
    throw Error(`Group ${group} did not complete successfully`);
  if (auditor === "sol" && run.model !== "gpt-6.1-sol")
    throw Error(`Unexpected model for group ${group}`);
  if (!validate(raw))
    throw Error(`Group ${group}: ${JSON.stringify(validate.errors)}`);
  const ids = raw.screens.map((screen) => screen.id);
  if (
    ids.length !== expectedIds.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !expectedIds.includes(id))
  )
    throw Error(`Group ${group} does not match its frozen prompt`);
  return {
    group,
    exitCode: run.exitCode,
    screens: ids,
    promptSha256: hash(resolve(dir, prompt)),
    rawSha256: hash(resolve(dir, rawFile)),
    resultSha256: hash(resolve(dir, resultFile)),
  };
});
const ids = groups.flatMap((group) => group.screens);
if (
  ids.length !== expected.length ||
  new Set(ids).size !== ids.length ||
  ids.some((id) => !expected.includes(id))
)
  throw Error("Full-stage coverage is incomplete or duplicated");
writeFileSync(
  resolve(dir, `validation-${auditor}.json`),
  JSON.stringify(
    { auditor, schemaSha256: hash(schemaPath), groups, screens: ids.length },
    null,
    2,
  ) + "\n",
);
console.log(
  `${auditor}: ${groups.length} successful groups, frozen schema valid, ${ids.length} unique expected screens`,
);
