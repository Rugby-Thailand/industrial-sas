import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  aggregateProblems,
  junitSummary,
  parsePorcelainZ,
  presentSecretNames,
  testDiscoveryProblems,
} from "../../scripts/ci/lib.mjs";
import {
  findReusablePrRun,
  verifyPrRunJobs,
} from "../../scripts/ci/reusable-pr-check.mjs";

describe("clean-tree parsing", () => {
  it("lists modified, untracked and renamed paths", () => {
    expect(
      parsePorcelainZ(
        " M convex/_generated/server.js\0?? next-env.d.ts\0R  new.ts\0old.ts\0",
      ),
    ).toEqual([
      { status: " M", path: "convex/_generated/server.js" },
      { status: "??", path: "next-env.d.ts" },
      { status: "R ", path: "new.ts" },
    ]);
    expect(parsePorcelainZ("")).toEqual([]);
  });
});

describe("test discovery guard", () => {
  const tracked = [
    "src/a.test.tsx",
    "tests/integration/b.integration.test.ts",
    "tests/e2e/smoke/c.spec.ts",
    "README.md",
  ];

  it("passes when every tracked test is collected exactly once", () => {
    expect(
      testDiscoveryProblems({
        tracked,
        vitest: [
          { file: "src/a.test.tsx", projectName: "unit" },
          {
            file: "tests/integration/b.integration.test.ts",
            projectName: "integration",
          },
        ],
        playwright: ["tests/e2e/smoke/c.spec.ts", "tests/e2e/smoke/c.spec.ts"],
      }),
    ).toEqual([]);
  });

  it("reports silently excluded, doubly collected and untracked tests", () => {
    expect(
      testDiscoveryProblems({
        tracked,
        vitest: [
          { file: "src/a.test.tsx", projectName: "unit" },
          { file: "src/a.test.tsx", projectName: "a11y" },
          { file: "src/untracked.test.ts", projectName: "unit-node" },
        ],
        playwright: [],
      }),
    ).toEqual([
      "src/a.test.tsx: collected more than once (vitest:unit, vitest:a11y)",
      "src/untracked.test.ts: collected but not tracked by git",
      "tests/e2e/smoke/c.spec.ts: not collected by any runner",
      "tests/integration/b.integration.test.ts: not collected by any runner",
    ]);
  });
});

describe("merged JUnit summary", () => {
  it("reads totals from the root element", () => {
    expect(
      junitSummary(
        '<?xml version="1.0"?><testsuites name="vitest" tests="12" failures="1" errors="0" skipped="2" time="1"><testsuite/></testsuites>',
      ),
    ).toEqual({ tests: 12, failures: 1, errors: 0, skipped: 2 });
  });

  it("refuses a report without a root element", () => {
    expect(() => junitSummary("")).toThrow();
  });
});

describe("secret presence", () => {
  it("returns names of set variables only", () => {
    expect(
      presentSecretNames({ CONVEX_DEPLOY_KEY: " ", CONVEX_ADMIN_KEY: "x" }, [
        "CONVEX_DEPLOY_KEY",
        "CONVEX_ADMIN_KEY",
        "CONVEX_DEPLOYMENT",
      ]),
    ).toEqual(["CONVEX_ADMIN_KEY"]);
  });
});

