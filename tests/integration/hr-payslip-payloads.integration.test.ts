import { payslipPdf } from "../fixtures/payslip-pdf";
/**
 * Payslip metadata/payload split: statement listing, predecessor and version
 * checks never read original PDF bytes; publication reads only its own
 * batch's payloads; the legacy inline-bytes migration is bounded, resumable,
 * idempotent and verified by hash.
 */
import type { GenericMutationCtx } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { api } from "../../convex/_generated/api";
import * as payslips from "../../convex/hr/payslips";
import {
  MAX_PDF_BYTES,
  PAYSLIP_CSV_HEADER,
  pdfHash,
} from "../../convex/model/hr/payslip";
import { POLICY_PRESET, thailandDefaults } from "../../convex/model/hr/policy";
import type { DataModel } from "../../convex/schema";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import { meteredCall } from "../fixtures/hr-read-meter";

type Handler = {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
};
type Outcome = {
  ok: boolean;
  value?: Record<string, unknown> & {
    written?: boolean;
    error?: { code: string };
    items?: unknown[];
  };
};
type Identity = {
  subject: string;
  org_id: string;
  sid?: string;
  iat?: number;
  fva?: number[];
};

const now = Date.UTC(2026, 9, 12, 3);
const ADMIN: Identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const TENANT_B: Identity = {
  subject: "user_fixture_a",
  org_id: "org_fixture_b",
};
const fresh = (identity = ADMIN): Identity => ({
  ...identity,
  sid: "session_fresh",
  iat: Math.floor(Date.now() / 1000),
  fva: [0, -1],
});
let sequence = 0;
const rid = () => `payslip-payload-test-${++sequence}`;

async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  identity = ADMIN,
) {
  return (await world.t
    .withIdentity(identity)
    .run((ctx) =>
      (fn as Handler)._handler(ctx as GenericMutationCtx<DataModel>, args),
    )) as Outcome;
}
function value(outcome: Outcome) {
  expect(outcome.ok, JSON.stringify(outcome).slice(0, 400)).toBe(true);
  return outcome.value!;
}
function written(outcome: Outcome) {
  const result = value(outcome);
  expect(result.written, JSON.stringify(result).slice(0, 400)).toBe(true);
  return result;
}

/** A valid PDF of exactly `size` bytes whose content varies by `label`. */
const pdfCache = new Map<
  string,
  { text: string; base64: string; hashPromise?: Promise<string> }
>();
function pdf(label: string, size = MAX_PDF_BYTES) {
  const key = `${label}\0${size}`;
  let entry = pdfCache.get(key);
  if (!entry) {
    const text = payslipPdf(label, size);
    entry = { text, base64: btoa(text) };
    pdfCache.set(key, entry);
  }
  return entry;
}
function cachedPdfHash(entry: {
  text: string;
  base64: string;
  hashPromise?: Promise<string>;
}) {
  entry.hashPromise ??= pdfHash(new TextEncoder().encode(entry.text));
  return entry.hashPromise;
}

