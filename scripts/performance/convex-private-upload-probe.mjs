#!/usr/bin/env node
/**
 * UX037 phase C feasibility probe: can the pinned Convex backend's own file
 * storage hold private PDFs with tenant-bound, server-only reads? Compares the
 * repository's in-database bytes (chunked documents) on the same input.
 *
 * Opt-in (LOOPBACK_HARNESS_OPT_IN=1), owned loopback backend only, synthetic
 * identities and synthetic PDF-shaped bytes only. Fixture code and tables
 * exist only in the private project copy.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { withLocalConvex } from "../lib/with-local-convex.mjs";
import {
  executionRows,
  measured,
  METRIC_SOURCES,
  UNAVAILABLE,
} from "../lib/loopback-metrics.mjs";

const BACKEND_VERSION = "precompiled-2026-10-06-a3538c6";
const FIXTURE = new URL(
  "./fixtures/private-upload-probe.ts.txt",
  import.meta.url,
);
const TABLES = new URL(
  "./fixtures/private-upload-probe.schema.ts.txt",
  import.meta.url,
);
const ISSUER = "https://upload-probe.invalid";
const PDF_BYTES = 256 * 1024;
const CHUNK_CHARS = 512 * 1024;

if (process.env.LOOPBACK_HARNESS_OPT_IN !== "1") {
  console.error("Set LOOPBACK_HARNESS_OPT_IN=1 to start the loopback harness.");
  process.exit(2);
}

/** Deterministic synthetic bytes with a PDF header and trailer; not a real file. */
function syntheticPdf(seed, size = PDF_BYTES) {
  const head = Buffer.from(`%PDF-1.4\n%synthetic-${seed}\n`);
  const tail = Buffer.from("\n%%EOF\n");
  const body = Buffer.alloc(size - head.length - tail.length);
  for (let i = 0; i < body.length; i++) body[i] = 32 + ((i * 7 + seed) % 90);
  return Buffer.concat([head, body, tail]);
}
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

