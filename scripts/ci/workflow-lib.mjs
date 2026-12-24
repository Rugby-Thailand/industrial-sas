// Pure helpers for scripts/ci/validate-workflows.mjs (CI-01/CI-02/CI-11/S1/
// S2/S6/S10/S14/R1/R6/R10). Dependency-free: a deliberately small YAML subset
// reader (fails closed on anything it does not understand; actionlint parses
// real YAML) plus repository-specific workflow policy.

// ---------------------------------------------------------------------------
// YAML subset: block maps/sequences, plain/quoted scalars, one-line flow
// sequences, `|`/`>` block scalars and comments. Anchors, aliases, tags,
// flow maps and multi-document streams are rejected.
// ---------------------------------------------------------------------------

const KEY =
  /^("(?:[^"\\]|\\.)+"|'(?:[^']|'')+'|[A-Za-z0-9_$][A-Za-z0-9_.\-/ ]*?)\s*:(?:\s+(.*))?$/;

function stripComment(text) {
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === "\\" && quote === '"') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === "#" && (index === 0 || /\s/.test(text[index - 1])))
      return text.slice(0, index).trimEnd();
  }
  return text.trimEnd();
}

function unquote(key) {
  if (key.startsWith('"')) return JSON.parse(key);
  if (key.startsWith("'")) return key.slice(1, -1).replaceAll("''", "'");
  return key;
}

