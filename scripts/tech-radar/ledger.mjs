import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { fileURLToPath } from "node:url";

const stackNames = [
  "next",
  "react",
  "convex",
  "@clerk/nextjs",
  "tailwindcss",
  "typescript",
  "vitest",
  "@playwright/test",
  "@sentry/nextjs",
  "@vercel/speed-insights",
  "uploadthing",
  "pnpm",
  "node",
  "bun",
];
const outcomes = ["improved", "no-gain", "worse"];
const verdicts = [...outcomes, "inconclusive"];
const testedStatuses = ["testing", ...outcomes, "shipped", "reverted"];
const statuses = ["idea", ...testedStatuses, "needs-you", "rejected"];
const prStatuses = ["improved", "shipped", "reverted"];
const forbiddenCharacters = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) =>
  typeof value === "string" &&
  !forbiddenCharacters.test(value) &&
  value.trim() !== "";
const isId = (value) => isText(value) && /^TR-\d{3,}$/.test(value);
const isDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(value);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
};
const parseHttps = (value) => {
  if (!isText(value) || /[\s\\]/.test(value)) return null;
  // URL parsing can hide Unicode in the original hostname through IDNA normalization.
  const authority = /^https:\/\/([^/?#]+)/i.exec(value)?.[1];
  if (!authority || /[^\x21-\x7E]|%/.test(authority)) return null;

  const url = URL.parse(value);
  if (!url || url.username || url.password) return null;

  const hostname = url.hostname.replace(/\.$/, "");
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.startsWith("[") ||
    isIP(hostname)
  ) {
    return null;
  }
  return url;
};
const isHttps = (value) => parseHttps(value) !== null;
const isEvidence = (value) =>
  isHttps(value) ||
  (isText(value) &&
    value.length <= 500 &&
    !/^(?:\/|[\w+.-]+:)/.test(value) &&
    !value.includes("\\") &&
    !value.split("/").includes(".."));
const isFoundBy = (value) =>
  Array.isArray(value) &&
  value.length > 0 &&
  new Set(value).size === value.length &&
  value.every((model) => model === "opus" || model === "sol");
const testedVersion = (value) =>
  isText(value) && value.length <= 500 ? /^(.+)@([^@\s]+)$/.exec(value) : null;

const text = (limit = 500) => [
  (value) => isText(value) && value.length <= limit,
  `a non-empty string of at most ${limit} characters`,
];
const date = [isDate, "a real date in YYYY-MM-DD format"];
const array = [Array.isArray, "an array"];
const nullableLink = [
  (value) => value === null || isHttps(value),
  "an HTTPS URL or null",
];
const oneOf = (options) => [
  (value) => options.includes(value),
  options.join(" | "),
];

const ledgerFields = {
  $comment: text(),
  version: [(value) => value === 1, "1"],
  stackAsOf: date,
  stack: array,
  entries: array,
};
const stackFields = { name: text(), version: text() };
const entryFields = {
  id: [isId, "a TR- id with at least 3 digits"],
  title: text(120),
  tech: text(),
  category: oneOf([
    "speed",
    "size",
    "database",
    "ci",
    "reliability",
    "security",
    "dx",
  ]),
  source: [isHttps, "an HTTPS URL"],
  sourceVersion: text(),
  foundBy: [isFoundBy, "a non-empty list of unique values from opus and sol"],
  foundOn: date,
  hypothesis: text(),
  metric: text(),
  effort: oneOf(["S", "M", "L"]),
  risk: text(),
  appliesBecause: text(),
  status: oneOf(statuses),
  tests: array,
  pr: nullableLink,
  revertPr: nullableLink,
  notes: [
    (value) => typeof value === "string" && value.length <= 500,
    "a string of at most 500 characters",
  ],
};
const testFields = {
  date,
  commit: [
    (value) => typeof value === "string" && /^[0-9a-f]{7,40}$/.test(value),
    "7–40 lowercase hexadecimal characters",
  ],
  version: [testedVersion, "a version in <tech>@<version> format"],
  baseline: text(),
  result: text(),
  change: text(),
  verdict: oneOf(verdicts),
  evidence: [isEvidence, "a repository-relative path or HTTPS URL"],
};

function validateObject(value, label, fields, errors) {
  if (!isObject(value)) {
    errors.push(`${label}: expected an object`);
    return false;
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(fields, key))
      errors.push(`${label}.${key}: unknown field`);
  }
  for (const [key, [isValid, expected]] of Object.entries(fields)) {
    const field = value[key];
    if (!Object.hasOwn(value, key)) errors.push(`${label}.${key}: required`);
    else if (typeof field === "string" && forbiddenCharacters.test(field))
      errors.push(
        `${label}.${key}: control characters and Unicode format, private-use or unassigned characters are not allowed`,
      );
    else if (!isValid(field))
      errors.push(`${label}.${key}: expected ${expected}`);
  }
  return true;
}

