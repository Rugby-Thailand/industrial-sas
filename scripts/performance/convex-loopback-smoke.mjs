#!/usr/bin/env node
/**
 * Opt-in, credential-free smoke + usage metrics against an owned loopback
 * Convex backend (pinned binary from scripts/ci/check-convex-codegen.mjs).
 *
 * Runs only with LOOPBACK_HARNESS_OPT_IN=1. The backend, its admin key, data
 * and the fixture copy live in a private temp directory removed after the
 * owned PID exits. Metrics come from the backend's own per-execution records
 * (GET /api/stream_function_logs, the source `convex logs --jsonl` reads).
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { ConvexHttpClient } from "convex/browser";
import { withLocalConvex } from "../lib/with-local-convex.mjs";

const BACKEND_VERSION = "precompiled-2026-10-06-a3538c6";
const FIXTURE = new URL("./fixtures/loopback-smoke.ts.txt", import.meta.url);
const ISSUER = "https://loopback-smoke.invalid";
const STORAGE_SAMPLE_BYTES = 64 * 1024;
const LOG_SOURCE = "GET /api/stream_function_logs (convex logs --jsonl)";

if (process.env.LOOPBACK_HARNESS_OPT_IN !== "1") {
  console.error("Set LOOPBACK_HARNESS_OPT_IN=1 to start the loopback harness.");
  process.exit(2);
}

/** Cumulative CPU seconds of the owned backend PID (user + system). */
export function processCpuSeconds(pid) {
  if (existsSync(`/proc/${pid}/stat`)) {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const ticks = Number(
      spawnSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).stdout,
    );
    return (Number(fields[11]) + Number(fields[12])) / ticks;
  }
  const out = spawnSync("ps", ["-o", "time=", "-p", String(pid)], {
    encoding: "utf8",
  }).stdout.trim();
  // macOS: [[hh:]mm:]ss.cc
  return out.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

async function readExecutions(url, key) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/, "LOOPBACK_URL_REQUIRED");
  const response = await fetch(`${url}/api/stream_function_logs?cursor=0`, {
    headers: { Authorization: `Convex ${key}` },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200, "FUNCTION_LOG_STREAM_UNAVAILABLE");
  return (await response.json()).entries.filter(
    (entry) => entry.kind === "Completion",
  );
}

async function measured(pid, label, call) {
  const cpuBefore = processCpuSeconds(pid);
  const started = performance.now();
  const result = await call();
  const clientMs = performance.now() - started;
  const backendCpuSeconds = processCpuSeconds(pid) - cpuBefore;
  return { label, result, clientMs, backendCpuSeconds };
}

