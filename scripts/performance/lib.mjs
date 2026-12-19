// Pure helpers for timing.mjs. Nothing here touches the browser or the disk.

export const SCENARIOS = ["home", "catalogue", "back", "scan", "signed-out"];

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopback(url) {
  return LOOPBACK.has(new URL(url).hostname);
}

export function parseOptions(argv, defaultBaseUrl) {
  const options = {
    baseUrl: defaultBaseUrl,
    runs: 10,
    scenarios: SCENARIOS,
    login: false,
    cpu: true,
    network: true,
    mobile: true,
  };
  const value = (index, flag) => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--"))
      throw new Error(`${flag} needs a value`);
    return next;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--base-url") options.baseUrl = value(index++, flag);
    else if (flag === "--runs") {
      options.runs = Number(value(index++, flag));
      if (!Number.isInteger(options.runs) || options.runs < 1)
        throw new Error("--runs must be a positive integer");
    } else if (flag === "--scenarios") {
      options.scenarios = value(index++, flag).split(",");
      const unknown = options.scenarios.filter(
        (name) => !SCENARIOS.includes(name),
      );
      if (unknown.length)
        throw new Error(
          `Unknown scenario ${unknown.join(", ")}; pick from ${SCENARIOS.join(", ")}`,
        );
    } else if (flag === "--login") options.login = true;
    else if (flag === "--no-cpu-throttle") options.cpu = false;
    else if (flag === "--no-network-throttle") options.network = false;
    else if (flag === "--desktop") options.mobile = false;
    else throw new Error(`Unknown option ${flag}`);
  }
  const url = new URL(options.baseUrl);
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error("--base-url must be an http(s) URL");
  options.baseUrl = url.origin;
  return options;
}

/** Filename-safe host, e.g. "localhost_18000". */
export function hostSlug(baseUrl) {
  return new URL(baseUrl).host.replace(/[^a-z0-9.-]/giu, "_");
}

/** Nearest-rank percentile of finite numbers; undefined when there are none. */
export function percentile(values, p) {
  const sorted = values
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
}

/** The counter a request adds to: "documents", "prefetch", "rsc" or none. */
export function classifyRequest(resourceType, headers) {
  if (resourceType === "document") return "documents";
  if (headers["next-router-prefetch"] !== undefined) return "prefetch";
  if (headers.rsc !== undefined) return "rsc";
  return undefined;
}

export const METRICS = [
  "readyMs",
  "ttfbMs",
  "documents",
  "rsc",
  "prefetch",
  "wsFramesSent",
];

export function summarize(results) {
  const groups = new Map();
  for (const result of results) {
    const group = groups.get(result.scenario) ?? [];
    group.push(result);
    groups.set(result.scenario, group);
  }
  return [...groups].map(([scenario, runs]) => {
    const ok = runs.filter((run) => !run.error);
    return {
      scenario,
      runs: runs.length,
      errors: [...new Set(runs.map((run) => run.error).filter(Boolean))],
      failed: runs.length - ok.length,
      ...Object.fromEntries(
        METRICS.map((metric) => {
          const values = ok.map((run) => run[metric]);
          return [
            metric,
            { p50: percentile(values, 0.5), p95: percentile(values, 0.95) },
          ];
        }),
      ),
    };
  });
}

const cell = ({ p50, p95 }, unit = "") =>
  p50 === undefined
    ? "–"
    : `${Math.round(p50)}${unit} / ${Math.round(p95)}${unit}`;

export function markdownTable(summary) {
  const lines = [
    "| Scenario | OK/runs | Ready p50 / p95 | TTFB p50 / p95 | Docs | RSC | Prefetch | WS frames sent |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const row of summary) {
    lines.push(
      `| ${row.scenario} | ${row.runs - row.failed}/${row.runs} | ${cell(row.readyMs, " ms")} | ${cell(row.ttfbMs, " ms")} | ${cell(row.documents)} | ${cell(row.rsc)} | ${cell(row.prefetch)} | ${cell(row.wsFramesSent)} |`,
    );
  }
  const errors = summary.flatMap((row) =>
    row.errors.map((error) => `- ${row.scenario}: ${error}`),
  );
  return [...lines, ...(errors.length ? ["", "Errors:", ...errors] : [])].join(
    "\n",
  );
}

/**
 * Index of the first visible, enabled control. A match that exists only in a
 * hidden drawer or a collapsed sidebar must not count as a tap target.
 */
export function selectVisibleControl(states) {
  const index = states.findIndex((state) => state.visible && !state.disabled);
  return index === -1 ? "error/missing-control" : index;
}
