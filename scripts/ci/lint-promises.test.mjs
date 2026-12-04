import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";

import { checkFloatingPromises } from "./lint-promises.mjs";

const existing = "src/old.ts";
const added = "shared/new.ts";
const diagnostic = (filename) => ({
  filename,
  code: "typescript(no-floating-promises)",
});

for (const { name, files, increased, decreased } of [
  {
    name: "passes equal counts",
    files: [existing, existing],
    increased: [],
    decreased: false,
  },
  {
    name: "passes reduced counts",
    files: [existing],
    increased: [],
    decreased: true,
  },
  {
    name: "passes removal of all findings",
    files: [],
    increased: [],
    decreased: true,
  },
  {
    name: "rejects a count increase",
    files: [existing, existing, existing],
    increased: [{ file: existing, count: 3, limit: 2 }],
    decreased: false,
  },
  {
    name: "rejects a new file even when the total falls",
    files: [added],
    increased: [{ file: added, count: 1, limit: 0 }],
    decreased: true,
  },
]) {
  await test(`floating-promise baseline ${name}`, ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), "industrial-promise-baseline-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const baseline = join(root, "baseline.json");
    writeFileSync(baseline, JSON.stringify({ [existing]: 2 }));
    const result = checkFloatingPromises(files.map(diagnostic), baseline);
    assert.deepEqual(result.increased, increased);
    assert.equal(result.decreased, decreased);
  });
}