function parseScalar(text, fail) {
  if (text.startsWith('"')) {
    if (!/^"(?:[^"\\]|\\.)*"$/.test(text)) fail("unterminated string");
    return JSON.parse(text);
  }
  if (text.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(text)) fail("unterminated string");
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (text.startsWith("[")) {
    if (!text.endsWith("]") || /[[\]{}]/.test(text.slice(1, -1)))
      fail("unsupported flow sequence");
    const inner = text.slice(1, -1).trim();
    return inner === ""
      ? []
      : inner.split(",").map((item) => parseScalar(item.trim(), fail));
  }
  if (text === "{}") return {};
  if (/^[{&*!%@`]/.test(text) || text === "---")
    fail(`unsupported YAML construct: ${text.slice(0, 20)}`);
  return text;
}

export function parseYamlSubset(source) {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  let at = 0;
  const fail = (message) => {
    throw new Error(`YAML line ${at + 1}: ${message}`);
  };
  if (lines.some((line) => /^\s*\t/.test(line))) fail("tab indentation");
  const indentOf = (line) => /^ */.exec(line)[0].length;
  const skippable = (line) => {
    const trimmed = line.trim();
    return trimmed === "" || trimmed.startsWith("#");
  };
  const peek = () => {
    while (at < lines.length && skippable(lines[at])) at += 1;
    return at < lines.length ? lines[at] : null;
  };
  const contentOf = (line) => stripComment(line.slice(indentOf(line)));
  const isItem = (content) => content === "-" || content.startsWith("- ");

  function blockScalar(indicator, parentIndent) {
    const body = [];
    while (
      at < lines.length &&
      (lines[at].trim() === "" || indentOf(lines[at]) > parentIndent)
    ) {
      body.push(lines[at]);
      at += 1;
    }
    while (body.length > 0 && body.at(-1).trim() === "") body.pop();
    const margin = Math.min(
      ...body.filter((line) => line.trim()).map(indentOf),
    );
    const text = body.map((line) => line.slice(margin));
    const joined = indicator.startsWith(">")
      ? text.join(" ").replace(/ {2,}/g, " ")
      : text.join("\n");
    return indicator.endsWith("-") ? joined : `${joined}\n`;
  }

  function value(rest, keyIndent) {
    if (/^[|>][-+]?$/.test(rest)) return blockScalar(rest, keyIndent);
    if (rest !== "") return parseScalar(rest, fail);
    const line = peek();
    if (line === null) return null;
    const indent = indentOf(line);
    if (indent === keyIndent && isItem(contentOf(line)))
      return sequence(indent);
    if (indent <= keyIndent) return null;
    return node(indent);
  }

  function mapping(indent) {
    const result = {};
    for (;;) {
      const line = peek();
      if (line === null || indentOf(line) < indent) break;
      if (indentOf(line) > indent) fail("unexpected indentation");
      const content = contentOf(line);
      if (isItem(content)) break;
      const match = KEY.exec(content);
      if (!match) fail(`expected a key: ${content.slice(0, 40)}`);
      const key = unquote(match[1]);
      if (Object.hasOwn(result, key)) fail(`duplicate key ${key}`);
      at += 1;
      result[key] = value(match[2] ?? "", indent);
    }
    return result;
  }

  function sequence(indent) {
    const result = [];
    for (;;) {
      const line = peek();
      if (line === null || indentOf(line) < indent) break;
      if (indentOf(line) > indent) fail("unexpected indentation");
      const content = contentOf(line);
      if (!isItem(content)) break;
      const after = content.slice(1);
      const pad = /^ */.exec(after)[0].length;
      const item = after.slice(pad);
      if (item === "") {
        at += 1;
        result.push(node(indent + 1));
      } else if (KEY.test(item)) {
        const column = indent + 1 + pad;
        lines[at] = " ".repeat(column) + line.slice(column);
        result.push(mapping(column));
      } else {
        at += 1;
        result.push(parseScalar(item, fail));
      }
    }
    return result;
  }

  function node(minIndent) {
    const line = peek();
    if (line === null || indentOf(line) < minIndent) return null;
    const indent = indentOf(line);
    const content = contentOf(line);
    if (isItem(content)) return sequence(indent);
    if (KEY.test(content)) return mapping(indent);
    at += 1;
    return parseScalar(content, fail);
  }

  const first = peek();
  if (first === null) fail("empty document");
  if (indentOf(first) !== 0) fail("document must start at column 0");
  const document = node(0);
  if (peek() !== null) fail("unexpected content");
  return document;
}

// ---------------------------------------------------------------------------
// Action references and pins (S2). Selected-actions allowlist on the
// repository: GitHub-owned actions, pnpm/action-setup, github/codeql-action.
// ---------------------------------------------------------------------------

const USES = /^\s*(?:-\s+)?uses:\s*(["']?)([^\s"'#]+)\1\s*(?:#\s*(.*))?$/;
const SHA = /^[0-9a-f]{40}$/;
const VERSION = /^v\d+\.\d+\.\d+$/;

export function actionReferences(text) {
  const references = [];
  text.split("\n").forEach((line, index) => {
    const match = USES.exec(line);
    if (!match) return;
    const [, , ref, comment = ""] = match;
    const base = { line: index + 1, ref, comment: comment.trim() };
    if (ref.startsWith("./")) return references.push({ ...base, local: true });
    const parsed = /^([\w.-]+)\/([\w.-]+)((?:\/[\w.-]+)*)@(.+)$/.exec(ref);
    references.push({
      ...base,
      local: false,
      owner: parsed?.[1],
      repository: parsed ? `${parsed[1]}/${parsed[2]}` : undefined,
      sha: parsed?.[4],
      version: comment.trim().split(/\s+/)[0],
    });
  });
  return references;
}

export function isAllowedAction(repository) {
  const [owner] = repository.split("/");
  return (
    owner === "actions" ||
    repository === "github/codeql-action" ||
    repository === "pnpm/action-setup"
  );
}

export function pinProblems(file, text) {
  const problems = [];
  for (const reference of actionReferences(text)) {
    const at = `${file}:${reference.line}`;
    if (reference.local) {
      if (!reference.ref.startsWith("./.github/actions/"))
        problems.push(`${at}: local actions must live in .github/actions/`);
      continue;
    }
    if (!reference.repository) {
      problems.push(`${at}: unsupported action reference ${reference.ref}`);
      continue;
    }
    if (!isAllowedAction(reference.repository))
      problems.push(
        `${at}: ${reference.repository} is outside the selected-actions allowlist`,
      );
    if (!SHA.test(reference.sha ?? ""))
      problems.push(
        `${at}: ${reference.ref} is not pinned to a full commit SHA`,
      );
    if (!VERSION.test(reference.version ?? ""))
      problems.push(
        `${at}: ${reference.ref} needs an exact "# vX.Y.Z" comment`,
      );
  }
  return problems;
}

/** Commit for `refs/tags/<version>` in `git ls-remote` output (peeled first). */
export function tagCommit(lsRemoteOutput, version) {
  const refs = new Map();
  for (const line of lsRemoteOutput.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (sha && ref) refs.set(ref, sha);
  }
  return (
    refs.get(`refs/tags/${version}^{}`) ??
    refs.get(`refs/tags/${version}`) ??
    null
  );
}

// ---------------------------------------------------------------------------
// actionlint: exact release, checksum-verified per platform. Its 1.7.12 schema
// predates the documented `concurrency.queue` key, so actionlint runs on a
// normalized copy where only valid `queue:` lines inside a `concurrency:`
// mapping are blanked (line numbers preserved). Every other message counts.
// ---------------------------------------------------------------------------

export const ACTIONLINT = Object.freeze({
  version: "1.7.12",
  sha256: Object.freeze({
    "linux-x64":
      "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8",
    "linux-arm64":
      "325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6",
    "darwin-x64":
      "5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644",
    "darwin-arm64":
      "aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f",
  }),
});

/**
 * Strictly validates GitHub's `concurrency.queue` extension and returns text
 * with exactly those lines blanked for actionlint. `queue` must be `max` or
 * `single`, sit directly in a block `concurrency:` mapping, and `max` must not
 * be combined with `cancel-in-progress: true` (GitHub rejects that).
 */
export function normalizeConcurrencyQueue(file, text) {
  const source = text.split("\n");
  const output = [...source];
  const problems = [];
  const indentOf = (line) => /^ */.exec(line)[0].length;
  source.forEach((line, index) => {
    const match = /^( *)queue:\s*(.*?)\s*(?:#.*)?$/.exec(line);
    if (!match) return;
    const at = `${file}:${index + 1}`;
    const indent = match[1].length;
    let parent = index - 1;
    while (
      parent >= 0 &&
      (source[parent].trim() === "" ||
        source[parent].trim().startsWith("#") ||
        indentOf(source[parent]) >= indent)
    )
      parent -= 1;
    if (parent < 0 || !/^ *concurrency:\s*(?:#.*)?$/.test(source[parent])) {
      problems.push(`${at}: queue is only valid inside a concurrency mapping`);
      return;
    }
    if (!["max", "single"].includes(match[2])) {
      problems.push(`${at}: queue must be max or single`);
      return;
    }
    let end = index + 1;
    while (
      end < source.length &&
      (source[end].trim() === "" || indentOf(source[end]) >= indent)
    )
      end += 1;
    const siblings = source.slice(parent + 1, end);
    if (
      match[2] === "max" &&
      siblings.some((sibling) =>
        /^ *cancel-in-progress:\s*true\s*(?:#.*)?$/.test(sibling),
      )
    ) {
      problems.push(
        `${at}: queue max cannot be combined with cancel-in-progress true`,
      );
      return;
    }
    output[index] = "";
  });
  return { text: output.join("\n"), problems };
}

export function actionlintAsset(platform, arch) {
  const os = { linux: "linux", darwin: "darwin" }[platform];
  const cpu = { x64: "amd64", arm64: "arm64" }[arch];
  const sha256 = ACTIONLINT.sha256[`${platform}-${arch}`];
  if (!os || !cpu || !sha256)
    throw new Error(`No pinned actionlint build for ${platform}/${arch}`);
  const name = `actionlint_${ACTIONLINT.version}_${os}_${cpu}.tar.gz`;
  return {
    name,
    sha256,
    url: `https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT.version}/${name}`,
  };
}

// ---------------------------------------------------------------------------
// Repository workflow policy.
// ---------------------------------------------------------------------------

export const DEPLOY = Object.freeze({
  group: "industrial-sas-deploy",
  environment: "production-release",
  permissions: { contents: "read" },
  secrets: ["VERCEL_TOKEN"],
});

// Jobs allowed to hold write-scoped token permissions, and which ones.
const WRITE_PERMISSIONS = Object.freeze({
  "codeql.yml:analyze": ["security-events"],
});
// Jobs allowed to reference secrets, and only from a step-level `env`.
const SECRET_JOBS = Object.freeze({
  "quality.yml:deploy": DEPLOY.secrets,
});
const ENVIRONMENT_JOBS = Object.freeze({
  "quality.yml:deploy": DEPLOY.environment,
});
const FORBIDDEN_TRIGGERS = ["pull_request_target", "workflow_run"];
const MAX_RETENTION_DAYS = 30;

const asList = (value) =>
  Array.isArray(value) ? value : value == null ? [] : [value];
const stepsOf = (job) => (Array.isArray(job?.steps) ? job.steps : []);
const usesOf = (step) => String(step?.uses ?? "").split("@")[0];
const sameSet = (a, b) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();
const secretNames = (value) =>
  [...JSON.stringify(value ?? null).matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map(
    (match) => match[1],
  );
const lines = (value) =>
  String(value ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

const unusedCodeReportStep = {
  name: "Unused code report",
  if: "${{ !cancelled() && steps.setup.outcome == 'success' && matrix.lane == 'static' }}",
  "continue-on-error": "true",
  run: 'pnpm --silent report:unused --markdown >> "$GITHUB_STEP_SUMMARY"',
};

function generalProblems(name, workflow) {
  const problems = [];
  const at = (where) => `${name}${where ? `:${where}` : ""}`;
  const permissions = workflow.permissions;
  if (!permissions || typeof permissions !== "object")
    problems.push(`${at()}: workflow-level permissions are required`);
  else
    for (const [scope, level] of Object.entries(permissions))
      if (level !== "read" && level !== "none")
        problems.push(`${at()}: workflow permission ${scope}: ${level}`);
  const triggers =
    typeof workflow.on === "string"
      ? [workflow.on]
      : Array.isArray(workflow.on)
        ? workflow.on
        : Object.keys(workflow.on ?? {});
  for (const trigger of FORBIDDEN_TRIGGERS)
    if (triggers.includes(trigger))
      problems.push(`${at()}: trigger ${trigger} is not allowed`);

  if (JSON.stringify(workflow).includes("PLAYWRIGHT_DIAGNOSTIC_RETRIES"))
    problems.push(`${at()}: required browser runs keep zero retries`);
  for (const [id, job] of Object.entries(workflow.jobs ?? {})) {
    const key = `${name}:${id}`;
    if (!/^\d+$/.test(String(job?.["timeout-minutes"] ?? "")))
      problems.push(`${at(id)}: timeout-minutes is required`);
    if (job?.["continue-on-error"] !== undefined)
      problems.push(`${at(id)}: continue-on-error hides failures`);
    if (job?.permissions === "write-all" || job?.permissions === "read-all")
      problems.push(`${at(id)}: blanket permissions are not allowed`);
    for (const [scope, level] of Object.entries(
      typeof job?.permissions === "object" ? job.permissions : {},
    )) {
      if (level === "write" && !WRITE_PERMISSIONS[key]?.includes(scope))
        problems.push(`${at(id)}: ${scope}: write is not allowlisted`);
    }
    const environment =
      typeof job?.environment === "object"
        ? job.environment?.name
        : job?.environment;
    if (environment !== undefined && ENVIRONMENT_JOBS[key] !== environment)
      problems.push(`${at(id)}: environment ${environment} is not allowlisted`);

    // Secrets: never at job level or in `with:`; only allowlisted step env.
    const jobWithoutSteps = Object.fromEntries(
      Object.entries(job ?? {}).filter(([field]) => field !== "steps"),
    );
    if (secretNames(jobWithoutSteps).length > 0)
      problems.push(`${at(id)}: secrets outside a step env`);
    stepsOf(job).forEach((step, index) => {
      const { env, ...rest } = step ?? {};
      if (secretNames(rest).length > 0)
        problems.push(`${at(id)}: step ${index + 1} uses secrets outside env`);
      for (const secret of secretNames(env))
        if (!SECRET_JOBS[key]?.includes(secret))
          problems.push(`${at(id)}: secret ${secret} is not allowlisted`);
      if (
        step?.["continue-on-error"] !== undefined &&
        !(key === "quality.yml:validate" && same(step, unusedCodeReportStep))
      )
        problems.push(`${at(id)}: step ${index + 1} continue-on-error`);
      if (/--ignore-unfixable|--ignore-workspace/.test(String(step?.run ?? "")))
        problems.push(`${at(id)}: step ${index + 1} uses a forbidden flag`);
      const uses = usesOf(step);
      if (uses === "actions/checkout") {
        if (step.with?.["persist-credentials"] !== "false")
          problems.push(
            `${at(id)}: checkout must set persist-credentials: false`,
          );
      }
      if (uses === "actions/upload-artifact") {
        const days = Number(step.with?.["retention-days"]);
        if (!Number.isInteger(days) || days < 1 || days > MAX_RETENTION_DAYS)
          problems.push(
            `${at(id)}: upload ${step.with?.name ?? index + 1} needs retention-days 1–${MAX_RETENTION_DAYS}`,
          );
      }
      if (uses === "./.github/actions/setup-node-pnpm") {
        const cache = step.with?.cache ?? "true";
        if (cache !== "true" && cache !== "false")
          problems.push(`${at(id)}: setup cache must be "true" or "false"`);
      }
    });
  }
  return problems;
}

// Exact trusted deploy condition (whitespace-normalized). `!cancelled()`
// is required because PR-only dependency-review is skipped on main pushes.
const TRUSTED_MAIN =
  "github.repository == 'Rugby-Thailand/industrial-sas' && github.ref == 'refs/heads/main'";
export const DEPLOY_CONDITION = `\${{ !cancelled() && needs.check.result == 'success' && ${TRUSTED_MAIN} && github.event_name == 'push' }}`;
const normalizeSpace = (value) => String(value ?? "").replace(/\s+/g, " ");

function deployProblems(job) {
  const problems = [];
  const at = "quality.yml:deploy";
  if (normalizeSpace(job?.if).trim() !== DEPLOY_CONDITION)
    problems.push(`${at}: if must be exactly ${DEPLOY_CONDITION}`);
  if (!sameSet(asList(job?.needs), ["check"]))
    problems.push(`${at}: must need check`);
  const concurrency = job?.concurrency ?? {};
  if (
    concurrency.group !== DEPLOY.group ||
    concurrency["cancel-in-progress"] !== "false"
  )
    problems.push(
      `${at}: concurrency must be group ${DEPLOY.group}, cancel-in-progress false`,
    );
  if (
    typeof job?.permissions !== "object" ||
    !sameSet(Object.keys(job.permissions), Object.keys(DEPLOY.permissions)) ||
    Object.entries(DEPLOY.permissions).some(
      ([scope, level]) => job.permissions[scope] !== level,
    )
  )
    problems.push(
      `${at}: permissions must be exactly ${JSON.stringify(DEPLOY.permissions)}`,
    );
  const steps = stepsOf(job);
  const checkout = steps.find((step) => usesOf(step) === "actions/checkout");
  if (checkout?.with?.ref !== "${{ github.sha }}")
    problems.push(`${at}: checkout must use ref \${{ github.sha }}`);
  const deploySteps = steps.filter((step) =>
    runOf(step).includes("vercel@63.1.0 deploy --prod"),
  );
  if (deploySteps.length !== 1 || deploySteps[0]?.if !== undefined)
    problems.push(`${at}: must have one unconditional vercel deploy step`);
  else {
    const secrets = secretNames(deploySteps[0].env ?? {});
    if (!sameSet(secrets, DEPLOY.secrets))
      problems.push(
        `${at}: deploy step secrets must be exactly ${DEPLOY.secrets.join(", ")}`,
      );
  }
  for (const step of steps) {
    if (step === deploySteps[0] || step.env === undefined) continue;
    if (secretNames(step.env).length > 0)
      problems.push(`${at}: secrets only in the deploy step`);
  }
  return problems;
}

// Mandatory validate-job commands (CI-03/06/07/09/10/11, T11, S12). The
// pinned Bun is installed once by the shared setup action, after the frozen
// install, for `pnpm typecheck` and the Bun-run Next scripts (bun-runtime.md).
export const BUN_CHECKER_INSTALL = "node scripts/ci/install-bun-checker.mjs";
export const SETUP_ACTION = "actions/setup-node-pnpm/action.yml";
const FROZEN_INSTALL = "pnpm install --frozen-lockfile";
export const VALIDATE_COMMANDS = Object.freeze([
  "node scripts/ci/validate-workflows.mjs --verify-pins",
  "pnpm format:check",
  "pnpm typecheck",
  "pnpm exec convex typecheck",
  "pnpm lint",
  "pnpm audit:prod",
  "pnpm ci:test-discovery",
  "pnpm ci:clean-tree",
]);

// The external gate must execute the same pinned compiler, never a no-op
// package alias. CLI validation reads the package manifest before workflows.
export function typecheckScriptProblems(manifest) {
  const problems = [];
  if (
    manifest?.scripts?.["typecheck:ts6"] !==
    "next typegen && node node_modules/typescript/bin/tsc --noEmit"
  )
    problems.push(
      "package.json: typecheck:ts6 must generate route types and run tsc --noEmit",
    );
  if (!/^6\.\d+\.\d+$/.test(manifest?.devDependencies?.typescript ?? ""))
    problems.push(
      "package.json: external typecheck requires pinned TypeScript 6",
    );
  return problems;
}

// Parsed-YAML equality that ignores mapping key order.
const canonical = (value) =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])]),
        )
      : value;
const same = (a, b) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const isUpload = (step) => usesOf(step) === "actions/upload-artifact";
const isBuild = (step) =>
  /\b(?:next|pnpm(?: run)?) build\b/.test(String(step?.run ?? ""));

// Vitest shards (T11): every project in timing-balanced shards. Each shard
// is gated by its own exit status and uploads only its own native JUnit file.
export const TEST_SHARDS = 5;
const SHARD_JUNIT = `test-results/vitest-junit/shard-\${{ matrix.shard }}-${TEST_SHARDS}.xml`;
export const VITEST_SHARD_COMMAND = [
  "pnpm exec vitest run",
  `--shard=\${{ matrix.shard }}/${TEST_SHARDS}`,
  "--reporter=default",
  "--reporter=github-actions",
  "--reporter=junit",
  `--outputFile.junit=${SHARD_JUNIT}`,
].join(" ");
const SHARD_UPLOAD = Object.freeze({
  name: "vitest-junit-${{ matrix.shard }}",
  overwrite: "true",
  path: SHARD_JUNIT,
  "retention-days": "7",
  "if-no-files-found": "error",
});

function testShardProblems(job) {
  const problems = [];
  const at = "quality.yml:test";
  const strategy = job?.strategy ?? {};
  const shards = Array.from({ length: TEST_SHARDS }, (_, index) =>
    String(index + 1),
  );
  if (
    strategy["fail-fast"] !== "false" ||
    !same(strategy.matrix, { shard: shards })
  )
    problems.push(
      `${at}: matrix must be exactly shard [${shards.join(", ")}] with fail-fast false`,
    );
  const runs = stepsOf(job).filter((step) => step.run !== undefined);
  if (
    runs.length !== 1 ||
    runs[0].run !== VITEST_SHARD_COMMAND ||
    runs[0].if !== undefined ||
    runs[0].env !== undefined
  )
    problems.push(`${at}: the only run step must be ${VITEST_SHARD_COMMAND}`);
  const uploads = stepsOf(job).filter(isUpload);
  if (
    uploads.length !== 1 ||
    uploads[0].if !== "${{ !cancelled() }}" ||
    !same(uploads[0].with, SHARD_UPLOAD)
  )
    problems.push(
      `${at}: upload only this shard's JUnit unless cancelled, with ${JSON.stringify(SHARD_UPLOAD)}`,
    );
  return problems;
}

