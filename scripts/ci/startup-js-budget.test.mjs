import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { afterEach, test } from "vitest";

import { budgetReport, measureRoutes } from "./startup-js-budget.mjs";

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

/** A fake build: chunk files plus the route stats Turbopack writes. */
function build(chunks, stats) {
  const root = mkdtempSync(join(tmpdir(), "startup-js-budget-"));
  roots.push(root);
  mkdirSync(join(root, ".next/static/chunks"), { recursive: true });
  mkdirSync(join(root, ".next/diagnostics"), { recursive: true });
  for (const [path, body] of Object.entries(chunks))
    writeFileSync(join(root, path), body);
  writeFileSync(
    join(root, ".next/diagnostics/route-bundle-stats.json"),
    JSON.stringify(stats),
  );
  return root;
}

const shared = ".next/static/chunks/shared.js";
const page = ".next/static/chunks/page.js";
const brotli = (text) => brotliCompressSync(Buffer.from(text)).length;

test("sums each route's first-load JS once per chunk and skips CSS", () => {
  const sharedBody = "console.log('shared');".repeat(40);
  const pageBody = "export const page = 1;".repeat(10);
  const root = build(
    {
      [shared]: sharedBody,
      [page]: pageBody,
      ".next/static/chunks/app.css": "body{color:red}",
    },
    [
      {
        route: "/[locale]/dashboard",
        firstLoadUncompressedJsBytes: 0,
        firstLoadChunkPaths: [
          shared,
          page,
          shared,
          ".next/static/chunks/app.css",
        ],
      },
    ],
  );

  const { missingStats, rows } = measureRoutes({
    root,
    distDir: ".next",
    routes: ["/[locale]/dashboard", "/[locale]/finished-goods"],
  });

  assert.equal(missingStats, null);
  assert.deepEqual(rows, [
    {
      route: "/[locale]/dashboard",
      raw: sharedBody.length + pageBody.length,
      brotli: brotli(sharedBody) + brotli(pageBody),
      chunks: 2,
    },
    { route: "/[locale]/finished-goods", missing: true },
  ]);
});

test("reports a build without route stats instead of failing", () => {
  const root = mkdtempSync(join(tmpdir(), "startup-js-budget-"));
  roots.push(root);

  const { missingStats, rows } = measureRoutes({
    root,
    distDir: ".next",
    routes: ["/[locale]/dashboard"],
  });

  assert.equal(
    missingStats,
    join(root, ".next/diagnostics/route-bundle-stats.json"),
  );
  assert.deepEqual(rows, []);
});

test("lists the routes over budget and the room left on the others", () => {
  const { markdown, over } = budgetReport(
    [
      { route: "/a", raw: 4096, brotli: 2048, chunks: 1 },
      { route: "/b", raw: 4096, brotli: 1024, chunks: 1 },
      { route: "/c", missing: true },
    ],
    { "/a": 1024, "/b": 2048, "/c": 1024 },
  );

  assert.deepEqual(
    over.map((row) => row.route),
    ["/a"],
  );
  assert.match(
    markdown,
    /\| `\/a` \| 2\.0 KB \| 4\.0 KB \| 1\.0 KB \| over by 1\.0 KB \|/,
  );
  assert.match(
    markdown,
    /\| `\/b` \| 1\.0 KB \| 4\.0 KB \| 2\.0 KB \| 1\.0 KB left \|/,
  );
  assert.match(markdown, /\| `\/c` \| not in the build \| \| 1\.0 KB \| ⚠️ \|/);
});
