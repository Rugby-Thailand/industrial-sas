import { execFile, execFileSync } from "node:child_process";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  architectureBaseline,
  frontendSeamRule,
  readArchitectureBaseline,
  scanBackendSeams,
  scanFrontendSeams,
} from "./feature-seams.mjs";
import {
  floatingPromisesBaseline,
  scanFloatingPromises,
} from "./lint-promises.mjs";
import {
  publicOperatorFunctions,
  scanPublicCallers,
} from "./public-convex-callers.mjs";

const buffer = 32 * 1024 * 1024;
const threshold = 1000;

export function maintainedSources(root = process.cwd()) {
  const paths = execFileSync(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
      "src",
      "convex",
      "scripts",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: buffer },
  ).split("\0");
  return [...new Set(paths)]
    .filter(
      (file) =>
        /\.(?:[cm]?[jt]s|[jt]sx|sh)$/.test(file) &&
        !/\.(?:d|test|spec|fixture|generated)\.[cm]?[jt]sx?$/.test(file) &&
        !/(?:^|\/)(?:_generated|__generated__|__tests__|__fixtures__|fixtures)\//.test(
          file,
        ) &&
        lstatSync(resolve(root, file), { throwIfNoEntry: false })?.isFile(),
    )
    .sort();
}

export function longSourceFiles(files, root = process.cwd()) {
  const counts = {};
  for (const file of files) {
    if (!/^(?:src|convex)\//.test(file) || file.endsWith(".sh")) continue;
    const text = readFileSync(resolve(root, file), "utf8");
    const count =
      text.split(/\r\n|\r|\n/).length - Number(/[\r\n]$/.test(text));
    if (count > threshold) counts[file] = count;
  }
  return counts;
}

function orderedCounts(counts) {
  return Object.entries(counts).sort(
    ([a, countA], [b, countB]) => countB - countA || a.localeCompare(b),
  );
}

// Each seam baseline lists exact legacy `from → to` edges.
const seamKeys = ["backendImports", "frontendImports"];

export function evaluateArchitecture(baseline, longFiles, seams) {
  return {
    fileRegressions: orderedCounts(longFiles).filter(
      ([file, count]) => count > (baseline.longFiles[file] ?? threshold),
    ),
    seamRegressions: Object.fromEntries(
      seamKeys.map((key) => {
        const allowed = new Set(baseline[key]);
        return [key, seams[key].filter((edge) => !allowed.has(edge))];
      }),
    ),
  };
}

export function lowerArchitecture(baseline, longFiles, seams) {
  return {
    longFiles: Object.fromEntries(
      Object.entries(baseline.longFiles)
        .filter(([file]) => (longFiles[file] ?? 0) > threshold)
        .map(([file, limit]) => [file, Math.min(longFiles[file], limit)]),
    ),
    ...Object.fromEntries(
      seamKeys.map((key) => {
        const present = new Set(seams[key]);
        return [key, baseline[key].filter((edge) => present.has(edge))];
      }),
    ),
  };
}

async function scanCycles() {
  // The baseline reporter emits the rule violations without the full graph.
  const { stdout } = await promisify(execFile)(
    "pnpm",
    ["--silent", "check:cycles", "--output-type", "baseline"],
    { encoding: "utf8", maxBuffer: buffer },
  );
  return JSON.parse(stdout);
}

function printCount(label, count, limit, next) {
  console.log(
    `${label}: ${count} (ceiling ${limit})${next ? ` · next: ${next}` : ""}`,
  );
}

function saveBaseline(path, data) {
  const next = `${JSON.stringify(data, null, 2)}\n`;
  if (readFileSync(path, "utf8") !== next) writeFileSync(path, next);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--update")) {
    throw new Error("Usage: pnpm arch:score [--update]");
  }
  const baseline = readArchitectureBaseline();
  const operators = JSON.parse(readFileSync(publicOperatorFunctions, "utf8"));
  const sources = maintainedSources();
  const longFiles = longSourceFiles(sources);
  const [backendImports, frontendImports, cycles, promises] = await Promise.all(
    [
      scanBackendSeams(),
      scanFrontendSeams(),
      scanCycles(),
      scanFloatingPromises(),
    ],
  );
  const seams = { backendImports, frontendImports };
  const callers = scanPublicCallers(sources, operators);

  const { fileRegressions, seamRegressions } = evaluateArchitecture(
    baseline,
    longFiles,
    seams,
  );
  const [largest] = orderedCounts(longFiles);
  const [promiseTarget] = orderedCounts(Object.fromEntries(promises.counts));
  const sum = (values) =>
    Array.from(values).reduce((total, count) => total + count, 0);

  printCount(
    "Source files over 1,000 lines",
    Object.keys(longFiles).length,
    Object.keys(baseline.longFiles).length,
    largest &&
      `${largest[0]} (${largest[1]} lines, file ceiling ${baseline.longFiles[largest[0]] ?? threshold})`,
  );
  printCount(
    "Convex feature seam bypasses",
    backendImports.length,
    baseline.backendImports.length,
    backendImports[0],
  );
  printCount(
    "Frontend feature seam bypasses",
    frontendImports.length,
    baseline.frontendImports.length,
    frontendImports[0],
  );
  printCount(
    "Runtime import cycles",
    cycles.length,
    0,
    cycles[0] && `${cycles[0].from} → ${cycles[0].to}`,
  );
  printCount(
    "Floating promises",
    sum(promises.counts.values()),
    sum(promises.baseline.values()),
    promiseTarget && `${promiseTarget[0]} (${promiseTarget[1]})`,
  );
  printCount(
    "Public Convex functions missing a caller or exception",
    callers.violations.length,
    0,
    callers.violations[0],
  );
  console.log(
    `Public Convex functions without a detected caller: ${callers.uncalled.length}`,
  );

  const regressions = [
    ...fileRegressions.map(
      ([file, count]) =>
        `${file}: ${count} lines (ceiling ${baseline.longFiles[file] ?? threshold})`,
    ),
    ...seamRegressions.backendImports.map(
      (edge) => `no-convex-feature-internals: ${edge}`,
    ),
    ...seamRegressions.frontendImports.map(
      (edge) => `${frontendSeamRule(edge)}: ${edge}`,
    ),
    ...cycles.map(({ from, to }) => `no-circular: ${from} → ${to}`),
    ...promises.increased.map(
      ({ file, count, limit }) =>
        `${file}: ${count} floating promises (ceiling ${limit})`,
    ),
    ...callers.violations.map(
      (name) =>
        `${name}: add a production caller or make the function internal`,
    ),
  ];
  if (regressions.length) {
    for (const regression of regressions) console.error(regression);
    process.exitCode = 1;
    return;
  }
  if (args[0] === "--update") {
    saveBaseline(
      architectureBaseline,
      lowerArchitecture(baseline, longFiles, seams),
    );
    saveBaseline(
      floatingPromisesBaseline,
      Object.fromEntries(
        [...promises.baseline.keys()]
          .filter((file) => promises.counts.has(file))
          .map((file) => [file, promises.counts.get(file)]),
      ),
    );
    saveBaseline(
      publicOperatorFunctions,
      Object.fromEntries(
        Object.entries(operators).filter(
          ([name]) => !callers.stale.includes(name),
        ),
      ),
    );
    console.log(
      "Updated ceilings and exceptions where the measured counts fell.",
    );
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(`arch:score: ${error.message}`);
    process.exitCode = 1;
  });
}