// Browser suite (T4/T5): smoke, required. It owns the credential-free build,
// retains the Next.js cache with a stable key and must leave a clean tree. The
// full barcode and camera matrix runs in workspace-matrix.yml.
const SMOKE_LEG = "${{ matrix.suite == 'smoke' }}";
const legAfter = (suite, step) =>
  `\${{ !cancelled() && matrix.suite == '${suite}' && steps.${step}.outcome == 'success' }}`;
const NEXT_CACHE_KEY =
  "${{ runner.os }}-${{ runner.arch }}-next-bun-${{ hashFiles('pnpm-lock.yaml', '.nvmrc', '.bun-version') }}";
const NEXT_CACHE_RESTORE_KEY = "${{ runner.os }}-${{ runner.arch }}-next-bun-";
const runOf = (step) => String(step?.run ?? "");
const BROWSER_STEPS = Object.freeze([
  [
    "setup",
    (step) => usesOf(step) === "./.github/actions/setup-node-pnpm",
    {
      id: "setup",
      with: undefined,
    },
  ],
  [
    "Next.js cache",
    (step) => /^actions\/cache(?:\/|$)/.test(usesOf(step)),
    {
      uses: "actions/cache",
      if: SMOKE_LEG,
      with: {
        path: ".next/cache",
        key: NEXT_CACHE_KEY,
        "restore-keys": `${NEXT_CACHE_RESTORE_KEY}\n`,
      },
    },
  ],
  [
    "production build",
    (step) =>
      runOf(step) === "node scripts/ci/prepare-browser-suite.mjs --suite=smoke",
    {
      id: "smoke-preparation",
      run: "node scripts/ci/prepare-browser-suite.mjs --suite=smoke",
      if: SMOKE_LEG,
      env: { CI_EXTERNAL_TYPECHECK: "1" },
      shell: undefined,
      "working-directory": undefined,
    },
  ],
  [
    "clean tree",
    (step) => runOf(step).includes("ci:clean-tree"),
    {
      run: "pnpm ci:clean-tree",
      if: legAfter("smoke", "smoke-preparation"),
    },
  ],
  [
    // Report-only: no `--strict` until 20 consecutive green runs.
    "start-up JS budget",
    (step) => runOf(step).includes("startup-js-budget.mjs"),
    {
      run: "node scripts/ci/startup-js-budget.mjs",
      if: legAfter("smoke", "smoke-preparation"),
    },
  ],
  [
    "smoke suite",
    (step) => /\btest:e2e(?![:\w])/.test(runOf(step)),
    {
      run: "pnpm test:e2e",
      if: legAfter("smoke", "smoke-preparation"),
      env: { PLAYWRIGHT_REQUIRE_BUILD: "1" },
    },
  ],
  [
    "JUnit upload",
    (step) => isUpload(step) && step.if !== "${{ failure() }}",
    {
      if: "${{ !cancelled() }}",
      with: {
        name: "browser-junit-${{ matrix.suite }}-${{ github.run_attempt }}",
        path: "test-results/${{ matrix.suite }}-junit.xml",
        "retention-days": "7",
        "if-no-files-found": "error",
      },
    },
  ],
  [
    "diagnostics upload",
    (step) => isUpload(step) && step.if === "${{ failure() }}",
    {
      with: {
        name: "browser-diagnostics-${{ matrix.suite }}-${{ github.run_attempt }}",
        path: "test-results/${{ matrix.suite }}/\nplaywright-report/${{ matrix.suite }}/\n",
        "retention-days": "5",
        "if-no-files-found": "ignore",
      },
    },
  ],
]);

