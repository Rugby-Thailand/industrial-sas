import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  evaluateArchitecture,
  longSourceFiles,
  lowerArchitecture,
  maintainedSources,
} from "./arch-score.mjs";
import {
  convexReferences,
  publicCallerStatus,
} from "./public-convex-callers.mjs";

describe("architecture ceilings", () => {
  const baseline = {
    longFiles: {
      "src/shrinks.ts": 1200,
      "convex/grows.ts": 1300,
      "src/drops.ts": 1200,
    },
    backendImports: ["edge A", "edge B"],
    frontendImports: ["ui A", "ui B"],
  };
  const files = {
    "src/shrinks.ts": 1100,
    "convex/grows.ts": 1301,
    "convex/new.ts": 1001,
  };
  const seams = {
    backendImports: ["edge A", "edge C"],
    frontendImports: ["ui B", "ui C"],
  };

  it("flags new files, file growth and unlisted edges despite stable totals", () => {
    expect(evaluateArchitecture(baseline, files, seams)).toEqual({
      fileRegressions: [
        ["convex/grows.ts", 1301],
        ["convex/new.ts", 1001],
      ],
      seamRegressions: {
        backendImports: ["edge C"],
        frontendImports: ["ui C"],
      },
    });
  });

  it("lowers or removes only existing entries", () => {
    expect(lowerArchitecture(baseline, files, seams)).toEqual({
      longFiles: { "src/shrinks.ts": 1100, "convex/grows.ts": 1300 },
      backendImports: ["edge A"],
      frontendImports: ["ui B"],
    });
    expect(
      evaluateArchitecture(
        baseline,
        { "src/shrinks.ts": 1199 },
        { backendImports: ["edge A"], frontendImports: [] },
      ),
    ).toEqual({
      fileRegressions: [],
      seamRegressions: { backendImports: [], frontendImports: [] },
    });
  });

  it("counts physical production source lines and ignores tracked deletions", ({
    onTestFinished,
  }) => {
    const root = mkdtempSync(join(tmpdir(), "industrial-score-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    execFileSync("git", ["init", "--quiet"], { cwd: root });
    const write = (file, text) => {
      const target = join(root, file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
    };
    for (const file of [
      "convex/task.ts",
      "convex/_generated/api.js",
      "src/Screen.fixture.ts",
      "src/Screen.test.tsx",
      "src/data.json",
      "src/local.generated.ts",
      "src/removed.ts",
    ])
      write(file, "// line\r\n".repeat(1001));
    write("src/exact.ts", "// line\n".repeat(999) + "// line");
    execFileSync("git", ["add", "src/removed.ts"], { cwd: root });
    rmSync(join(root, "src/removed.ts"));

    expect(longSourceFiles(maintainedSources(root), root)).toEqual({
      "convex/task.ts": 1001,
    });
  });
});

describe("public Convex callers", () => {
  it("recognizes generated API aliases, while ignoring comments, types and other api objects", () => {
    expect(
      convexReferences(
        "src/ui.ts",
        `
      import "./side-effect";
      import { api as convex } from "../../convex/_generated/api";
      import type { api as other } from "../../convex/_generated/api";
      import * as generated from "../../convex/_generated/api.js";
      const groups = convex.customerLine.groups;
      const list = groups["listGroups"];
      const get = generated.api.workspace.current.readCurrent;
      type Fn = typeof convex.hr.org.managementView;
      type Other = typeof other.hr.org.managementView;
      // convex.hr.org.managementView
      const text = "convex.hr.org.managementView";
      const unrelated = api.hr.org.managementView;
    `,
        new Set([
          "customerLine/groups:listGroups",
          "workspace/current:readCurrent",
          "hr/org:managementView",
        ]),
      ),
    ).toEqual(
      new Set([
        "customerLine/groups:listGroups",
        "workspace/current:readCurrent",
      ]),
    );
  });

  it("recognizes literal script references without treating arbitrary strings as callers", () => {
    expect(
      convexReferences(
        "scripts/run.mjs",
        `
      import { makeFunctionReference as ref } from "convex/server";
      const args = ["exec", "convex", "run", "staging/ops:sweep"];
      const query = ref("staging/ops:status");
      client.action("staging/ops:dispatch", {});
      spawn("convex", ["run", "staging/ops:repair"]);
      const message = "staging/ops:noCaller";
    `,
        new Set([
          "staging/ops:sweep",
          "staging/ops:status",
          "staging/ops:dispatch",
          "staging/ops:repair",
          "staging/ops:noCaller",
        ]),
      ),
    ).toEqual(
      new Set([
        "staging/ops:sweep",
        "staging/ops:status",
        "staging/ops:dispatch",
        "staging/ops:repair",
      ]),
    );
    expect(
      convexReferences(
        "scripts/run.sh",
        `
      # convex run staging/ops:noCaller
      pnpm exec convex run 'staging/ops:sweep'
    `,
        new Set(["staging/ops:sweep", "staging/ops:noCaller"]),
      ),
    ).toEqual(new Set(["staging/ops:sweep"]));
  });

  it("fails only unexempted public gaps and prunes obsolete reasons", () => {
    const inventory = {
      "my/module:called": "public",
      "my/module:missing": "public",
      "my/module:operator": "public",
      "my/module:internal": "internal",
    };
    const operators = {
      "my/module:operator": "Reviewed manual operation.",
      "my/module:removed": "Reviewed manual operation.",
      "my/module:called": "no caller on 2026-12-05; review",
    };
    expect(
      publicCallerStatus(
        [
          [
            "src/ui.ts",
            'import { api } from "../convex/_generated/api"; const ref = api.my.module.called;',
          ],
        ],
        operators,
        inventory,
      ),
    ).toEqual({
      uncalled: ["my/module:missing", "my/module:operator"],
      violations: ["my/module:missing"],
      stale: ["my/module:removed", "my/module:called"],
    });
  });
});