describe("aggregate quality gate", () => {
  const base = { validate: "success", test: "success", build: "success" };

  it("passes only when every mandatory job succeeded", () => {
    expect(aggregateProblems({ event: "push", results: base })).toEqual([]);
    for (const state of ["failure", "cancelled", "skipped", ""]) {
      expect(
        aggregateProblems({ event: "push", results: { ...base, test: state } }),
      ).toHaveLength(1);
    }
    expect(aggregateProblems({ event: "push", results: {} })).toEqual([
      "no jobs reported",
    ]);
  });

  it("requires PR-only jobs on pull requests and an intentional skip elsewhere", () => {
    const pullRequestOnly = ["dependency-review"];
    const withReview = (state: string) => ({
      ...base,
      "dependency-review": state,
    });
    expect(
      aggregateProblems({
        event: "pull_request",
        results: withReview("success"),
        pullRequestOnly,
      }),
    ).toEqual([]);
    for (const state of ["skipped", "failure", "cancelled"]) {
      expect(
        aggregateProblems({
          event: "pull_request",
          results: withReview(state),
          pullRequestOnly,
        }),
      ).toHaveLength(1);
    }
    for (const event of ["push", "workflow_dispatch"]) {
      expect(
        aggregateProblems({
          event,
          results: withReview("skipped"),
          pullRequestOnly,
        }),
      ).toEqual([]);
      expect(
        aggregateProblems({
          event,
          results: withReview("success"),
          pullRequestOnly,
        }),
      ).toHaveLength(1);
    }
  });

  const required = ["validate", "test", "browser", "dependency-review"];
  const all = (overrides: Record<string, string> = {}) => ({
    validate: "success",
    test: "success",
    browser: "success",
    "dependency-review": "success",
    ...overrides,
  });

  it("requires every declared job on pull requests, including dependency review", () => {
    const pullRequestOnly = ["dependency-review"];
    expect(
      aggregateProblems({
        event: "pull_request",
        results: all(),
        required,
        pullRequestOnly,
      }),
    ).toEqual([]);
    for (const job of required) {
      for (const state of ["failure", "cancelled", "skipped"]) {
        expect(
          aggregateProblems({
            event: "pull_request",
            results: all({ [job]: state }),
            required,
            pullRequestOnly,
          }),
        ).toEqual([`${job}: ${state} (expected success)`]);
      }
    }
  });

  it("accepts the PR-only skip only on push and workflow_dispatch", () => {
    const pullRequestOnly = ["dependency-review"];
    for (const event of ["push", "workflow_dispatch"]) {
      expect(
        aggregateProblems({
          event,
          results: all({ "dependency-review": "skipped" }),
          required,
          pullRequestOnly,
        }),
      ).toEqual([]);
      // A mandatory job may never be skipped on main.
      expect(
        aggregateProblems({
          event,
          results: all({ "dependency-review": "skipped", browser: "skipped" }),
          required,
          pullRequestOnly,
        }),
      ).toEqual(["browser: skipped (expected success)"]);
    }
    for (const event of [
      "schedule",
      "merge_group",
      "pull_request_target",
      "",
    ]) {
      expect(
        aggregateProblems({
          event,
          results: all({ "dependency-review": "skipped" }),
          required,
          pullRequestOnly,
        }),
      ).toContain(`event ${event || "missing"}: not an aggregate event`);
    }
  });

  it("fails when needs and the declared required jobs drift apart", () => {
    const withoutBrowser = Object.fromEntries(
      Object.entries(all()).filter(([job]) => job !== "browser"),
    );
    expect(
      aggregateProblems({
        event: "push",
        results: withoutBrowser,
        required,
        pullRequestOnly: [],
      }),
    ).toEqual(["browser: missing (expected success)"]);
    expect(
      aggregateProblems({
        event: "push",
        results: { ...all(), extra: "success" },
        required,
      }),
    ).toEqual(["extra: reported but not declared required"]);
    expect(
      aggregateProblems({
        event: "push",
        results: all(),
        required: required.filter((job) => job !== "dependency-review"),
        pullRequestOnly: ["dependency-review"],
      }),
    ).toEqual([
      "dependency-review: PR-only job is not a required job",
      "dependency-review: reported but not declared required",
    ]);
  });

  it("permits reused PR check skips only on push with a passing push-only preflight job", () => {
    const withPreflight = [
      "preflight",
      "validate",
      "test",
      "browser",
      "dependency-review",
    ];
    expect(
      aggregateProblems({
        event: "push",
        results: {
          preflight: "success",
          validate: "skipped",
          test: "skipped",
          browser: "skipped",
          "dependency-review": "skipped",
        },
        required: withPreflight,
        pullRequestOnly: ["dependency-review"],
        pushOnly: ["preflight"],
        reusedPrCheck: true,
      }),
    ).toEqual([]);

    // On push without reuse, preflight and all quality jobs must succeed.
    expect(
      aggregateProblems({
        event: "push",
        results: {
          preflight: "success",
          validate: "success",
          test: "success",
          browser: "success",
          "dependency-review": "skipped",
        },
        required: withPreflight,
        pullRequestOnly: ["dependency-review"],
        pushOnly: ["preflight"],
        reusedPrCheck: false,
      }),
    ).toEqual([]);

    // On pull_request and workflow_dispatch, preflight must be skipped and reuse is forbidden.
    expect(
      aggregateProblems({
        event: "pull_request",
        results: {
          preflight: "skipped",
          validate: "success",
          test: "success",
          browser: "success",
          "dependency-review": "success",
        },
        required: withPreflight,
        pullRequestOnly: ["dependency-review"],
        pushOnly: ["preflight"],
        reusedPrCheck: false,
      }),
    ).toEqual([]);
    expect(
      aggregateProblems({
        event: "pull_request",
        results: {
          preflight: "skipped",
          validate: "skipped",
          test: "skipped",
          browser: "skipped",
          "dependency-review": "success",
        },
        required: withPreflight,
        pullRequestOnly: ["dependency-review"],
        pushOnly: ["preflight"],
        reusedPrCheck: true,
      }),
    ).toContain("reused PR check is only allowed on push (got pull_request)");
    expect(
      aggregateProblems({
        event: "workflow_dispatch",
        results: {
          preflight: "skipped",
          validate: "skipped",
          test: "skipped",
          browser: "skipped",
          "dependency-review": "skipped",
        },
        required: withPreflight,
        pullRequestOnly: ["dependency-review"],
        pushOnly: ["preflight"],
        reusedPrCheck: true,
      }),
    ).toContain(
      "reused PR check is only allowed on push (got workflow_dispatch)",
    );
    // If preflight failed on push, check fails closed.
    expect(
      aggregateProblems({
        event: "push",
        results: {
          preflight: "failure",
          validate: "skipped",
          test: "skipped",
          browser: "skipped",
          "dependency-review": "skipped",
        },
        required: withPreflight,
        pullRequestOnly: ["dependency-review"],
        pushOnly: ["preflight"],
        reusedPrCheck: false,
      }),
    ).toContain("preflight: failure (expected success)");
  });
});