function browserProblems(jobs) {
  const problems = [];
  const at = "quality.yml:browser";
  if (jobs.browser?.container !== undefined)
    problems.push(`${at}: runs on the hosted runner without a container`);
  const strategy = jobs.browser?.strategy ?? {};
  if (
    strategy["fail-fast"] !== "false" ||
    !same(strategy.matrix, {
      include: [{ suite: "smoke", shard: "0" }],
    })
  )
    problems.push(`${at}: matrix must include smoke with fail-fast false`);
  if (jobs.browser?.defaults !== undefined)
    problems.push(
      `${at}: preparation cannot override shell or working directory defaults`,
    );
  const steps = stepsOf(jobs.browser);
  let previous = -1;
  for (const [label, matches, want] of BROWSER_STEPS) {
    const found = steps.filter((step) => step && matches(step));
    if (found.length !== 1) {
      problems.push(`${at}: needs exactly one ${label} step`);
      continue;
    }
    const step = found[0];
    if (
      Object.entries(want).some(([key, expected]) =>
        key === "uses" ? usesOf(step) !== expected : !same(step[key], expected),
      )
    )
      problems.push(`${at}: ${label} step must match ${JSON.stringify(want)}`);
    const index = steps.indexOf(step);
    if (index < previous) problems.push(`${at}: ${label} step is out of order`);
    previous = Math.max(previous, index);
  }
  steps.forEach((step, index) => {
    if (
      usesOf(step) !== "actions/checkout" &&
      !BROWSER_STEPS.some(([, matches]) => step && matches(step))
    )
      problems.push(`${at}: unexpected step ${index + 1}`);
  });
  return problems;
}

