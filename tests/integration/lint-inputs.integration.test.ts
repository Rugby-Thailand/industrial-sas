import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();
const oxlintBin = resolve("node_modules/.bin/oxlint");
const oxlintConfig = resolve(".oxlintrc.json");

function runOxlintFixture(files: Record<string, string>) {
  const cwd = mkdtempSync(join(tmpdir(), "oxlint-inputs-"));
  try {
    // Oxlint resolves ignorePatterns relative to the config file directory.
    copyFileSync(oxlintConfig, join(cwd, ".oxlintrc.json"));
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = join(cwd, relativePath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content);
    }
    const result = spawnSync(
      oxlintBin,
      [
        "--format",
        "json",
        "--no-error-on-unmatched-pattern",
        "--disable-nested-config",
      ],
      { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
    );
    if (result.error) throw result.error;
    return {
      status: result.status,
      report: JSON.parse(result.stdout) as {
        number_of_files: number;
        diagnostics: Array<{
          code?: string;
          filename?: string;
          message?: string;
        }>;
      },
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

describe("root lint inputs", () => {
  it("ignores local scratch files and nested checkouts", async () => {
    const ignoredPaths = [
      ".claude/worktrees/agent-fixture/src/app/page.tsx",
      ".claude-worktrees/fixture/convex/_generated/api.js",
      "tmp/bug-audit/fixture.ts",
      "temp/fixture.ts",
    ];
    for (const path of ignoredPaths) {
      expect(await eslint.isPathIgnored(path), path).toBe(true);
    }

    const { status, report } = runOxlintFixture(
      Object.fromEntries(
        ignoredPaths.map((path) => [path, "const unusedProbe = 1;\n"]),
      ),
    );
    expect(status).toBe(0);
    expect(report.number_of_files).toBe(0);
    expect(report.diagnostics).toEqual([]);
  });

  it("still reports violations in maintained source, tests, scripts and documentation tools", async () => {
    const maintainedPaths = [
      "src/lib/lint-input-fixture.ts",
      "convex/lib/lint-input-fixture.ts",
      "tests/integration/lint-input-fixture.test.ts",
      "scripts/ci/lint-input-fixture.mjs",
      "docs/operations/lint-input-fixture.mjs",
    ];

    for (const filePath of maintainedPaths) {
      expect(await eslint.isPathIgnored(filePath), filePath).toBe(false);
      const source = filePath.startsWith("src/")
        ? 'import { Select } from "radix-ui";\nvoid Select;\n'
        : filePath.startsWith("convex/")
          ? 'import { query } from "../_generated/server";\nvoid query;\n'
          : "const = ;\n";
      const [result] = await eslint.lintText(source, { filePath });
      expect(result?.errorCount, filePath).toBeGreaterThan(0);
      if (filePath.startsWith("src/") || filePath.startsWith("convex/")) {
        expect(
          result?.messages.map(({ ruleId }) => ruleId),
          filePath,
        ).toContain("@typescript-eslint/no-restricted-imports");
      } else {
        expect(result?.fatalErrorCount, filePath).toBe(1);
      }
    }

    const tsPaths = maintainedPaths.filter((path) => path.endsWith(".ts"));
    const mjsPaths = maintainedPaths.filter((path) => path.endsWith(".mjs"));

    const tsRun = runOxlintFixture(
      Object.fromEntries(
        tsPaths.map((path) => [path, "const unusedProbe = 1;\n"]),
      ),
    );
    expect(tsRun.status).toBe(1);
    expect(tsRun.report.number_of_files).toBe(tsPaths.length);
    for (const path of tsPaths) {
      expect(
        tsRun.report.diagnostics.some(
          (item) =>
            item.filename === path && item.code === "eslint(no-unused-vars)",
        ),
        path,
      ).toBe(true);
    }

    const mjsRun = runOxlintFixture(
      Object.fromEntries(mjsPaths.map((path) => [path, "const = ;\n"])),
    );
    expect(mjsRun.status).toBe(1);
    expect(mjsRun.report.number_of_files).toBe(mjsPaths.length);
    for (const path of mjsPaths) {
      expect(
        mjsRun.report.diagnostics.some((item) => item.filename === path),
        path,
      ).toBe(true);
    }
  });
});
