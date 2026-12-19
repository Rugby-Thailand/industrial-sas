#!/usr/bin/env node
// Start-up JavaScript budget, report-only (AGENTS.md: a new CI audit starts
// report-only and becomes required after 20 consecutive green runs).
//
// A Turbopack `next build` records each route's first-load chunks in
// `<distDir>/diagnostics/route-bundle-stats.json`. This sums their brotli
// size for the routes in `startup-js-budget.json` and compares each with its
// budget. Clerk's CDN scripts are not part of the build and are not counted.
//
//   node scripts/ci/startup-js-budget.mjs [--dist=.next] [--strict]
//
// It exits 0 whatever it finds; `--strict` exits 1 over budget, for when the
// check becomes required.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync } from "node:zlib";

const STATS = join("diagnostics", "route-bundle-stats.json");

/**
 * First-load JS per budgeted route, in bytes. `root` is where the build ran:
 * Next records chunk paths relative to it.
 */
export function measureRoutes({ root, distDir, routes }) {
  const statsFile = join(root, distDir, STATS);
  if (!existsSync(statsFile)) return { missingStats: statsFile, rows: [] };
  const stats = JSON.parse(readFileSync(statsFile, "utf8"));
  const sizes = new Map();
  const size = (chunk) => {
    let known = sizes.get(chunk);
    if (known === undefined) {
      const bytes = readFileSync(join(root, chunk));
      known = { raw: bytes.length, brotli: brotliCompressSync(bytes).length };
      sizes.set(chunk, known);
    }
    return known;
  };
  const rows = routes.map((route) => {
    const entry = stats.find((row) => row.route === route);
    if (!entry) return { route, missing: true };
    const chunks = [...new Set(entry.firstLoadChunkPaths)].filter((chunk) =>
      chunk.endsWith(".js"),
    );
    let raw = 0;
    let brotli = 0;
    for (const chunk of chunks) {
      const measured = size(chunk);
      raw += measured.raw;
      brotli += measured.brotli;
    }
    return { route, raw, brotli, chunks: chunks.length };
  });
  return { missingStats: null, rows };
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

/** Markdown for the job summary, and the routes over their budget. */
export function budgetReport(rows, budgets) {
  const lines = [
    "### Start-up JS budget (report-only)",
    "",
    "| Route | First-load JS (brotli) | Raw | Budget | |",
    "| --- | ---: | ---: | ---: | --- |",
  ];
  const over = [];
  for (const row of rows) {
    const budget = budgets[row.route];
    if (row.missing) {
      lines.push(
        `| \`${row.route}\` | not in the build | | ${kb(budget)} | ⚠️ |`,
      );
      continue;
    }
    const exceeded = row.brotli > budget;
    if (exceeded) over.push(row);
    const delta = row.brotli - budget;
    lines.push(
      `| \`${row.route}\` | ${kb(row.brotli)} | ${kb(row.raw)} | ${kb(budget)} | ${
        exceeded ? `over by ${kb(delta)}` : `${kb(-delta)} left`
      } |`,
    );
  }
  return { markdown: `${lines.join("\n")}\n`, over };
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const args = process.argv.slice(2);
  const strict = args.includes("--strict");
  const dist = args.find((arg) => arg.startsWith("--dist="));
  const distDir =
    dist?.slice("--dist=".length) || process.env.NEXT_DIST_DIR || ".next";
  const { routes: budgets } = JSON.parse(
    readFileSync(join(root, "scripts/ci/startup-js-budget.json"), "utf8"),
  );
  const { missingStats, rows } = measureRoutes({
    root,
    distDir,
    routes: Object.keys(budgets),
  });
  if (missingStats) {
    console.log(
      `::warning::No route bundle stats at ${missingStats}; run a Turbopack next build first.`,
    );
    process.exit(strict ? 1 : 0);
  }
  const { markdown, over } = budgetReport(rows, budgets);
  console.log(markdown);
  for (const row of rows.filter((candidate) => candidate.missing))
    console.log(`::warning::${row.route} is not in the build's route stats.`);
  for (const row of over)
    console.log(
      `::warning::${row.route} loads ${kb(row.brotli)} of JS at start, over its ${kb(budgets[row.route])} budget.`,
    );
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  process.exit(strict && over.length > 0 ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