// Informational full-suite coverage (T12): one unsharded run of every Vitest
// project in the scheduled workflow; only it gets the instrumentation budget.
export const COVERAGE_COMMAND = [
  "timeout --kill-after=30s 15m pnpm exec vitest run",
  "--maxWorkers=4",
  "--coverage",
  "--coverage.reportOnFailure",
  "--testTimeout=15000",
  "--reporter=default",
  "--reporter=github-actions",
  "--reporter=junit",
  "--outputFile.junit=test-results/vitest-junit.xml",
].join(" ");
const COVERAGE_UPLOAD = Object.freeze({
  name: "vitest-coverage-${{ github.run_attempt }}",
  path: "test-results/vitest-junit.xml\ncoverage/coverage-summary.json\ncoverage/lcov.info\n",
  "retention-days": "7",
  "if-no-files-found": "error",
});

function coverageProblems(job) {
  const steps = stepsOf(job);
  const runs = steps.filter((step) => step.run !== undefined);
  const uploads = steps.filter(isUpload);
  return job &&
    job.needs === undefined &&
    job.if === undefined &&
    runs.length === 2 &&
    runs[0].id === "vitest" &&
    runs[0].run === COVERAGE_COMMAND &&
    runs[0].if === undefined &&
    runs[0].env === undefined &&
    runs[1].run === "node scripts/ci/check-coverage.mjs" &&
    runs[1].if === "${{ !cancelled() }}" &&
    same(runs[1].env, { VITEST_OUTCOME: "${{ steps.vitest.outcome }}" }) &&
    uploads.length === 1 &&
    steps.indexOf(runs[1]) < steps.indexOf(uploads[0]) &&
    uploads[0].if === "${{ !cancelled() }}" &&
    same(uploads[0].with, COVERAGE_UPLOAD)
    ? []
    : [
        "workspace-matrix.yml:coverage: must run the bounded full suite, verify its reports, and upload them unless cancelled",
      ];
}

