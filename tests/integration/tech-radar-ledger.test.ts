import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { render, validate } from "../../scripts/tech-radar/ledger.mjs";

const root = new URL("../../", import.meta.url);
const cli = new URL("scripts/tech-radar/ledger.mjs", root);
const pr = "https://github.com/example/repo/pull/1";
const revertPr = "https://github.com/example/repo/pull/2";

function idea() {
  return {
    id: "TR-001",
    title: "Reduce initial JavaScript",
    tech: "next",
    category: "size",
    source: "https://example.com/guide",
    sourceVersion: "16.4.5",
    foundBy: ["opus", "sol"],
    foundOn: "2026-11-27",
    hypothesis: "Lazy loading reduces the initial bundle",
    metric: "First-load JavaScript in KB",
    effort: "S",
    risk: "The lazy component could load too late",
    appliesBecause: "The report screen loads a chart on first render",
    status: "idea",
    tests: [],
    pr: null,
    revertPr: null,
    notes: "",
  };
}

function measurement() {
  return {
    date: "2026-11-28",
    commit: "abcdef1",
    version: "next@16.4.5",
    baseline: "100 KB",
    result: "83 KB",
    change: "-17%",
    verdict: "improved",
    evidence: "docs/reviews/bundle.md",
  };
}

function ledger(...entries: unknown[]) {
  return {
    $comment: "Source of truth",
    version: 1,
    stackAsOf: "2026-11-29",
    stack: [
      { name: "next", version: "16.4.5" },
      { name: "@clerk/nextjs", version: "7.7.4" },
    ],
    entries,
  };
}

