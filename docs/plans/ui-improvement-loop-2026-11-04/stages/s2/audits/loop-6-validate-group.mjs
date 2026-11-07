import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
const [model, group] = process.argv.slice(2);
if (!["sol", "opus"].includes(model) || !/^[1-6]$/.test(group))
  throw Error("Exact model and group required");
const dir = "output/ui-loop/s2/loop-6";
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const require = createRequire(import.meta.url);
const Ajv = createRequire(require.resolve("eslint"))("ajv");
const validate = new Ajv({ allErrors: true }).compile(
  read("scripts/ui-loop/audit.schema.json"),
);
const rawPath = `${dir}/raw-${model}-g${group}.json`;
const raw = read(rawPath);
const source = read(`${dir}/source-ready.json`).sourceCommit;
// Frozen raw schema has screens/notes only; source is bound by the frozen run inputs.
if (read(`${dir}/provenance.json`).sourceCommit !== source)
  throw Error("Frozen source mismatch");
if (!validate(raw)) throw Error(JSON.stringify(validate.errors));
const prompt = readFileSync(`${dir}/prompt-${model}-g${group}.md`, "utf8");
const expected = [...prompt.matchAll(/### Screen `([^`]+)`/g)].map((m) => m[1]);
const actual = raw.screens.map((s) => s.id);
if (
  actual.length !== expected.length ||
  new Set(actual).size !== actual.length ||
  actual.some((id) => !expected.includes(id))
)
  throw Error("Coverage mismatch");
const result = read(
  `${dir}/${model === "sol" ? "sol" : "kiro"}-run-results-g${group}.json`,
);
const run =
  model === "sol"
    ? result
    : result[0]?.status === "fulfilled"
      ? result[0].value
      : null;
if (!run || run.exitCode !== 0 || run.group !== Number(group))
  throw Error("Run not exit0");
const receipt = {
  model,
  group: Number(group),
  source,
  exitCode: 0,
  schemaValid: true,
  exactScreenIds: actual,
  rawSha256: createHash("sha256").update(readFileSync(rawPath)).digest("hex"),
  mandatoryInputAccess:
    "Separate evidence-access review required; schema/process validation alone is not gate eligibility.",
};
writeFileSync(
  `${dir}/group-validation-${model}-g${group}.json`,
  JSON.stringify(receipt, null, 2) + "\n",
);
console.log(JSON.stringify(receipt));