describe("reusable PR check preflight", () => {
  const repo = "Rugby-Thailand/industrial-sas";
  const sha = "a".repeat(40);
  const baseSha = "b".repeat(40);
  const headSha = "c".repeat(40);
  const treeSha = "d".repeat(40);

  const greenJobs = [
    { name: "Reuse PR check", status: "completed", conclusion: "skipped" },
    { name: "Validate (static)", status: "completed", conclusion: "success" },
    {
      name: "Validate (contracts)",
      status: "completed",
      conclusion: "success",
    },
    { name: "Tests (1/5)", status: "completed", conclusion: "success" },
    { name: "Browser (smoke)", status: "completed", conclusion: "success" },
    { name: "Dependency review", status: "completed", conclusion: "success" },
    { name: "check", status: "completed", conclusion: "success" },
    { name: "Deploy production", status: "completed", conclusion: "skipped" },
  ];

  function createFixtureFetcher(overrides: Record<string, unknown> = {}) {
    const responses: Record<string, unknown> = {
      [`/repos/${repo}/git/commits/${sha}`]: { sha, tree: { sha: treeSha } },
      [`/repos/${repo}/commits/${sha}/pulls?per_page=10`]: [
        {
          number: 358,
          state: "closed",
          merged_at: "2026-12-21T03:17:42Z",
          merge_commit_sha: sha,
          base: { ref: "main", sha: baseSha },
          head: { sha: headSha },
        },
      ],
      [`/repos/${repo}/git/commits/${headSha}`]: {
        sha: headSha,
        tree: { sha: treeSha },
      },
      [`/repos/${repo}/compare/${baseSha}...${headSha}`]: {
        status: "ahead",
        behind_by: 0,
        ahead_by: 2,
      },
      [`/repos/${repo}/actions/workflows/quality.yml/runs?head_sha=${headSha}&event=pull_request&per_page=20`]:
        {
          workflow_runs: [
            {
              id: 50719553123,
              path: ".github/workflows/quality.yml",
              event: "pull_request",
              head_sha: headSha,
              status: "completed",
              conclusion: "success",
              head_commit: { tree_id: treeSha },
            },
          ],
        },
      [`/repos/${repo}/actions/runs/50719553123/jobs?per_page=100&page=1`]: {
        total_count: greenJobs.length,
        jobs: greenJobs,
      },
      ...overrides,
    };
    return async (path: string) => {
      if (!(path in responses)) throw new Error(`Unexpected path: ${path}`);
      return responses[path];
    };
  }

  it("reuses a green PR quality run when the exact tree and ancestry match", async () => {
    const result = await findReusablePrRun({
      eventName: "push",
      ref: "refs/heads/main",
      repository: repo,
      sha,
      fetchJson: createFixtureFetcher(),
    });
    expect(result).toMatchObject({
      reusable: true,
      prNumber: 358,
      runId: 50719553123,
      headSha,
      treeSha,
    });
  });

  it("refuses reuse on non-push events or non-main refs", async () => {
    const fetchJson = createFixtureFetcher();
    expect(
      (
        await findReusablePrRun({
          eventName: "pull_request",
          ref: "refs/heads/main",
          repository: repo,
          sha,
          fetchJson,
        })
      ).reusable,
    ).toBe(false);
    expect(
      (
        await findReusablePrRun({
          eventName: "push",
          ref: "refs/heads/other",
          repository: repo,
          sha,
          fetchJson,
        })
      ).reusable,
    ).toBe(false);
  });

  it("refuses reuse when no merged PR matches or tree/base differ", async () => {
    expect(
      (
        await findReusablePrRun({
          eventName: "push",
          ref: "refs/heads/main",
          repository: repo,
          sha,
          fetchJson: createFixtureFetcher({
            [`/repos/${repo}/commits/${sha}/pulls?per_page=10`]: [],
          }),
        })
      ).reusable,
    ).toBe(false);

    expect(
      (
        await findReusablePrRun({
          eventName: "push",
          ref: "refs/heads/main",
          repository: repo,
          sha,
          fetchJson: createFixtureFetcher({
            [`/repos/${repo}/git/commits/${headSha}`]: {
              sha: headSha,
              tree: { sha: "e".repeat(40) },
            },
          }),
        })
      ).reusable,
    ).toBe(false);

    expect(
      (
        await findReusablePrRun({
          eventName: "push",
          ref: "refs/heads/main",
          repository: repo,
          sha,
          fetchJson: createFixtureFetcher({
            [`/repos/${repo}/compare/${baseSha}...${headSha}`]: {
              status: "diverged",
              behind_by: 1,
              ahead_by: 1,
            },
          }),
        })
      ).reusable,
    ).toBe(false);
  });

  it("refuses reuse when the latest pull_request run failed even if an older one passed", async () => {
    const result = await findReusablePrRun({
      eventName: "push",
      ref: "refs/heads/main",
      repository: repo,
      sha,
      fetchJson: createFixtureFetcher({
        [`/repos/${repo}/actions/workflows/quality.yml/runs?head_sha=${headSha}&event=pull_request&per_page=20`]:
          {
            workflow_runs: [
              {
                id: 100,
                path: ".github/workflows/quality.yml",
                event: "pull_request",
                head_sha: headSha,
                status: "completed",
                conclusion: "success",
                head_commit: { tree_id: treeSha },
              },
              {
                id: 200,
                path: ".github/workflows/quality.yml",
                event: "pull_request",
                head_sha: headSha,
                status: "completed",
                conclusion: "failure",
                head_commit: { tree_id: treeSha },
              },
            ],
          },
      }),
    });
    expect(result.reusable).toBe(false);
    expect(result.reason).toContain("200");
  });

  it("validates the job list of the candidate PR run", () => {
    expect(verifyPrRunJobs(greenJobs)).toBeNull();
    expect(verifyPrRunJobs([])).toContain("no jobs");
    expect(
      verifyPrRunJobs(greenJobs.filter((job) => job.name !== "check")),
    ).toContain("expected one check job");
    expect(
      verifyPrRunJobs(
        greenJobs.map((job) =>
          job.name === "Browser (smoke)"
            ? { ...job, conclusion: "failure" }
            : job,
        ),
      ),
    ).toContain("ended with failure");
    expect(verifyPrRunJobs(greenJobs, greenJobs.length + 1)).toContain(
      "truncated",
    );
  });

  it("falls back safely to reusable=false in the CLI when the GitHub API is unreachable", () => {
    const dir = mkdtempSync(join(tmpdir(), "ci-reusable-pr-"));
    const output = join(dir, "github-output");
    const summary = join(dir, "summary.md");
    try {
      const result = spawnSync(
        process.execPath,
        [resolve("scripts/ci/reusable-pr-check.mjs")],
        {
          encoding: "utf8",
          env: {
            NODE_ENV: "test",
            PATH: process.env.PATH ?? "",
            GITHUB_EVENT_NAME: "push",
            GITHUB_REF: "refs/heads/main",
            GITHUB_REPOSITORY: repo,
            GITHUB_SHA: sha,
            GITHUB_API_URL: "http://127.0.0.1:1",
            GITHUB_OUTPUT: output,
            GITHUB_STEP_SUMMARY: summary,
          },
        },
      );
      expect(result.status).toBe(0);
      expect(readFileSync(output, "utf8")).toBe("reusable=false\n");
      expect(readFileSync(summary, "utf8")).toContain("Running full CI");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
