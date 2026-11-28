/** Backend-reported execution metrics for the owned loopback harness. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

export const LOG_SOURCE = "GET /api/stream_function_logs (convex logs --jsonl)";

export const METRIC_SOURCES = {
  executionTimeMs: `${LOG_SOURCE} executionTime (s → ms, wall clock inside the backend)`,
  userExecutionTimeMs: `${LOG_SOURCE} userExecutionTime (s → ms, when reported)`,
  usageStats: `${LOG_SOURCE} usageStats (bytes / documents / index rows; memoryUsedMb looked fixed at 64 and is not relied on)`,
  returnBytes: `${LOG_SOURCE} returnBytes`,
  requestId: `${LOG_SOURCE} requestId / executionId`,
  occ: `${LOG_SOURCE} occInfo (retryCount, table) and willRetry`,
  clientRoundTripMs:
    "performance.now() around the client call (guarded node:http transport; ownership verified before the window)",
  backendProcessCpuSecondsDelta:
    "owned backend PID user+system CPU before/after the call (ps or /proc); process-wide, includes background work, ~10 ms resolution; null when unreadable",
};

export const UNAVAILABLE = {
  perTransactionCpuTime:
    "The pinned backend's execution record has no CPU-time field; only wall-clock executionTime and process-wide CPU are measured.",
};

/** Cumulative CPU seconds of the owned backend PID, or null if unreadable. */
export function processCpuSeconds(pid) {
  let seconds;
  if (existsSync(`/proc/${pid}/stat`)) {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ticks = Number(
      spawnSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).stdout,
    );
    seconds = (Number(fields[11]) + Number(fields[12])) / ticks;
  } else {
    const out = (
      spawnSync("ps", ["-o", "time=", "-p", String(pid)], { encoding: "utf8" })
        .stdout ?? ""
    ).trim();
    // macOS: [[hh:]mm:]ss.cc
    if (!/^[\d:.]+$/.test(out)) return null;
    seconds = out
      .split(":")
      .reduce((total, part) => total * 60 + Number(part), 0);
  }
  return Number.isFinite(seconds) ? seconds : null;
}

/** Completed executions so far, read through the ownership-guarded transport. */
export async function readExecutions({ guard, key }) {
  const response = await guard.fetch(
    `${guard.url}/api/stream_function_logs?cursor=0`,
    {
      headers: { Authorization: `Convex ${key}` },
      signal: AbortSignal.timeout(5000),
    },
  );
  assert.equal(response.status, 200, "FUNCTION_LOG_STREAM_UNAVAILABLE");
  return (await response.json()).entries.filter(
    (entry) => entry.kind === "Completion",
  );
}

/** One sequential call: verify ownership first, then time only the call. */
export async function measured({ guard, pid }, label, identifier, call) {
  await guard.verify();
  const cpuBefore = processCpuSeconds(pid);
  const started = performance.now();
  let result, error;
  try {
    result = await call();
  } catch (caught) {
    error = caught;
  }
  const clientMs = performance.now() - started;
  const cpuAfter = processCpuSeconds(pid);
  return {
    label,
    identifier,
    result,
    error,
    clientMs,
    backendCpuSeconds:
      cpuBefore === null || cpuAfter === null ? null : cpuAfter - cpuBefore,
  };
}

/**
 * Join sequential samples to execution records. Correlation is by function
 * identifier and order, valid only because each sample runs alone in
 * sequence; concurrent/load runs must correlate by requestId instead.
 */
export async function executionRows(context, samples) {
  const pattern = (identifier) => {
    const [module, name] = identifier.split(":");
    return (entry) =>
      entry.identifier === identifier ||
      entry.identifier === `${module}.js:${name}`;
  };
  const counts = new Map();
  for (const sample of samples)
    counts.set(sample.identifier, (counts.get(sample.identifier) ?? 0) + 1);
  let executions = [];
  for (let retry = 0; retry < 50; retry++) {
    executions = await readExecutions(context);
    if (
      [...counts].every(
        ([identifier, count]) =>
          executions.filter(pattern(identifier)).length >= count,
      )
    )
      break;
    await new Promise((done) => setTimeout(done, 100));
  }
  const seen = new Map();
  return samples.map((sample) => {
    const matches = executions.filter(pattern(sample.identifier));
    assert.equal(
      matches.length,
      counts.get(sample.identifier),
      `EXECUTION_RECORDS_${sample.label}`,
    );
    const index = seen.get(sample.identifier) ?? 0;
    seen.set(sample.identifier, index + 1);
    const entry = matches[index];
    return {
      call: sample.label,
      identifier: entry.identifier,
      udfType: entry.udfType,
      identityType: entry.identityType,
      requestId: entry.requestId,
      executionId: entry.executionId,
      outcome: entry.error ? "error" : "success",
      clientOutcome: sample.error ? "threw" : "returned",
      cachedResult: entry.cachedResult,
      occ: { info: entry.occInfo ?? null, willRetry: entry.willRetry },
      measured: {
        executionTimeMs: entry.executionTime * 1000,
        userExecutionTimeMs:
          entry.userExecutionTime == null
            ? null
            : entry.userExecutionTime * 1000,
        returnBytes: entry.returnBytes ?? null,
        usageStats: entry.usageStats,
        clientRoundTripMs: Number(sample.clientMs.toFixed(2)),
        backendProcessCpuSecondsDelta:
          sample.backendCpuSeconds === null
            ? null
            : Number(sample.backendCpuSeconds.toFixed(3)),
      },
    };
  });
}