describe("tech radar ledger", () => {
  it("validates the real ledger and verifies that LEDGER.md is fresh", () => {
    const data = JSON.parse(
      readFileSync(new URL("docs/tech-radar/ledger.json", root), "utf8"),
    );
    expect(validate(data)).toEqual([]);
    expect(
      execFileSync(
        process.execPath,
        ["scripts/tech-radar/ledger.mjs", "check"],
        {
          cwd: root,
          encoding: "utf8",
        },
      ),
    ).toContain("LEDGER.md is up to date.");
  });

  it("exits with usage for an unknown CLI command", () => {
    const result = spawnSync(process.execPath, [fileURLToPath(cli), "bogus"], {
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "Usage: node scripts/tech-radar/ledger.mjs",
    );
  });

  it("runs the CLI when launched through a symlink", () => {
    const dir = mkdtempSync(join(tmpdir(), "tech-radar-ledger-"));
    try {
      const symlink = join(dir, "ledger.mjs");
      symlinkSync(fileURLToPath(cli), symlink);
      const result = spawnSync(process.execPath, [symlink, "bogus"], {
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        "Usage: node scripts/tech-radar/ledger.mjs",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names the missing stack package and both lists to update", () => {
    const dir = mkdtempSync(join(tmpdir(), "tech-radar-ledger-"));
    try {
      const scripts = join(dir, "scripts", "tech-radar");
      const docs = join(dir, "docs", "tech-radar");
      mkdirSync(scripts, { recursive: true });
      mkdirSync(docs, { recursive: true });
      const localCli = join(scripts, "ledger.mjs");
      copyFileSync(cli, localCli);
      const ledgerFile = join(docs, "ledger.json");
      const original = JSON.stringify(ledger());
      writeFileSync(ledgerFile, original);
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ dependencies: {} }),
      );

      const result = spawnSync(process.execPath, [localCli, "sync-stack"], {
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Missing stack version for "next"');
      expect(result.stderr).toContain("both ledger.mjs and ledger.json");
      expect(readFileSync(ledgerFile, "utf8")).toBe(original);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("formats a non-empty ledger during sync and rejects unformatted JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "tech-radar-ledger-"));
    try {
      const scripts = join(dir, "scripts", "tech-radar");
      const docs = join(dir, "docs", "tech-radar");
      mkdirSync(scripts, { recursive: true });
      mkdirSync(docs, { recursive: true });
      copyFileSync(cli, join(scripts, "ledger.mjs"));
      for (const file of ["package.json", ".nvmrc", ".prettierrc.json"]) {
        copyFileSync(new URL(file, root), join(dir, file));
      }
      symlinkSync(
        fileURLToPath(new URL("node_modules", root)),
        join(dir, "node_modules"),
      );

      const jsonFile = join(docs, "ledger.json");
      const markdownFile = join(docs, "LEDGER.md");
      const original = ledger(idea());
      writeFileSync(jsonFile, JSON.stringify(original, null, 2));
      const run = (args: string[]) =>
        execFileSync(process.execPath, args, { cwd: dir, encoding: "utf8" });
      const command = "scripts/tech-radar/ledger.mjs";

      expect(run([command, "sync-stack"])).toContain("Synced");
      expect(run([command, "check"])).toContain("LEDGER.md is up to date.");
      const synced = JSON.parse(readFileSync(jsonFile, "utf8"));
      expect(synced.entries).toEqual(original.entries);

      rmSync(markdownFile);
      expect(run([command, "render"])).toContain("Rendered");
      expect(readFileSync(markdownFile, "utf8")).toContain(idea().title);
      expect(
        run([
          "node_modules/prettier/bin/prettier.cjs",
          "--check",
          "docs/tech-radar",
        ]),
      ).toContain("All matched files use Prettier code style!");

      writeFileSync(jsonFile, JSON.stringify(synced, null, 2) + "\n");
      const result = spawnSync(process.execPath, [command, "check"], {
        cwd: dir,
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("ledger.json is not formatted.");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts a new idea and a shipped result", () => {
    expect(
      validate(
        ledger(idea(), {
          ...idea(),
          id: "TR-002",
          status: "shipped",
          tests: [measurement()],
          pr,
        }),
      ),
    ).toEqual([]);
  });

  it("accepts a scoped tech and a leap-day test", () => {
    expect(
      validate(
        ledger({
          ...idea(),
          tech: "@clerk/nextjs",
          foundOn: "2028-02-28",
          status: "improved",
          tests: [
            {
              ...measurement(),
              date: "2028-02-29",
              version: "@clerk/nextjs@7.7.4",
            },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it.each(["TR-001", "TR-0001"])(
    "rejects numerically duplicate ID %s",
    (id) => {
      expect(validate(ledger(idea(), { ...idea(), id }))).toContain(
        `${id}.id: duplicate ID`,
      );
    },
  );

  it.each([
    ["id", "TR-01", "TR-01.id:"],
    ["tech", "express", "TR-001.tech:"],
    ["category", "performance", "TR-001.category:"],
    ["source", "http://example.com/guide", "TR-001.source:"],
    ["foundBy", [], "TR-001.foundBy:"],
    ["foundBy", ["opus", "opus"], "TR-001.foundBy:"],
    ["foundBy", ["unknown"], "TR-001.foundBy:"],
    ["foundOn", "2026-02-30", "TR-001.foundOn:"],
    ["metric", " ", "TR-001.metric:"],
    ["effort", "XL", "TR-001.effort:"],
    ["status", "queued", "TR-001.status:"],
    ["pr", "http://example.com/pr/1", "TR-001.pr:"],
    ["revertPr", "http://example.com/pr/2", "TR-001.revertPr:"],
  ])("rejects invalid %s (%j)", (field, value, label) => {
    expect(
      validate(ledger({ ...idea(), [field]: value })).join("\n"),
    ).toContain(label);
  });

  it.each([
    ["title", "x".repeat(121), "at most 120 characters"],
    ["hypothesis", "x".repeat(501), "at most 500 characters"],
    ["notes", "x".repeat(501), "at most 500 characters"],
    ["notes", "one\ntwo", "control characters"],
    ["sourceVersion", "16.4.5\u0000", "control characters"],
    ["source", "https://example.com/\u0085", "control characters"],
    ["source", "https://official.example@other.example/", "HTTPS URL"],
  ])("rejects unsafe or oversized %s (%j)", (field, value, error) => {
    expect(validate(ledger({ ...idea(), [field]: value })).join("\n")).toMatch(
      new RegExp(`TR-001\\.${field}: .*${error}`),
    );
  });

  it.each(["\u200B", "\u{E0061}", "\uE000", "\u0378"])(
    "rejects forbidden Unicode in free text (%j)",
    (character) => {
      expect(
        validate(ledger({ ...idea(), notes: "Draft" + character })),
      ).toContain(
        "TR-001.notes: control characters and Unicode format, private-use or unassigned characters are not allowed",
      );
    },
  );

  it.each([
    "https://ex\u0430mple.com/guide",
    "https://ex%D0%B0mple.com/guide",
    "https://localhost:8443/guide",
    "https://sub.localhost./guide",
    "https://127.0.0.1/guide",
    "https://0x7f000001/guide",
    "https://[::1]/guide",
  ])("rejects an unsafe hostname in links and test evidence (%s)", (url) => {
    expect(
      validate(
        ledger({
          ...idea(),
          source: url,
          pr: url,
          revertPr: url,
          status: "reverted",
          tests: [{ ...measurement(), evidence: url }],
        }),
      ),
    ).toEqual([
      "TR-001.source: expected an HTTPS URL",
      "TR-001.pr: expected an HTTPS URL or null",
      "TR-001.revertPr: expected an HTTPS URL or null",
      "TR-001.tests[0].evidence: expected a repository-relative path or HTTPS URL",
    ]);
    expect(() => render(ledger({ ...idea(), source: url }))).toThrow(
      "Ledger links must be HTTPS URLs.",
    );
  });

  it("reports missing fields and unknown keys together", () => {
    const entry = { ...idea(), scratch: true };
    Reflect.deleteProperty(entry, "source");
    const badTest = {
      ...measurement(),
      scratch: true,
      verdict: { toString: null },
    };
    expect(
      validate({
        ...ledger({ ...entry, status: "improved", tests: [badTest] }),
        scratch: true,
      }),
    ).toEqual(
      expect.arrayContaining([
        "ledger.scratch: unknown field",
        "TR-001.scratch: unknown field",
        "TR-001.source: required",
        "TR-001.tests[0].scratch: unknown field",
        "TR-001.tests[0].verdict: expected improved | no-gain | worse | inconclusive",
      ]),
    );
  });

  it.each([
    ["version", "react@19.2.8"],
    ["version", "next@"],
    ["date", "2026-02-30"],
    ["commit", "ABCDEF1"],
    ["verdict", "passed"],
    ["evidence", "http://example.com/outcome"],
    ["evidence", "../outcome.md"],
  ])("rejects a test with invalid %s (%j)", (field, value) => {
    const entry = {
      ...idea(),
      status: "testing",
      tests: [{ ...measurement(), [field]: value }],
    };
    expect(validate(ledger(entry)).join("\n")).toContain(
      `TR-001.tests[0].${field}:`,
    );
  });

  it("rejects an idea with a test", () => {
    expect(validate(ledger({ ...idea(), tests: [measurement()] }))).toContain(
      "TR-001.tests: idea requires zero tests",
    );
  });

  it.each(["testing", "improved", "no-gain", "worse", "shipped", "reverted"])(
    "requires a test for %s",
    (status) => {
      expect(validate(ledger({ ...idea(), status })).join("\n")).toContain(
        `TR-001.tests: ${status} requires at least one test`,
      );
    },
  );

  it("compares the status with the latest verdict by date", () => {
    const entry = {
      ...idea(),
      status: "improved",
      tests: [
        { ...measurement(), date: "2026-11-29", verdict: "no-gain" },
        measurement(),
      ],
    };
    expect(validate(ledger(entry))).toContain(
      "TR-001.status: improved must match the latest test verdict (no-gain)",
    );
    expect(validate(ledger({ ...entry, status: "no-gain" }))).toEqual([]);
  });

  it.each([
    ["shipped", "pr"],
    ["reverted", "pr"],
    ["reverted", "revertPr"],
  ])("requires a linked PR for %s in %s", (status, field) => {
    const entry = {
      ...idea(),
      status,
      tests: [measurement()],
      pr,
      revertPr: status === "reverted" ? revertPr : null,
      [field]: null,
    };
    expect(validate(ledger(entry))).toEqual([
      `TR-001.${field}: required for ${status}`,
    ]);
  });

  it.each(["improved", "shipped", "reverted"])(
    "allows a linked PR for %s",
    (status) => {
      expect(
        validate(
          ledger({
            ...idea(),
            status,
            tests: [measurement()],
            pr,
            revertPr: status === "reverted" ? revertPr : null,
          }),
        ),
      ).toEqual([]);
    },
  );

  it.each(["idea", "testing", "no-gain", "worse", "needs-you", "rejected"])(
    "rejects a linked PR for %s",
    (status) => {
      expect(validate(ledger({ ...idea(), status, pr }))).toContain(
        "TR-001.pr: only allowed for improved, shipped or reverted",
      );
    },
  );

  it.each(["idea", "improved", "shipped"])(
    "rejects a revert PR for %s",
    (status) => {
      expect(validate(ledger({ ...idea(), status, revertPr }))).toContain(
        "TR-001.revertPr: only allowed for reverted",
      );
    },
  );

  it.each(["rejected", "needs-you"])("requires notes for %s", (status) => {
    expect(validate(ledger({ ...idea(), status, notes: " " }))).toEqual([
      `TR-001.notes: non-empty notes required for ${status}`,
    ]);
  });

  it("escapes free text and shows the latest result", () => {
    const title = "[x](https://evil.example) <img src=x onerror=alert(1)>";
    const result = "`code` **bold** ![x](https://evil.example) | &lt;img&gt;";
    const data = ledger(
      { ...idea(), title },
      {
        ...idea(),
        id: "TR-002",
        status: "improved",
        tests: [
          { ...measurement(), result },
          { ...measurement(), date: "2026-11-27", result: "90 KB" },
        ],
      },
    );
    expect(validate(data)).toEqual([]);
    const markdown = render(data);
    expect(markdown).toContain(
      "&#91;x&#93;(https&#58;//evil.example) &lt;img src=x onerror=alert(1)&gt;",
    );
    expect(markdown).toContain(
      "&#96;code&#96; &#42;&#42;bold&#42;&#42; &#33;&#91;x&#93;(https&#58;//evil.example) &#124; &amp;lt;img&amp;gt;",
    );
    expect(markdown).not.toMatch(
      /https:\/\/evil\.example|<img|`code`|\*\*bold\*\*/,
    );
    expect(markdown).toContain("| reverted | 0 |");
    expect(markdown).not.toContain("90 KB");
  });

  it("escapes GitHub math delimiters in free text", () => {
    const markdown = render(ledger({ ...idea(), title: "Save $5 with $x$" }));
    expect(markdown).toContain("Save &#36;5 with &#36;x&#36;");
    expect(markdown).not.toContain("$");
  });

  it("links escaped URLs only in the source and PR columns", () => {
    const source = "HTTPS://EXAMPLE.COM:443/(a)|b?x=1&y=2";
    const markdown = render(
      ledger({
        ...idea(),
        title: "www.example.com and a@example.com",
        status: "reverted",
        source,
        pr,
        revertPr,
        tests: [{ ...measurement(), result: "https://example.com/result" }],
      }),
    );
    expect(markdown).toContain("www&#46;example.com and a&#64;example.com");
    expect(markdown).toContain("https&#58;//example.com/result");
    expect(markdown).toContain(
      "[https&#58;//example.com/(a)&#124;b?x=1&amp;y=2](https://example.com/%28a%29%7Cb?x=1&amp;y=2)",
    );
    expect(markdown).toContain(`](${pr})`);
    expect(markdown).toContain(`](${revertPr})`);
    expect(() =>
      render(ledger({ ...idea(), source: "javascript:alert(1)" })),
    ).toThrow("Ledger links must be HTTPS URLs.");
  });
});