const nonce = randomBytes(32).toString("hex");
await withLocalConvex(
  {
    issuer: ISSUER,
    fixture: { source: FIXTURE, module: "uploadProbe.ts" },
    fixtureTables: { source: TABLES, module: "uploadProbeTables.ts" },
    deploymentEnv: { LOOPBACK_HARNESS_NONCE: nonce },
  },
  async ({ admin, client, guard, key, pid }) => {
    const context = { guard, key, pid };
    const run = randomBytes(4).toString("hex");
    const person = (name, org) => ({
      issuer: ISSUER,
      subject: `${name}_${run}`,
      tokenIdentifier: `${ISSUER}|${name}_${run}`,
      org_id: `${org}_${run}`,
    });
    const ids = {
      alice: person("alice", "org_a"),
      carol: person("carol", "org_a"),
      bob: person("bob", "org_b"),
    };
    const { fixtureVersion } = await admin.mutation("uploadProbe:seed", {
      nonce,
      members: Object.values(ids).map((id) => ({
        subject: id.subject,
        orgSubject: id.org_id,
      })),
    });
    const alice = client(ids.alice);
    const carol = client(ids.carol);
    const bob = client(ids.bob);
    const anonymous = new ConvexHttpClient(guard.url, {
      logger: false,
      fetch: guard.fetch,
    });

    const samples = [];
    const sample = async (label, identifier, call) => {
      const result = await measured(context, label, identifier, call);
      if (result.error) throw result.error;
      samples.push(result);
      return result.result;
    };
    const checks = {};
    const findings = {};
    const record = (name, observed, expected) => {
      checks[name] = { observed, expected, pass: observed === expected };
      return observed;
    };
    /** Plain POST to a backend-issued URL, never with credentials. */
    async function upload(uploadUrl, bytes, contentType = "application/pdf") {
      const target = new URL(uploadUrl);
      assert.equal(target.origin, guard.url, "UPLOAD_URL_OUTSIDE_OWNED_ORIGIN");
      const started = performance.now();
      const response = await guard.plainFetch(uploadUrl, {
        method: "POST",
        headers: { "Content-Type": contentType },
        body: bytes,
      });
      const text = await response.text();
      return {
        status: response.status,
        storageId: response.ok ? JSON.parse(text).storageId : null,
        ms: Number((performance.now() - started).toFixed(2)),
      };
    }

    // 1. Intent → platform upload URL → direct upload → verified claim.
    const pdf = syntheticPdf(1);
    const digest = sha(pdf);
    const begun = await sample("beginUpload", "uploadProbe:beginUpload", () =>
      alice.mutation("uploadProbe:beginUpload", {
        nonce,
        sha256: digest,
        size: pdf.length,
      }),
    );
    assert.equal(begun.ok, true, JSON.stringify(begun));
    const uploadUrl = new URL(begun.uploadUrl);
    const urlShape = {
      origin:
        uploadUrl.origin === guard.url ? "owned loopback origin" : "other",
      path: uploadUrl.pathname,
      queryParameters: [...uploadUrl.searchParams.keys()],
      tokenLength: uploadUrl.searchParams.get("token")?.length ?? 0,
    };
    const first = await upload(begun.uploadUrl, pdf);
    record("upload accepted", first.status, 200);
    const reuse = await upload(begun.uploadUrl, syntheticPdf(2));
    findings.uploadUrlSingleUse = {
      observed:
        reuse.status === 200 ? "no: a second POST stored another blob" : "yes",
      consequence:
        "The upload URL is a bearer capability until it expires; the claim must consume the intent and unclaimed blobs must be swept.",
    };
    const tampered = new URL(begun.uploadUrl);
    tampered.searchParams.set(
      "token",
      `${tampered.searchParams.get("token").slice(0, -4)}AAAA`,
    );
    record(
      "tampered upload token",
      (await upload(tampered.href, pdf)).status === 200
        ? "accepted"
        : "refused",
      "refused",
    );
    const attached = await sample("attach", "uploadProbe:attach", () =>
      alice.mutation("uploadProbe:attach", {
        nonce,
        intentId: begun.intentId,
        storageId: first.storageId,
      }),
    );
    record("owner attach", attached.ok, true);
    findings.platformSha256Format = attached.platformSha256Format;

    // 2. Forged, reused and mismatched storage IDs.
    const attachAs = (actor, intentId, storageId) =>
      actor.mutation("uploadProbe:attach", { nonce, intentId, storageId });
    const begin = async (actor, bytes) =>
      actor.mutation("uploadProbe:beginUpload", {
        nonce,
        sha256: sha(bytes),
        size: bytes.length,
      });
    const second = await begin(alice, pdf);
    record(
      "same storage ID claimed again",
      (await attachAs(alice, second.intentId, first.storageId)).code,
      "STORAGE_ALREADY_CLAIMED",
    );
    const bobIntent = await begin(bob, pdf);
    record(
      "other tenant claims known storage ID",
      (await attachAs(bob, bobIntent.intentId, first.storageId)).code,
      "STORAGE_ALREADY_CLAIMED",
    );
    record(
      "consumed intent reused",
      (await attachAs(alice, begun.intentId, first.storageId)).code,
      "INTENT_CONSUMED",
    );
    record(
      "another actor's intent",
      (await attachAs(carol, second.intentId, first.storageId)).code,
      "INTENT_NOT_FOUND",
    );
    // The platform URL does not bind size or type: a different blob uploads
    // fine, and only the claim's hash/size check stops it.
    const wrong = await begin(alice, pdf);
    const wrongBlob = await upload(
      wrong.uploadUrl,
      syntheticPdf(3, 300 * 1024),
      "text/plain",
    );
    record(
      "upload URL enforces size/type",
      wrongBlob.status === 200 ? "no" : "yes",
      "no",
    );
    record(
      "mismatched blob claimed",
      (await attachAs(alice, wrong.intentId, wrongBlob.storageId)).code,
      "SIZE_MISMATCH",
    );
    const sameSize = await begin(alice, pdf);
    const sameSizeBlob = await upload(sameSize.uploadUrl, syntheticPdf(4));
    record(
      "same-size, different-hash blob claimed",
      (await attachAs(alice, sameSize.intentId, sameSizeBlob.storageId)).code,
      "HASH_MISMATCH",
    );
    // An unclaimed blob that predates the claimant's intent.
    const late = await begin(bob, syntheticPdf(4));
    record(
      "unclaimed blob older than intent",
      (await attachAs(bob, late.intentId, sameSizeBlob.storageId)).code,
      "STORAGE_PREDATES_INTENT",
    );
    let forged;
    try {
      forged = (await attachAs(alice, sameSize.intentId, "not-a-storage-id"))
        .code;
    } catch {
      forged = "rejected by argument validation";
    }
    record(
      "syntactically forged storage ID",
      forged,
      "rejected by argument validation",
    );

    // 3. Server-only, tenant-bound read with re-verification.
    const read = await sample("readDocument", "uploadProbe:readDocument", () =>
      alice.action("uploadProbe:readDocument", {
        nonce,
        documentId: attached.documentId,
      }),
    );
    record(
      "owner read bytes match",
      read.ok && sha(Buffer.from(read.bytes)) === digest,
      true,
    );
    const readAs = (actor) =>
      actor.action("uploadProbe:readDocument", {
        nonce,
        documentId: attached.documentId,
      });
    record(
      "same-tenant non-owner read",
      (await readAs(carol)).code,
      "NOT_FOUND",
    );
    record("other-tenant read", (await readAs(bob)).code, "NOT_FOUND");
    record("unauthenticated read", (await readAs(anonymous)).code, "NOT_FOUND");
    record(
      "read result carries no URL",
      JSON.stringify(Object.keys(read).sort()),
      JSON.stringify(["bytes", "ok"]),
    );
    const naked = await admin.query("uploadProbe:nakedUrl", {
      nonce,
      storageId: first.storageId,
    });
    const nakedResponse = await guard.plainFetch(naked);
    record(
      "platform getUrl readable without any credential",
      nakedResponse.status === 200 &&
        sha(Buffer.from(await nakedResponse.arrayBuffer())) === digest,
      true,
    );
    // Re-verification refuses when the record no longer matches the bytes.
    const integrity = await begin(alice, syntheticPdf(5));
    const integrityBlob = await upload(integrity.uploadUrl, syntheticPdf(5));
    const integrityDoc = await attachAs(
      alice,
      integrity.intentId,
      integrityBlob.storageId,
    );
    await admin.mutation("uploadProbe:corruptRecordedHash", {
      nonce,
      documentId: integrityDoc.documentId,
    });
    record(
      "read after recorded hash diverges",
      (
        await alice.action("uploadProbe:readDocument", {
          nonce,
          documentId: integrityDoc.documentId,
        })
      ).code,
      "INTEGRITY_FAILED",
    );

    // 4. Comparison: same bytes as in-database chunk documents.
    const documentKey = `chunked_${run}`;
    await sample("storeChunked", "uploadProbe:storeChunked", () =>
      alice.mutation("uploadProbe:storeChunked", {
        nonce,
        documentKey,
        base64: pdf.toString("base64"),
        chunkChars: CHUNK_CHARS,
      }),
    );
    const chunkRead = await sample(
      "readChunked",
      "uploadProbe:readChunked",
      () =>
        alice.query("uploadProbe:readChunked", {
          nonce,
          documentKey,
          sha256: digest,
        }),
    );
    record("chunked read verifies", chunkRead.ok, true);
    record(
      "chunked other-tenant read",
      (
        await bob.query("uploadProbe:readChunked", {
          nonce,
          documentKey,
          sha256: digest,
        })
      ).code,
      "NOT_FOUND",
    );

    // 5. Cleanup: owner delete, unclaimed sweep, nothing left.
    await sample("deleteDocument", "uploadProbe:deleteDocument", () =>
      alice.mutation("uploadProbe:deleteDocument", {
        nonce,
        documentId: attached.documentId,
      }),
    );
    record(
      "naked URL after delete",
      (await guard.plainFetch(naked)).status === 200 ? "readable" : "gone",
      "gone",
    );
    record("read after delete", (await readAs(alice)).code, "NOT_FOUND");
    await alice.mutation("uploadProbe:deleteDocument", {
      nonce,
      documentId: integrityDoc.documentId,
    });
    await alice.mutation("uploadProbe:deleteChunked", { nonce, documentKey });
    const swept = await admin.mutation("uploadProbe:sweepUnclaimed", {
      nonce,
      olderThanMs: 0,
    });
    const left = await admin.query("uploadProbe:inventory", { nonce });
    record(
      "unclaimed blobs swept",
      swept.deleted,
      2 + (reuse.status === 200 ? 1 : 0),
    );
    record(
      "storage/documents/chunks left",
      JSON.stringify(left, Object.keys(left).sort()),
      JSON.stringify({ chunks: 0, documents: 0, storage: 0 }),
    );

    const rows = await executionRows(context, samples);
    const failed = Object.entries(checks).filter(([, check]) => !check.pass);
    console.log(
      JSON.stringify(
        {
          status: failed.length ? "checks-failed" : "passed",
          backend: BACKEND_VERSION,
          fixtureVersion,
          fixtureSha256: sha(readFileSync(FIXTURE)),
          tablesSha256: sha(readFileSync(TABLES)),
          syntheticPdfBytes: PDF_BYTES,
          uploadUrlShape: urlShape,
          httpUploadMs: { first: first.ms },
          checks,
          findings,
          sources: METRIC_SOURCES,
          unavailable: {
            ...UNAVAILABLE,
            uploadUrlExpiry:
              "Not measured: waiting out the platform's upload-token lifetime is outside this run; treat the URL as a reusable bearer capability for its whole, unmeasured lifetime.",
            uploadHttpUsage:
              "Upload POSTs are HTTP storage requests, not function executions, so no usageStats row exists for them.",
          },
          rows,
          note: "Synthetic identities and synthetic PDF-shaped bytes only; owned loopback backend; sequential single samples.",
        },
        null,
        2,
      ),
    );
    if (failed.length) process.exitCode = 1;
  },
);
