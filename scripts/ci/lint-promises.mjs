import { execFileSync, spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const root = fileURLToPath(new URL("../../", import.meta.url));
const rule = "typescript(no-floating-promises)";
export const floatingPromisesBaseline = new URL(
  "./floating-promises-baseline.json",
  import.meta.url,
);

export function checkFloatingPromises(diagnostics, baselinePath) {
  const data = JSON.parse(readFileSync(baselinePath, "utf8"));
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.values(data).some(
      (count) => !Number.isSafeInteger(count) || count < 1,
    )
  ) {
    throw new Error(
      "Expected a floating-promise baseline of file paths and positive counts.",
    );
  }
  const baseline = new Map(Object.entries(data));

  const counts = new Map();
  for (const diagnostic of diagnostics) {
    if (diagnostic.code !== rule || !diagnostic.filename) {
      throw new Error(`Unexpected oxlint diagnostic: ${diagnostic.message}`);
    }
    const file = diagnostic.filename.split(sep).join("/");
    counts.set(file, (counts.get(file) ?? 0) + 1);
  }

  const increased = [...counts]
    .map(([file, count]) => ({ file, count, limit: baseline.get(file) ?? 0 }))
    .filter(({ count, limit }) => count > limit)
    .sort((a, b) => a.file.localeCompare(b.file));
  const decreased = [...baseline].some(
    ([file, limit]) => (counts.get(file) ?? 0) < limit,
  );
  return { baseline, counts, increased, decreased };
}

export async function scanFloatingPromises() {
  // Reuse ESLint's scope for the repository's maintained JS and TS files.
  const eslint = new ESLint({ cwd: root });
  const candidates = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  ).split("\0");
  const scripts = [...new Set(candidates)].filter(
    (file) =>
      /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file) &&
      lstatSync(resolve(root, file), { throwIfNoEntry: false })?.isFile(),
  );
  const ignored = await Promise.all(
    scripts.map((file) => eslint.isPathIgnored(file)),
  );
  const files = scripts.filter((_, index) => !ignored[index]);
  const result = spawnSync(
    "node_modules/.bin/oxlint",
    [
      "--type-aware",
      "--threads",
      "2",
      "-A",
      "all",
      "-D",
      "typescript/no-floating-promises",
      "--format",
      "json",
      "--no-ignore",
      "--disable-nested-config",
      "--",
      ...files,
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(
      result.stderr || `oxlint stopped with ${result.signal ?? result.status}`,
    );
  }
  const report = JSON.parse(result.stdout);
  if (
    report.number_of_rules !== 1 ||
    report.number_of_files !== files.length ||
    !Array.isArray(report.diagnostics) ||
    result.status !== Number(report.diagnostics.length > 0)
  ) {
    throw new Error(
      result.stderr || "oxlint did not complete the floating-promise check.",
    );
  }

  return {
    ...checkFloatingPromises(report.diagnostics, floatingPromisesBaseline),
    diagnostics: report.diagnostics,
  };
}

async function main() {
  const { counts, increased, decreased, diagnostics } =
    await scanFloatingPromises();
  for (const { file, count, limit } of increased) {
    console.error(`${file}: ${count} floating promises (baseline ${limit})`);
    for (const diagnostic of diagnostics.filter(
      (item) => item.filename.split(sep).join("/") === file,
    )) {
      const { line, column } = diagnostic.labels[0].span;
      console.error(`  ${line}:${column} ${diagnostic.message}`);
    }
  }
  if (increased.length) {
    process.exitCode = 1;
    return;
  }
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  console.log(
    `Floating promises: ${total} across ${counts.size} files (within baseline).`,
  );
  if (decreased)
    console.log("Lower the baseline for files with fewer findings.");
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(`lint:promises: ${error.message}`);
    process.exitCode = 1;
  });
}