const nonce = randomBytes(32).toString("hex");
await withLocalConvex(
  {
    issuer: ISSUER,
    fixture: { source: FIXTURE, module: "loopbackSmoke.ts" },
    deploymentEnv: { LOOPBACK_HARNESS_NONCE: nonce },
  },
  async ({ admin, key, url, pid, instanceName }) => {
    assert.match(instanceName, /^anonymous-agent-[0-9a-f]{16}$/);
    const subject = `loopback_${randomBytes(6).toString("hex")}`;
    const identity = {
      issuer: ISSUER,
      subject,
      tokenIdentifier: `${ISSUER}|${subject}`,
      org_id: `${subject}_org`,
    };
    const { fixtureVersion, warehouseId } = await admin.mutation(
      "loopbackSmoke:initialize",
      { nonce, subject, orgSubject: identity.org_id },
    );
    const actor = new ConvexHttpClient(url, { logger: false });
    actor.setAdminAuth(key, identity);

    const calls = [];
    calls.push(
      await measured(pid, "saveProduct", () =>
        actor.mutation("finishedGoods/workflow:saveProduct", {
          warehouseId,
          requestId: randomUUID(),
          sku: "LOOPBACK-1",
          name: "Synthetic loopback product",
          unit: "PCS",
          storageFormat: "PALLET",
          storageCondition: "DRY",
          defaultQuantity: 100,
          draft: false,
        }),
      ),
    );
    const saved = calls[0].result;
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(saved.value.written, true, JSON.stringify(saved));
    calls.push(
      await measured(pid, "getProduct", () =>
        actor.query("finishedGoods/workflow:getProduct", {
          warehouseId,
          productId: saved.value.documentId,
        }),
      ),
    );
    assert.equal(calls[1].result.ok, true);
    assert.equal(calls[1].result.value?.sku, "LOOPBACK-1");
    calls.push(
      await measured(pid, "storageSample", () =>
        admin.action("loopbackSmoke:storageSample", {
          nonce,
          bytes: STORAGE_SAMPLE_BYTES,
        }),
      ),
    );
    assert.deepEqual(calls[2].result, {
      writtenBytes: STORAGE_SAMPLE_BYTES,
      readBytes: STORAGE_SAMPLE_BYTES,
      deleted: true,
    });

    const identifiers = {
      saveProduct: /^finishedGoods\/workflow(\.js)?:saveProduct$/,
      getProduct: /^finishedGoods\/workflow(\.js)?:getProduct$/,
      storageSample: /^loopbackSmoke(\.js)?:storageSample$/,
    };
    let executions = [];
    for (let retry = 0; retry < 50; retry++) {
      executions = await readExecutions(url, key);
      if (
        Object.values(identifiers).every((pattern) =>
          executions.some((entry) => pattern.test(entry.identifier)),
        )
      )
        break;
      await new Promise((done) => setTimeout(done, 100));
    }
    const rows = calls.map(({ label, clientMs, backendCpuSeconds }) => {
      const matches = executions.filter((entry) =>
        identifiers[label].test(entry.identifier),
      );
      assert.equal(matches.length, 1, `EXECUTION_RECORD_${label}`);
      const [entry] = matches;
      assert.equal(entry.error ?? null, null);
      return {
        call: label,
        identifier: entry.identifier,
        udfType: entry.udfType,
        identityType: entry.identityType,
        cachedResult: entry.cachedResult,
        measured: {
          executionTimeMs: entry.executionTime * 1000,
          userExecutionTimeMs:
            entry.userExecutionTime == null
              ? null
              : entry.userExecutionTime * 1000,
          returnBytes: entry.returnBytes ?? null,
          usageStats: entry.usageStats,
          clientRoundTripMs: Number(clientMs.toFixed(2)),
          backendProcessCpuSecondsDelta: Number(backendCpuSeconds.toFixed(3)),
        },
      };
    });
    console.log(
      JSON.stringify(
        {
          status: "passed",
          backend: BACKEND_VERSION,
          fixtureVersion,
          fixtureSha256: createHash("sha256")
            .update(readFileSync(FIXTURE))
            .digest("hex"),
          loopbackOnly: true,
          sources: {
            executionTimeMs: `${LOG_SOURCE} executionTime (s, wall clock inside the backend)`,
            userExecutionTimeMs: `${LOG_SOURCE} userExecutionTime (s, when reported)`,
            usageStats: `${LOG_SOURCE} usageStats (bytes / documents / index rows / MB)`,
            returnBytes: `${LOG_SOURCE} returnBytes`,
            clientRoundTripMs: "performance.now() around the HTTP client call",
            backendProcessCpuSecondsDelta:
              "owned backend PID user+system CPU before/after the call (ps or /proc); process-wide, includes background work, ~10 ms resolution",
          },
          unavailable: {
            perTransactionCpuTime:
              "The pinned backend's execution record has no CPU-time field; only wall-clock executionTime and process-wide CPU are measured.",
          },
          rows,
          note: "Synthetic fixture identity and data only; no Clerk, cloud deployment or tenant data. Not a production-load claim.",
        },
        null,
        2,
      ),
    );
  },
);