export const PREFLIGHT_IF =
  "${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}";
export const QUALITY_REUSE_IF =
  "${{ !cancelled() && (needs.preflight.result == 'skipped' || (needs.preflight.result == 'success' && needs.preflight.outputs.reusable != 'true')) }}";
const PREFLIGHT_PERMISSIONS = Object.freeze({
  contents: "read",
  actions: "read",
  "pull-requests": "read",
});
const REUSED_PR_CHECK_EXPR =
  "${{ needs.preflight.result == 'success' && needs.preflight.outputs.reusable == 'true' }}";

function preflightProblems(job) {
  const problems = [];
  const at = "quality.yml:preflight";
  if (normalizeSpace(job?.if).trim() !== PREFLIGHT_IF)
    problems.push(`${at}: if must be exactly ${PREFLIGHT_IF}`);
  if (job?.needs !== undefined) problems.push(`${at}: must not have needs`);
  if (job?.defaults !== undefined)
    problems.push(`${at}: cannot override default shell or directory`);
  if (!same(job?.permissions, PREFLIGHT_PERMISSIONS))
    problems.push(
      `${at}: permissions must be exactly ${JSON.stringify(PREFLIGHT_PERMISSIONS)}`,
    );
  if (!same(job?.outputs, { reusable: "${{ steps.reuse.outputs.reusable }}" }))
    problems.push(`${at}: outputs must expose only reusable from steps.reuse`);
  const runs = stepsOf(job).filter((step) => step.run !== undefined);
  if (
    runs.length !== 1 ||
    runs[0].id !== "reuse" ||
    runs[0].run !== "node scripts/ci/reusable-pr-check.mjs" ||
    runs[0].if !== undefined ||
    runs[0].shell !== undefined ||
    runs[0]["working-directory"] !== undefined ||
    !same(runs[0].env, { GITHUB_TOKEN: "${{ github.token }}" })
  )
    problems.push(
      `${at}: must run node scripts/ci/reusable-pr-check.mjs unconditionally with github.token`,
    );
  return problems;
}