function latestTest(tests) {
  // For equal dates, use the test recorded last.
  return tests.reduce((latest, test) => {
    if (!isObject(test) || !isDate(test.date)) return latest;
    return latest === undefined || test.date >= latest.date ? test : latest;
  }, undefined);
}

export function validate(ledger) {
  const errors = [];
  if (!validateObject(ledger, "ledger", ledgerFields, errors)) return errors;

  const names = new Set();
  if (Array.isArray(ledger.stack)) {
    for (const [index, item] of ledger.stack.entries()) {
      const label = `ledger.stack[${index}]`;
      if (
        !validateObject(item, label, stackFields, errors) ||
        !isText(item.name)
      )
        continue;
      if (names.has(item.name))
        errors.push(`${label}.name: duplicate stack name ${item.name}`);
      names.add(item.name);
    }
  }

  const ids = new Set();
  if (!Array.isArray(ledger.entries)) return errors;
  for (const [index, entry] of ledger.entries.entries()) {
    const label = isText(entry?.id) ? entry.id : `ledger.entries[${index}]`;
    if (!validateObject(entry, label, entryFields, errors)) continue;

    if (isId(entry.id)) {
      const number = entry.id.slice(3).replace(/^0+/, "");
      if (ids.has(number)) errors.push(`${label}.id: duplicate ID`);
      ids.add(number);
    }
    if (isText(entry.tech) && !names.has(entry.tech)) {
      errors.push(`${label}.tech: expected a name from the stack`);
    }
    if (Array.isArray(entry.tests)) {
      for (const [testIndex, test] of entry.tests.entries()) {
        const testLabel = `${label}.tests[${testIndex}]`;
        if (!validateObject(test, testLabel, testFields, errors)) continue;
        const version = testedVersion(test.version);
        if (version && isText(entry.tech) && version[1] !== entry.tech) {
          errors.push(
            `${testLabel}.version: expected the tech to be ${entry.tech}`,
          );
        }
      }
      if (entry.status === "idea" && entry.tests.length !== 0) {
        errors.push(`${label}.tests: idea requires zero tests`);
      }
      if (testedStatuses.includes(entry.status) && entry.tests.length === 0) {
        errors.push(
          `${label}.tests: ${entry.status} requires at least one test`,
        );
      }
      const latest = latestTest(entry.tests);
      if (
        latest &&
        outcomes.includes(entry.status) &&
        verdicts.includes(latest.verdict) &&
        latest.verdict !== entry.status
      ) {
        errors.push(
          `${label}.status: ${entry.status} must match the latest test verdict (${latest.verdict})`,
        );
      }
    }
    if (["shipped", "reverted"].includes(entry.status) && entry.pr === null) {
      errors.push(`${label}.pr: required for ${entry.status}`);
    }
    if (isHttps(entry.pr) && !prStatuses.includes(entry.status)) {
      errors.push(
        `${label}.pr: only allowed for improved, shipped or reverted`,
      );
    }
    if (entry.status === "reverted" && entry.revertPr === null) {
      errors.push(`${label}.revertPr: required for reverted`);
    }
    if (isHttps(entry.revertPr) && entry.status !== "reverted") {
      errors.push(`${label}.revertPr: only allowed for reverted`);
    }
    if (
      ["needs-you", "rejected"].includes(entry.status) &&
      !isText(entry.notes)
    ) {
      errors.push(
        `${label}.notes: non-empty notes required for ${entry.status}`,
      );
    }
  }
  return errors;
}

