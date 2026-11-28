#!/usr/bin/env node
/**
 * Opt-in, credential-free smoke + usage metrics against an owned loopback
 * Convex backend (pinned binary from scripts/ci/check-convex-codegen.mjs).
 *
 * Runs only with LOOPBACK_HARNESS_OPT_IN=1. The backend, its admin key, data
 * and the fixture copy live in a private temp directory removed after the
 * owned PID exits. All credentialed traffic uses the proxy-immune, ownership
 * guarded transport in scripts/lib/loopback-transport.mjs.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { withLocalConvex } from "../lib/with-local-convex.mjs";
import {
  executionRows,
  measured,
  METRIC_SOURCES,
  UNAVAILABLE,
} from "../lib/loopback-metrics.mjs";

const BACKEND_VERSION = "precompiled-2026-10-06-a3538c6";
const FIXTURE = new URL("./fixtures/loopback-smoke.ts.txt", import.meta.url);
const ISSUER = "https://loopback-smoke.invalid";
const STORAGE_SAMPLE_BYTES = 64 * 1024;

if (process.env.LOOPBACK_HARNESS_OPT_IN !== "1") {
  console.error("Set LOOPBACK_HARNESS_OPT_IN=1 to start the loopback harness.");
  process.exit(2);
}

const nonce = randomBytes(32).toString("hex");
await withLocalConvex(
  {
    issuer: ISSUER,
    fixture: { source: FIXTURE, module: "loopbackSmoke.ts" },
    deploymentEnv: { LOOPBACK_HARNESS_NONCE: nonce },
  },
  async ({ admin, client, guard, key, pid, instanceName }) => {
    assert.match(instanceName, /^anonymous-agent-[0-9a-f]{16}$/);
    const context = { guard, key, pid };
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
    const actor = client(identity);

    const samples = [];
    const sample = async (label, identifier, call) => {
      const result = await measured(context, label, identifier, call);
      if (result.error) throw result.error;
      samples.push(result);
      return result.result;
    };
    const saved = await sample(
      "saveProduct",
      "finishedGoods/workflow:saveProduct",
      () =>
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
    );
    assert.equal(saved.ok, true, JSON.stringify(saved));
    assert.equal(saved.value.written, true, JSON.stringify(saved));
    const read = await sample(
      "getProduct",
      "finishedGoods/workflow:getProduct",
      () =>
        actor.query("finishedGoods/workflow:getProduct", {
          warehouseId,
          productId: saved.value.documentId,
        }),
    );
    assert.equal(read.ok, true);
    assert.equal(read.value?.sku, "LOOPBACK-1");
    const stored = await sample(
      "storageSample",
      "loopbackSmoke:storageSample",
      () =>
        admin.action("loopbackSmoke:storageSample", {
          nonce,
          bytes: STORAGE_SAMPLE_BYTES,
        }),
    );
    assert.deepEqual(stored, {
      writtenBytes: STORAGE_SAMPLE_BYTES,
      readBytes: STORAGE_SAMPLE_BYTES,
      deleted: true,
    });

    const rows = await executionRows(context, samples);
    for (const row of rows) assert.equal(row.outcome, "success");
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
          sources: METRIC_SOURCES,
          unavailable: UNAVAILABLE,
          rows,
          note: "Synthetic fixture identity and data only; no Clerk, cloud deployment or tenant data. Sequential single samples; not a production-load claim.",
        },
        null,
        2,
      ),
    );
  },
);