function qualityProblems(workflow) {
  const problems = [];
  const jobs = workflow.jobs ?? {};
  const on = workflow.on ?? {};
  if (
    !sameSet(Object.keys(on), ["push", "pull_request", "workflow_dispatch"]) ||
    !sameSet(asList(on.push?.branches), ["main"])
  )
    problems.push(
      "quality.yml: triggers must be push(main), pull_request, workflow_dispatch",
    );
  const group = String(workflow.concurrency?.group ?? "");
  if (
    !group.includes("github.event.pull_request.number") ||
    !group.includes("github.run_id") ||
    workflow.concurrency?.["cancel-in-progress"] !==
      "${{ github.event_name == 'pull_request' }}"
  )
    problems.push(
      "quality.yml: concurrency must group PRs by number (cancelling) and every other run by run_id",
    );

  if (
    !sameSet(Object.keys(jobs), [
      "preflight",
      "validate",
      "test",
      "browser",
      "dependency-review",
      "check",
      "deploy",
    ])
  )
    problems.push("quality.yml: exact quality and deploy job set required");
  const check = jobs.check;
  const gated = Object.keys(jobs).filter(
    (id) => !["check", "deploy"].includes(id),
  );
  if (!check) {
    problems.push("quality.yml: stable check job is missing");
  } else {
    if (check.if !== "${{ always() }}")
      problems.push("quality.yml:check: if must be ${{ always() }}");
    const needs = asList(check.needs);
    if (!sameSet(needs, gated))
      problems.push(
        `quality.yml:check: needs must be exactly ${gated.sort().join(", ")}`,
      );
    const step = stepsOf(check).find((candidate) =>
      String(candidate.run ?? "").includes("scripts/ci/aggregate.mjs"),
    );
    const required = String(step?.env?.REQUIRED_JOBS ?? "")
      .split(",")
      .filter(Boolean);
    const prOnly = String(step?.env?.PULL_REQUEST_ONLY ?? "")
      .split(",")
      .filter(Boolean);
    const pushOnly = String(step?.env?.PUSH_ONLY ?? "")
      .split(",")
      .filter(Boolean);
    if (!step || step.env?.NEEDS_JSON !== "${{ toJSON(needs) }}")
      problems.push("quality.yml:check: aggregate.mjs must read toJSON(needs)");
    if (step?.env?.EVENT_NAME !== "${{ github.event_name }}")
      problems.push("quality.yml:check: aggregate.mjs needs EVENT_NAME");
    if (!sameSet(required, needs))
      problems.push("quality.yml:check: REQUIRED_JOBS must equal needs");
    if (!sameSet(pushOnly, ["preflight"]))
      problems.push("quality.yml:check: PUSH_ONLY must be preflight");
    if (
      normalizeSpace(step?.env?.REUSED_PR_CHECK).trim() !== REUSED_PR_CHECK_EXPR
    )
      problems.push(
        `quality.yml:check: REUSED_PR_CHECK must be ${REUSED_PR_CHECK_EXPR}`,
      );
    for (const id of prOnly)
      if (jobs[id]?.if !== "${{ github.event_name == 'pull_request' }}")
        problems.push(
          `quality.yml:${id}: PR-only job must be gated on pull_request`,
        );
    for (const id of pushOnly)
      if (normalizeSpace(jobs[id]?.if).trim() !== PREFLIGHT_IF)
        problems.push(
          `quality.yml:${id}: push-only job must be gated on main push`,
        );
    for (const id of gated) {
      if (prOnly.includes(id) || pushOnly.includes(id)) continue;
      if (!sameSet(asList(jobs[id]?.needs), ["preflight"]))
        problems.push(`quality.yml:${id}: mandatory job must need preflight`);
      if (normalizeSpace(jobs[id]?.if).trim() !== QUALITY_REUSE_IF)
        problems.push(`quality.yml:${id}: mandatory job has a skipping if`);
    }
  }

  for (const id of gated) {
    const job = jobs[id];
    if (job?.environment !== undefined || secretNames(job).length > 0)
      problems.push(`quality.yml:${id}: quality jobs must stay secret-free`);
    if (id !== "preflight" && job?.permissions !== undefined)
      problems.push(
        `quality.yml:${id}: quality jobs keep workflow read permissions`,
      );
  }
  if (jobs.preflight) problems.push(...preflightProblems(jobs.preflight));

  const validationLanes = {
    static: ["pnpm lint", "pnpm arch:score"],
    contracts: [
      "pnpm format:check",
      "pnpm typecheck",
      "pnpm exec convex typecheck",
      "node scripts/ci/validate-workflows.mjs --verify-pins",
      "pnpm audit:prod",
      "pnpm ci:test-discovery",
      "pnpm ci:codegen",
    ],
  };
  if (
    !same(jobs.validate?.strategy, {
      "fail-fast": "false",
      matrix: { lane: ["static", "contracts"] },
    })
  )
    problems.push(
      "quality.yml:validate: exact complete validation lanes required",
    );
  if (workflow.defaults !== undefined || jobs.validate?.defaults !== undefined)
    problems.push(
      "quality.yml:validate: required check execution must not override default shell or directory",
    );
  const validationSteps = stepsOf(jobs.validate);
  const unusedReports = validationSteps.filter(
    (step) => step.name === "Unused code report",
  );
  if (
    unusedReports.length !== 1 ||
    !same(unusedReports[0], unusedCodeReportStep)
  )
    problems.push(
      "quality.yml:validate: unused code must report to the static job summary without blocking",
    );
  for (const [lane, commands] of Object.entries(validationLanes)) {
    for (const command of commands) {
      const matches = validationSteps.filter((step) => step.run === command);
      const expected = `\${{ !cancelled() && steps.setup.outcome == 'success' && matrix.lane == '${lane}' }}`;
      if (
        matches.length !== 1 ||
        matches[0]?.if !== expected ||
        matches[0]?.shell !== undefined ||
        matches[0]?.["working-directory"] !== undefined ||
        matches[0]?.env !== undefined ||
        matches[0]?.["continue-on-error"] !== undefined ||
        jobs.validate?.["continue-on-error"] !== undefined
      )
        problems.push(
          `quality.yml:validate: ${command} must run exactly once in ${lane}`,
        );
    }
  }
  const generatorRuns = validationSteps.map((step) => step.run);
  if (
    generatorRuns.indexOf("pnpm typecheck") >=
    generatorRuns.indexOf("pnpm ci:codegen")
  )
    problems.push(
      "quality.yml:validate: Bun typecheck must precede codegen in contracts",
    );
  if (
    jobs.validate?.outputs !== undefined ||
    JSON.stringify(jobs).includes("needs.validate.outputs") ||
    JSON.stringify(jobs).includes("ALLOWED_SKIPS") ||
    stepsOf(jobs.check).find((step) =>
      String(step.run).includes("aggregate.mjs"),
    )?.if !== undefined
  )
    problems.push(
      "quality.yml: validate must not skip required suites via job outputs",
    );
  const clean = validationSteps.filter(
    (step) => step.run === "pnpm ci:clean-tree",
  );
  if (
    clean.length !== 1 ||
    !same(clean[0], {
      name: "Clean tree after generators",
      if: "${{ !cancelled() && steps.setup.outcome == 'success' }}",
      run: "pnpm ci:clean-tree",
    }) ||
    validationSteps.at(-1) !== clean[0]
  )
    problems.push(
      "quality.yml:validate: clean tree must join each lane after all checks",
    );
  const validateRuns = stepsOf(jobs.validate).map((step) => step.run);
  for (const command of VALIDATE_COMMANDS)
    if (!validateRuns.includes(command))
      problems.push(`quality.yml:validate: must run ${command}`);
  if (validateRuns.includes(BUN_CHECKER_INSTALL))
    problems.push(
      `quality.yml:validate: ${BUN_CHECKER_INSTALL} runs in the shared setup action, not again here`,
    );

  problems.push(...testShardProblems(jobs.test), ...browserProblems(jobs));
  for (const id of gated)
    if (id !== "browser" && stepsOf(jobs[id]).some(isBuild))
      problems.push(
        `quality.yml:${id}: the browser job owns the production builds`,
      );

  const review = stepsOf(jobs["dependency-review"]).find(
    (step) => usesOf(step) === "actions/dependency-review-action",
  );
  if (!review) problems.push("quality.yml: dependency review step is missing");
  else {
    if (review.with?.["fail-on-severity"] !== "high")
      problems.push(
        "quality.yml:dependency-review: fail-on-severity must be high",
      );
    if (review.with?.["warn-only"] !== undefined)
      problems.push("quality.yml:dependency-review: warn-only is not allowed");
    if (review.with?.["allow-ghsas"] !== undefined)
      problems.push(
        "quality.yml:dependency-review: allow-ghsas is not allowed",
      );
  }

  if (!jobs.deploy) problems.push("quality.yml: deploy job is missing");
  else problems.push(...deployProblems(jobs.deploy));
  return problems;
}