function escapeCell(value) {
  // Entities preserve the visible text without starting Markdown or autolinks.
  return String(value)
    .replace(new RegExp(forbiddenCharacters, "gu"), " ")
    .replace(
      /[&<>]/g,
      (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char],
    )
    .replace(/[\\|[\]`*_~!:@#$]/g, (char) => `&#${char.charCodeAt(0)};`)
    .replace(/www\./gi, (prefix) => `${prefix.slice(0, -1)}&#46;`);
}

function link(value) {
  if (value === null) return "—";
  const url = parseHttps(value);
  if (!url) throw new Error("Ledger links must be HTTPS URLs.");

  // Encode characters that can end a Markdown link or table cell.
  const destination = url.href.replace(
    /[()|<>`]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `[${escapeCell(url.href)}](${destination.replaceAll("&", "&amp;")})`;
}

function table(headers, rows) {
  const linkColumns = new Set(["Source", "PR", "Revert PR"]);
  const row = (cells) => `| ${cells.join(" | ")} |`;
  return [
    row(headers),
    row(headers.map(() => "---")),
    ...rows.map((cells) =>
      row(
        cells.map((cell, index) =>
          linkColumns.has(headers[index]) ? link(cell) : escapeCell(cell),
        ),
      ),
    ),
  ].join("\n");
}

export function render(ledger) {
  const counts = Object.fromEntries(statuses.map((status) => [status, 0]));
  const notTested = [];
  const tested = [];
  for (const entry of ledger.entries) {
    counts[entry.status] += 1;
    const latest = latestTest(entry.tests);
    const columns = [entry.id, entry.title, entry.tech];
    if (!latest) {
      notTested.push([
        ...columns,
        entry.category,
        entry.foundBy.join(", "),
        entry.foundOn,
        entry.source,
      ]);
      continue;
    }
    tested.push([
      ...columns,
      entry.status,
      latest.version,
      `${latest.result} (${latest.change})`,
      latest.date,
      entry.source,
      entry.pr,
      entry.revertPr,
    ]);
  }

  return (
    [
      "# Tech radar ledger",
      "Generated — edit [ledger.json](./ledger.json) and run the ledger render command.",
      `## Stack as of ${ledger.stackAsOf}`,
      table(
        ["Tech", "Version"],
        ledger.stack.map(({ name, version }) => [name, version]),
      ),
      "## Status summary",
      table(["Status", "Count"], Object.entries(counts)),
      "## Not tested yet",
      table(
        ["ID", "Title", "Tech", "Category", "Found by", "Found on", "Source"],
        notTested,
      ),
      "## Tested",
      table(
        [
          "ID",
          "Title",
          "Tech",
          "Status",
          "Latest tested version",
          "Latest result + change",
          "Latest date",
          "Source",
          "PR",
          "Revert PR",
        ],
        tested,
      ),
    ].join("\n\n") + "\n"
  );
}

const root = new URL("../../", import.meta.url);
const jsonFile = new URL("docs/tech-radar/ledger.json", root);
const markdownFile = new URL("docs/tech-radar/LEDGER.md", root);
const prettier = new URL("node_modules/prettier/bin/prettier.cjs", root);

function format(content, file) {
  if (!existsSync(prettier)) {
    throw new Error(
      "Run pnpm install --frozen-lockfile to install the local Prettier.",
    );
  }
  return execFileSync(
    process.execPath,
    [fileURLToPath(prettier), "--stdin-filepath", fileURLToPath(file)],
    { cwd: root, encoding: "utf8", input: content },
  );
}

function syncStack(ledger) {
  const manifest = JSON.parse(
    readFileSync(new URL("package.json", root), "utf8"),
  );
  const nvmrc = new URL(".nvmrc", root);
  const versions = new Map(
    Object.entries({
      ...manifest.devDependencies,
      ...manifest.dependencies,
      pnpm: /^pnpm@([^+]+)/.exec(manifest.packageManager)?.[1],
      node:
        (existsSync(nvmrc) && readFileSync(nvmrc, "utf8").trim()) ||
        manifest.engines?.node,
      bun: isText(manifest.bun) ? manifest.bun : manifest.engines?.bun,
    }),
  );
  const names = new Set([
    ...ledger.stack.map(({ name }) => name),
    ...stackNames,
  ]);
  const stack = [...names].map((name) => {
    const version = versions.get(name);
    if (!isText(version)) {
      throw new Error(
        `Missing stack version for "${name}" in package.json or its runtime version source. Restore it or remove "${name}" from the stack list in both ledger.mjs and ledger.json.`,
      );
    }
    return { name, version };
  });

  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return { ...ledger, stackAsOf: `${year}-${month}-${day}`, stack };
}

function assertValid(ledger) {
  const errors = validate(ledger);
  if (errors.length)
    throw new Error(`Invalid ledger.json:\n${errors.join("\n")}`);
}

function main(command) {
  if (!["check", "render", "sync-stack"].includes(command)) {
    throw new Error(
      "Usage: node scripts/tech-radar/ledger.mjs <check|render|sync-stack>",
    );
  }
  const json = readFileSync(jsonFile, "utf8");
  const original = JSON.parse(json);
  assertValid(original);
  const ledger = command === "sync-stack" ? syncStack(original) : original;
  if (command === "sync-stack") assertValid(ledger);
  if (command === "check" && json !== format(json, jsonFile)) {
    throw new Error(
      "ledger.json is not formatted. Run pnpm exec prettier --write docs/tech-radar/ledger.json.",
    );
  }
  const markdown = format(render(ledger), markdownFile);

  if (command === "check") {
    if (
      !existsSync(markdownFile) ||
      readFileSync(markdownFile, "utf8") !== markdown
    ) {
      throw new Error(
        "LEDGER.md is missing or stale. Run node scripts/tech-radar/ledger.mjs render.",
      );
    }
    console.log("ledger.json is valid and formatted. LEDGER.md is up to date.");
    return;
  }
  if (command === "sync-stack") {
    writeFileSync(jsonFile, format(JSON.stringify(ledger), jsonFile));
    console.log(
      `Synced ${ledger.stack.length} stack versions as of ${ledger.stackAsOf}.`,
    );
  }
  writeFileSync(markdownFile, markdown);
  console.log("Rendered docs/tech-radar/LEDGER.md.");
}

if (import.meta.main) {
  try {
    main(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