async function fixture(transactionLimits = false) {
  const world = await createConvexTenantWorld(
    {
      "../convex/hr/payslips.ts": () => import("../../convex/hr/payslips"),
    },
    { transactionLimits },
  );
  const auth = await seedConvexAuthorization(world, {
    roleA: "HR_ADMIN",
    roleB: "HR_ADMIN",
  });
  const ids = await world.t.run(async (ctx) => {
    for (const membership of [
      auth.identities.membershipA,
      auth.identities.membershipB,
    ])
      await ctx.db.patch("memberships", membership, { scopeMode: "ORG_WIDE" });
    const employee = (
      orgId: Id<"organizations">,
      warehouseId: Id<"warehouses">,
      code: string,
      userId?: Id<"users">,
    ) =>
      ctx.db.insert("hrEmployees", {
        orgId,
        warehouseId,
        code,
        displayName: code,
        ...(userId ? { userId } : {}),
        employmentStartDate: "2020-01-01",
        status: "ACTIVE",
        version: 1,
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
    const e1 = await employee(
      world.orgA,
      world.warehouses.alphaA,
      "E1",
      world.userA,
    );
    const e2 = await employee(world.orgA, world.warehouses.alphaA, "E2");
    const b1 = await employee(
      world.orgB,
      world.warehouses.alphaB,
      "E1",
      world.userA,
    );
    for (const orgId of [world.orgA, world.orgB])
      await ctx.db.insert("hrPolicyVersions", {
        orgId,
        capability: "PAYSLIPS",
        config: { ...thailandDefaults(), requireFileHash: true },
        effectiveDate: "2026-10-01",
        version: 1,
        draftVersion: 1,
        preset: POLICY_PRESET,
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
        activatedAt: now,
        activatedByUserId: world.userA,
      });
    return { e1, e2, b1 };
  });
  return { world, ...ids };
}

async function stageArgs(codes: readonly string[], label: string) {
  const documents = await Promise.all(
    codes.map(async (code) => {
      const file = pdf(`${label}:${code}`);
      return {
        employeeCode: code,
        base64: file.base64,
        expectedHash: await cachedPdfHash(file),
      };
    }),
  );
  return {
    requestId: rid(),
    from: "2026-10-01",
    to: "2026-10-31",
    sourceName: `${label}.csv`,
    csv: [
      PAYSLIP_CSV_HEADER,
      ...codes.map(
        (code) =>
          `${code},2026-10-01,2026-10-31,2026-10-30,30000.00,0,30000.00`,
      ),
    ].join("\n"),
    sourceConfirmed: true,
    documents,
  };
}

async function stageAndPublish(
  world: ConvexTenantWorld,
  label: string,
  codes: readonly string[] = ["E1"],
  identity = ADMIN,
) {
  const staged = written(
    await call(world, payslips.stage, await stageArgs(codes, label), identity),
  );
  written(
    await call(
      world,
      payslips.publish,
      {
        requestId: rid(),
        importId: staged.documentId,
        replacementConfirmed: true,
      },
      identity,
    ),
  );
  return staged.documentId as Id<"hrPayslipImports">;
}

const latestRow = (world: ConvexTenantWorld, employeeId: Id<"hrEmployees">) =>
  world.t.run(async (ctx) => {
    const rows = await ctx.db
      .query("hrPayslipRows")
      .withIndex("by_orgId_employeeId_from", (q) =>
        q.eq("orgId", world.orgA).eq("employeeId", employeeId),
      )
      .collect();
    return rows.sort((a, b) => b.version - a.version)[0]!;
  });

async function download(
  world: ConvexTenantWorld,
  rowId: string,
  identity = fresh(),
) {
  const ticket = value(
    await call(world, payslips.ticket, { requestId: rid(), rowId }, identity),
  );
  if (!ticket.written) return ticket;
  return value(
    await call(
      world,
      payslips.document,
      { requestId: rid(), ticketId: ticket.documentId },
      identity,
    ),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.stubEnv("HR_PAYSLIP_PRIVATE_STORAGE_ENABLED", "true");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const VERSIONS = 30;
it("pads the PDF fixture to the requested byte length across decimal boundaries", () => {
  const minimum = payslipPdf("x").length;
  expect(() => payslipPdf("x", minimum - 1)).toThrow(RangeError);
  expect(Buffer.byteLength(payslipPdf("x", minimum))).toBe(minimum);
  for (const boundary of [643, 1_183, 1_546]) {
    for (let size = boundary - 2; size <= boundary + 2; size++) {
      expect(Buffer.byteLength(payslipPdf("x", size))).toBe(size);
    }
  }
});

const PAYLOAD_BYTES = Math.ceil(MAX_PDF_BYTES / 3) * 4;

describe("payslip metadata never carries original bytes", () => {
  it("keeps near-max PDF versions out of listing, version and predecessor reads", async () => {
    const { world, e1 } = await fixture();
    for (let index = 1; index <= VERSIONS; index += 1)
      await stageAndPublish(world, `v${index}`);
    const latest = await latestRow(world, e1);
    expect(latest.version).toBe(VERSIONS);
    expect(latest).not.toHaveProperty("sourceBase64");
    // Every version keeps its own immutable, hash-verified original.
    const payloads = await world.t.run((ctx) =>
      ctx.db.query("hrPayslipPayloads").collect(),
    );
    expect(payloads).toHaveLength(VERSIONS);
    expect(new Set(payloads.map((row) => row.sourceHash)).size).toBe(VERSIONS);
    expect(payloads.every((row) => row.byteLength === MAX_PDF_BYTES)).toBe(
      true,
    );

    // Employee listing and deep-link metadata read rows only.
    for (const [fn, args] of [
      [payslips.list, {}],
      [payslips.metadata, { rowId: latest._id }],
      [payslips.imports, {}],
    ] as const) {
      const { meter } = await meteredCall(world, fn, args, ADMIN);
      expect(meter.bytes.hrPayslipPayloads ?? 0).toBe(0);
      // 30 metadata rows stay far below one inline PDF.
      expect(meter.bytes.hrPayslipRows ?? 0).toBeLessThan(PAYLOAD_BYTES / 8);
    }

    // Staging the next version checks every predecessor by metadata alone.
    const stage = await meteredCall<Outcome>(
      world,
      payslips.stage,
      await stageArgs(["E1"], "next"),
      ADMIN,
    );
    expect(value(stage.outcome).written).toBe(true);
    expect(stage.meter.bytes.hrPayslipPayloads ?? 0).toBe(0);
    expect(stage.meter.bytes.hrPayslipRows ?? 0).toBeLessThan(
      PAYLOAD_BYTES / 8,
    );

    // Publication re-verifies only its own batch's single payload.
    const publish = await meteredCall<Outcome>(
      world,
      payslips.publish,
      {
        requestId: rid(),
        importId: value(stage.outcome).documentId,
        replacementConfirmed: true,
      },
      ADMIN,
    );
    expect(value(publish.outcome).written).toBe(true);
    expect(publish.meter.bytes.hrPayslipPayloads).toBeGreaterThan(
      PAYLOAD_BYTES,
    );
    expect(publish.meter.bytes.hrPayslipPayloads).toBeLessThan(
      2 * PAYLOAD_BYTES,
    );
    expect(publish.meter.bytes.hrPayslipRows ?? 0).toBeLessThan(
      PAYLOAD_BYTES / 8,
    );

    // The private document still returns the exact original.
    const newest = await latestRow(world, e1);
    expect(newest.version).toBe(VERSIONS + 1);
    const document = await download(world, newest._id);
    expect(document).toMatchObject({
      written: true,
      sha256: newest.sourceHash,
    });
    expect(document.base64).toBe(pdf("next:E1").base64);
  }, 60_000);

  it("refuses a payload that belongs to another statement or tenant", async () => {
    const { world, e1, e2 } = await fixture();
    await stageAndPublish(world, "pair", ["E1", "E2"]);
    await stageAndPublish(world, "tenant-b", ["E1"], TENANT_B);
    const own = await latestRow(world, e1);
    const other = await latestRow(world, e2);
    const foreign = await world.t.run(
      async (ctx) =>
        (await ctx.db
          .query("hrPayslipPayloads")
          .filter((q) => q.eq(q.field("orgId"), world.orgB))
          .first())!,
    );
    // Each payload is tenant-owned like its statement.
    const pairPayloads = await world.t.run((ctx) =>
      ctx.db
        .query("hrPayslipPayloads")
        .filter((q) => q.eq(q.field("orgId"), world.orgA))
        .collect(),
    );
    expect(pairPayloads).toHaveLength(2);

    for (const payloadId of [other.payloadId!, foreign._id]) {
      await world.t.run((ctx) =>
        ctx.db.patch("hrPayslipRows", own._id, { payloadId }),
      );
      const refused = await download(world, own._id);
      expect(refused).toMatchObject({ written: false });
      // A cross-tenant ID is not even readable through the tenant store.
      expect((refused.error as { code: string }).code).toMatch(
        /PAYSLIP_SOURCE_INTEGRITY_FAILED|NOT_FOUND|TENANT/,
      );
    }
    await world.t.run((ctx) =>
      ctx.db.patch("hrPayslipRows", own._id, { payloadId: own.payloadId }),
    );
    expect(await download(world, own._id)).toMatchObject({ written: true });
  });
});

describe("legacy inline payload migration", () => {
  it.each([false, true])(
    "pages and migrates maximum-size legacy PDFs within transaction limits (maximum CSV: %s)",
    async (maximumCsv) => {
      const { world } = await fixture(true);
      const codes = Array.from({ length: 8 }, (_, i) => `E${i + 1}`);
      await world.t.run(async (ctx) => {
        for (const code of codes.slice(2))
          await ctx.db.insert("hrEmployees", {
            orgId: world.orgA,
            warehouseId: world.warehouses.alphaA,
            code,
            displayName: code,
            employmentStartDate: "2020-01-01",
            status: "ACTIVE",
            version: 1,
            createdAt: 1,
            updatedAt: 1,
            createdByUserId: world.userA,
            updatedByUserId: world.userA,
          });
      });
      const actor = world.t.withIdentity(ADMIN);
      const importIds: Id<"hrPayslipImports">[] = [];
      for (let i = 0; i < 6; i++) {
        const args = await stageArgs(codes, `large-${i}`);
        // Three-byte whitespace exercises the maximum retained CSV length while
        // remaining a valid source after the parser's normal trim operation.
        if (maximumCsv) args.csv += "\u3000".repeat(100_000 - args.csv.length);
        const staged = await actor.mutation(api.hr.payslips.stage, args);
        expect(staged.ok && staged.value.written).toBe(true);
        if (!staged.ok || !staged.value.written)
          throw new Error("Staging refused");
        const importId = staged.value.documentId as Id<"hrPayslipImports">;
        const published = await actor.mutation(api.hr.payslips.publish, {
          requestId: rid(),
          importId,
          replacementConfirmed: true,
        });
        expect(published.ok && published.value.written).toBe(true);
        importIds.push(importId);
      }

      // Exercise real staging/publication above, then model pre-migration rows.
      // Convert one import per transaction so fixture writes obey the same limits.
      for (const importId of importIds)
        await world.t.run(async (ctx) => {
          const rows = await ctx.db
            .query("hrPayslipRows")
            .withIndex("by_orgId_importId", (q) =>
              q.eq("orgId", world.orgA).eq("importId", importId),
            )
            .collect();
          for (const row of rows) {
            const payload = (await ctx.db.get(row.payloadId!))!;
            await ctx.db.patch(row._id, {
              sourceBase64: payload.sourceBase64,
              payloadId: undefined,
            });
            await ctx.db.delete(payload._id);
          }
        });

      const seen: string[] = [];
      let cursor: string | undefined;
      for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
        const outcome = await actor.query(
          api.hr.payslips.imports,
          cursor ? { cursor } : {},
        );
        expect(outcome.ok).toBe(true);
        if (!outcome.ok || !outcome.value.ok)
          throw new Error("Imports refused");
        seen.push(...outcome.value.items.map((batch) => batch.id));
        if (outcome.value.isDone) break;
        expect(outcome.value.continueCursor).not.toBe(cursor);
        cursor = outcome.value.continueCursor;
      }
      expect(new Set(seen)).toEqual(new Set(importIds));
      expect(seen).toHaveLength(importIds.length);
    },
    60_000,
  );
});