function auxiliaryProblems(name, workflow) {
  const problems = [];
  const jobs = Object.values(workflow.jobs ?? {});
  if (name === "codeql.yml") {
    const languages = asList(jobs[0]?.strategy?.matrix?.language);
    if (!sameSet(languages, ["javascript-typescript", "actions"]))
      problems.push("codeql.yml: analyze javascript-typescript and actions");
    const init = jobs
      .flatMap(stepsOf)
      .find((step) => usesOf(step) === "github/codeql-action/init");
    if (init?.with?.["build-mode"] !== "none")
      problems.push("codeql.yml: source-only build-mode none");
  }
  if (name === "workspace-matrix.yml") {
    const step = jobs
      .flatMap(stepsOf)
      .find((candidate) =>
        String(candidate.run ?? "").includes("test:e2e:workspace"),
      );
    if (step?.env?.WORKSPACE_FULL_MATRIX !== "1")
      problems.push(
        "workspace-matrix.yml: must run with WORKSPACE_FULL_MATRIX=1",
      );
    problems.push(...coverageProblems(workflow.jobs?.coverage));
  }
  if (name === "security-audit.yml") {
    const runs = jobs.flatMap(stepsOf).map((step) => String(step.run ?? ""));
    for (const command of [
      "pnpm audit:prod",
      "node scripts/ci/audit-summary.mjs --dir=.",
    ])
      if (!runs.includes(command))
        problems.push(`security-audit.yml: must run ${command}`);
  }
  return problems;
}

// Install the pinned Bun by default after the frozen install. Jobs that do
// not run Bun can opt out without changing the Node/pnpm toolchain.
function setupActionProblems(parsed) {
  const action = parsed[SETUP_ACTION];
  const steps = asList(action?.runs?.steps);
  const installs = steps.filter((step) => runOf(step) === BUN_CHECKER_INSTALL);
  const frozen = steps.find((step) => runOf(step) === FROZEN_INSTALL);
  return installs.length === 1 &&
    frozen?.if === "${{ inputs.install-dependencies == 'true' }}" &&
    steps.indexOf(installs[0]) > steps.indexOf(frozen) &&
    action?.inputs?.["install-dependencies"]?.default === "true" &&
    action?.inputs?.["install-bun"]?.default === "true" &&
    installs[0].if === "${{ inputs.install-bun == 'true' }}"
    ? []
    : [
        `${SETUP_ACTION}: must run ${BUN_CHECKER_INSTALL} once, after ${FROZEN_INSTALL}`,
      ];
}

/**
 * Policy problems for `{ "<file>.yml": text }` workflows plus composite action
 * texts.
 */
export function workflowPolicyProblems({ workflows, actions = {} }) {
  const problems = [];
  const parsed = {};
  for (const [name, text] of Object.entries({ ...workflows, ...actions })) {
    problems.push(...pinProblems(name, text));
    problems.push(...normalizeConcurrencyQueue(name, text).problems);
    try {
      parsed[name] = parseYamlSubset(text);
    } catch (error) {
      problems.push(`${name}: ${error.message}`);
    }
  }
  for (const name of Object.keys(workflows)) {
    const workflow = parsed[name];
    if (!workflow) continue;
    problems.push(
      ...generalProblems(name, workflow),
      ...auxiliaryProblems(name, workflow),
    );
  }
  for (const name of Object.keys(actions)) {
    if (parsed[name] && secretNames(parsed[name]).length > 0)
      problems.push(`${name}: composite actions must not read secrets`);
  }
  if (SETUP_ACTION in actions) problems.push(...setupActionProblems(parsed));
  if (parsed["quality.yml"])
    problems.push(...qualityProblems(parsed["quality.yml"]));
  else if (!("quality.yml" in workflows)) problems.push("quality.yml: missing");
  return problems;
}
