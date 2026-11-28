/**
 * Staged site-sized payslip imports (UX-037) with organization line items
 * (UX-171). Synthetic employees, amounts and PDFs only.
 */
import type { GenericMutationCtx } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as payslips from "../../convex/hr/payslips";
import * as staging from "../../convex/hr/payslipStaging";
import type { DataModel } from "../../convex/schema";
import {
  PAYSLIP_CSV_HEADER,
  PAYSLIP_LINE_ITEMS_HEADER,
  pdfHash,
} from "../../convex/model/hr/payslip";
import { POLICY_PRESET, thailandDefaults } from "../../convex/model/hr/policy";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

type Runtime = {
  _handler: (
    ctx: GenericMutationCtx<DataModel>,
    args: unknown,
  ) => Promise<unknown>;
};
type Value = Record<string, unknown> & {
  written?: boolean;
  error?: { code: string; field?: string };
};
type Outcome = { ok: boolean; value?: Value };
type Identity = {
  subject: string;
  org_id: string;
  sid?: string;
  iat?: number;
  fva?: number[];
};
const now = Date.UTC(2026, 9, 12, 3);
const ADMIN: Identity = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const OTHER: Identity = {
  subject: "user_payslip_other",
  org_id: "org_fixture_a",
};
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
const rid = () => `payslip-staging-test-${++sequence}`;
const ROWS = 120;
const code = (index: number) => `E${String(index + 1).padStart(3, "0")}`;

async function call(
  world: ConvexTenantWorld,
  fn: unknown,
  args: unknown,
  identity = ADMIN,
) {
  return (await world.t
    .withIdentity(identity)
    .run((ctx) =>
      (fn as Runtime)._handler(ctx as GenericMutationCtx<DataModel>, args),
    )) as Outcome;
}
function result(outcome: Outcome) {
  expect(outcome.ok, JSON.stringify(outcome)).toBe(true);
  return outcome.value!;
}
function written(outcome: Outcome) {
  const value = result(outcome);
  expect(value, JSON.stringify(value)).toMatchObject({ written: true });
  return value;
}
function refused(outcome: Outcome, code: string) {
  expect(result(outcome)).toMatchObject({ written: false, error: { code } });
}

async function fixture() {
  const world = await createConvexTenantWorld();
  const auth = await seedConvexAuthorization(world, {
    roleA: "HR_ADMIN",
    roleB: "HR_ADMIN",
  });
  await world.t.run(async (ctx) => {
    await ctx.db.patch("memberships", auth.identities.membershipA, {
      scopeMode: "ORG_WIDE",
    });
    await ctx.db.patch("memberships", auth.identities.membershipB, {
      scopeMode: "ORG_WIDE",
    });
    const otherUser = await ctx.db.insert("users", {
      clerkUserId: OTHER.subject,
      displayName: "Other employee",
      status: "ACTIVE",
    });
    const membership = await ctx.db.insert("memberships", {
      orgId: world.orgA,
      userId: otherUser,
      clerkMembershipId: "payslip_staging_other",
      status: "ACTIVE",
      scopeMode: "ORG_WIDE",
      effectiveFrom: 0,
    });
    await ctx.db.insert("membershipRoles", {
      orgId: world.orgA,
      membershipId: membership,
      roleId: auth.rolesA.get("HR_EMPLOYEE")!,
      grantedAt: 0,
    });
    const employee = (
      orgId: typeof world.orgA,
      warehouseId: typeof world.warehouses.alphaA,
      employeeCode: string,
      userId?: typeof world.userA,
    ) =>
      ctx.db.insert("hrEmployees", {
        orgId,
        warehouseId,
        code: employeeCode,
        displayName: `Synthetic ${employeeCode}`,
        ...(userId ? { userId } : {}),
        employmentStartDate: "2020-01-01",
        status: "ACTIVE",
        version: 1,
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
    for (let index = 0; index < ROWS; index += 1)
      await employee(
        world.orgA,
        index % 2 ? world.warehouses.bravoA : world.warehouses.alphaA,
        code(index),
        index === 0 ? world.userA : index === 1 ? otherUser : undefined,
      );
    // Tenant B has an employee with a colliding code and its own policy.
    await employee(world.orgB, world.warehouses.alphaB, "E001", world.userA);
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
  });
  return world;
}

/** Realistic synthetic register: varied amounts, net = gross - deductions. */
async function register(count = ROWS, revision = 1) {
  const lines = [PAYSLIP_CSV_HEADER];
  const items = [PAYSLIP_LINE_ITEMS_HEADER];
  const files = new Map<string, string>();
  const documents = [];
  for (let index = 0; index < count; index += 1) {
    const salary = 15_000_00 + index * 137_25;
    const overtime = (index % 7) * 450_50;
    const fund = (index % 3) * 300_00 + revision;
    const other = index % 5 === 0 ? 125_75 : 0;
    const gross = salary + overtime;
    const deductions = fund + other;
    const baht = (satang: number) =>
      `${Math.floor(satang / 100)}.${String(satang % 100).padStart(2, "0")}`;
    lines.push(
      [
        code(index),
        "2026-10-01",
        "2026-10-31",
        "2026-10-30",
        baht(gross),
        baht(deductions),
        baht(gross - deductions),
      ].join(","),
    );
    // Labels are organization-supplied text; the system never names them.
    items.push(`${code(index)},earning,เงินเดือน,${baht(salary)}`);
    if (overtime)
      items.push(`${code(index)},earning,Overtime,${baht(overtime)}`);
    items.push(`${code(index)},deduction,Org fund A,${baht(fund)}`);
    if (other) items.push(`${code(index)},deduction,Org item B,${baht(other)}`);
    const text = `%PDF-1.7\nSynthetic statement ${code(index)} r${revision}\n%%EOF\n`;
    const bytes = new TextEncoder().encode(text);
    files.set(code(index), btoa(text));
    documents.push({
      employeeCode: code(index),
      expectedHash: await pdfHash(bytes),
      byteLength: bytes.length,
    });
  }
  return {
    source: {
      from: "2026-10-01",
      to: "2026-10-31",
      sourceName: `Synthetic register r${revision}.csv`,
      csv: lines.join("\n"),
      lineItemsCsv: items.join("\n"),
      documents,
    },
    files,
  };
}
const counts = (world: ConvexTenantWorld) =>
  world.t.run(async (ctx) => ({
    imports: (await ctx.db.query("hrPayslipImports").collect()).length,
    rows: (await ctx.db.query("hrPayslipRows").collect()).length,
    payloads: (await ctx.db.query("hrPayslipPayloads").collect()).length,
    idempotency: (await ctx.db.query("idempotencyRecords").collect()).length,
    audit: (await ctx.db.query("auditEvents").collect()).length,
  }));

async function attachAll(
  world: ConvexTenantWorld,
  importId: string,
  files: Map<string, string>,
) {
  let steps = 0;
  for (;;) {
    const progress = result(
      await call(world, staging.progress, { importId }),
    ) as unknown as {
      state: string;
      step: number;
      missing: { employeeCode: string }[];
    };
    if (progress.state !== "UPLOADING") return { progress, steps };
    const chunk = progress.missing.slice(0, staging.ATTACH_DOCUMENTS);
    written(
      await call(world, staging.attach, {
        requestId: rid(),
        importId,
        step: progress.step,
        documents: chunk.map(({ employeeCode }) => ({
          employeeCode,
          base64: files.get(employeeCode)!,
        })),
      }),
    );
    steps += 1;
  }
}
async function begun(world: ConvexTenantWorld, revision = 1) {
  const { source, files } = await register(ROWS, revision);
  const begin = written(
    await call(world, staging.begin, {
      requestId: rid(),
      sourceConfirmed: true,
      ...source,
    }),
  );
  return { importId: String(begin.documentId), files, source };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.stubEnv("HR_PAYSLIP_PRIVATE_STORAGE_ENABLED", "true");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("staged site-sized payslip imports", () => {
  it("dry-runs a 120-row source with line items and writes nothing", async () => {
    const world = await fixture();
    const { source } = await register();
    const before = await counts(world);
    const checked = result(await call(world, staging.check, source));
    expect(checked).toMatchObject({
      ok: true,
      rowCount: ROWS,
      excluded: 0,
      replacements: 0,
      lineItemRows: ROWS,
    });
    expect(await counts(world)).toEqual(before);
    // Each refusal names the first problem without writing anything.
    const mismatch = source.lineItemsCsv.replace(
      "E004,earning,เงินเดือน,15411.75",
      "E004,earning,เงินเดือน,15411.76",
    );
    expect(mismatch).not.toBe(source.lineItemsCsv);
    expect(
      result(
        await call(world, staging.check, { ...source, lineItemsCsv: mismatch }),
      ),
    ).toMatchObject({
      ok: false,
      code: "PAYSLIP_LINE_ITEMS_INVALID",
      field: "LINE_ITEMS_TOTAL_MISMATCH:E004",
    });
    expect(
      result(
        await call(world, staging.check, {
          ...source,
          documents: source.documents.slice(1),
        }),
      ),
    ).toMatchObject({ ok: false, code: "PAYSLIP_DOCUMENT_MAPPING_INVALID" });
    expect(
      result(
        await call(world, staging.check, {
          ...source,
          csv: `${source.csv}\nE999,2026-10-01,2026-10-31,2026-10-30,1.00,0.00,1.00`,
          documents: [
            ...source.documents,
            {
              employeeCode: "E999",
              expectedHash: "a".repeat(64),
              byteLength: 9,
            },
          ],
        }),
      ),
    ).toMatchObject({
      ok: false,
      code: "PAYSLIP_EMPLOYEE_UNKNOWN",
      field: "E999",
    });
    expect(await counts(world)).toEqual(before);
  });

  it("imports 120 rows in bounded resumable chunks and publishes them once", async () => {
    const world = await fixture();
    const { importId, files, source } = await begun(world);
    expect(await counts(world)).toMatchObject({
      imports: 1,
      rows: ROWS,
      payloads: 0,
    });
    // Nothing staged is visible to employees.
    expect(result(await call(world, payslips.list, {})).items).toEqual([]);
    refused(
      await call(world, staging.publish, {
        requestId: rid(),
        importId,
        replacementConfirmed: false,
      }),
      "PAYSLIP_BATCH_INCOMPLETE",
    );

    // Two chunks, then an interrupted client resends an answered chunk.
    const first = source.documents.slice(0, 8).map(({ employeeCode }) => ({
      employeeCode,
      base64: files.get(employeeCode)!,
    }));
    const firstArgs = { requestId: rid(), importId, step: 0, documents: first };
    expect(written(await call(world, staging.attach, firstArgs))).toMatchObject(
      { step: 1, attached: 8, accepted: 8 },
    );
    // Exact replay: same answer, nothing written again.
    expect(written(await call(world, staging.attach, firstArgs))).toMatchObject(
      { replayed: true, step: 1, attached: 8 },
    );
    // A new request for an old step is stale and changes nothing.
    refused(
      await call(world, staging.attach, { ...firstArgs, requestId: rid() }),
      "PAYSLIP_IMPORT_STEP_STALE",
    );
    // Re-sending verified PDFs at the current step is skipped, never copied.
    expect(
      written(
        await call(world, staging.attach, {
          requestId: rid(),
          importId,
          step: 1,
          documents: first.slice(0, 2),
        }),
      ),
    ).toMatchObject({ step: 2, attached: 8, accepted: 0, skipped: 2 });
    expect((await counts(world)).payloads).toBe(8);
    // Wrong bytes for a row are refused before any write in the chunk.
    refused(
      await call(world, staging.attach, {
        requestId: rid(),
        importId,
        step: 2,
        documents: [
          { employeeCode: "E009", base64: files.get("E009")! },
          { employeeCode: "E010", base64: files.get("E011")! },
        ],
      }),
      "PAYSLIP_HASH_MISMATCH",
    );
    expect((await counts(world)).payloads).toBe(8);

    const { progress, steps } = await attachAll(world, importId, files);
    expect(progress).toMatchObject({
      state: "READY",
      attached: ROWS,
      missing: [],
    });
    expect(steps).toBe(Math.ceil((ROWS - 8) / staging.ATTACH_DOCUMENTS));
    expect((await counts(world)).payloads).toBe(ROWS);
    expect(result(await call(world, payslips.list, {})).items).toEqual([]);

    // The original one-transaction publish refuses staged imports.
    refused(
      await call(world, payslips.publish, {
        requestId: rid(),
        importId,
        replacementConfirmed: false,
      }),
      "PAYSLIP_IMPORT_STAGED_FLOW",
    );
    const publishArgs = {
      requestId: rid(),
      importId,
      replacementConfirmed: false,
    };
    expect(
      written(await call(world, staging.publish, publishArgs)),
    ).toMatchObject({ status: "PUBLISHED", rowCount: ROWS });
    expect(
      written(await call(world, staging.publish, publishArgs)).replayed,
    ).toBe(true);
    refused(
      await call(world, staging.publish, { ...publishArgs, requestId: rid() }),
      "PAYSLIP_ALREADY_PUBLISHED",
    );
    const rows = await world.t.run((ctx) =>
      ctx.db.query("hrPayslipRows").collect(),
    );
    expect(new Set(rows.map((row) => row.publishedAt))).toEqual(new Set([now]));
    expect(rows.every((row) => row.version === 1)).toBe(true);
    expect(
      (await world.t.run((ctx) => ctx.db.query("hrNotifications").collect()))
        .length,
    ).toBe(ROWS);

    // Each linked employee sees exactly their own published slip.
    const own = result(await call(world, payslips.list, {})).items as {
      id: string;
    }[];
    const other = result(await call(world, payslips.list, {}, OTHER)).items as {
      id: string;
    }[];
    expect(own).toHaveLength(1);
    expect(other).toHaveLength(1);
    expect(own[0]!.id).not.toBe(other[0]!.id);
    expect(rows.find((row) => row._id === own[0]!.id)?.employeeCode).toBe(
      "E001",
    );
    expect(
      result(
        await call(world, payslips.metadata, { rowId: own[0]!.id }, OTHER),
      ),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("reveals organization line items only behind the audited reveal", async () => {
    const world = await fixture();
    const { importId, files } = await begun(world);
    await attachAll(world, importId, files);
    written(
      await call(world, staging.publish, {
        requestId: rid(),
        importId,
        replacementConfirmed: false,
      }),
    );
    const listed = result(await call(world, payslips.list, {}));
    expect(JSON.stringify(listed)).not.toMatch(/เงินเดือน|Org fund|lineItems/);
    const id = (listed.items as { id: string }[])[0]!.id;
    expect(
      JSON.stringify(
        result(await call(world, payslips.metadata, { rowId: id })),
      ),
    ).not.toMatch(/เงินเดือน|lineItems/);
    refused(
      await call(world, payslips.detail, { requestId: rid(), rowId: id }),
      "REVERIFICATION_REQUIRED",
    );
    const detail = written(
      await call(
        world,
        payslips.detail,
        { requestId: rid(), rowId: id },
        fresh(),
      ),
    );
    // E001 of revision 1: salary only; fund 0.01 plus a 125.75 item.
    expect(detail).toMatchObject({
      gross: 15_000_00,
      deductions: 125_76,
      net: 15_000_00 - 125_76,
      lineItems: [
        { kind: "EARNING", label: "เงินเดือน", amount: 15_000_00 },
        { kind: "DEDUCTION", label: "Org fund A", amount: 1 },
        { kind: "DEDUCTION", label: "Org item B", amount: 125_75 },
      ],
    });
    // Line items sum exactly to the published totals.
    const items = detail.lineItems as { kind: string; amount: number }[];
    const sum = (kind: string) =>
      items.filter((i) => i.kind === kind).reduce((s, i) => s + i.amount, 0);
    expect(sum("EARNING")).toBe(detail.gross);
    expect(sum("DEDUCTION")).toBe(detail.deductions);
  });

  it("versions a replacement import and refuses a stale parallel one", async () => {
    const world = await fixture();
    const v1 = await begun(world, 1);
    await attachAll(world, v1.importId, v1.files);
    written(
      await call(world, staging.publish, {
        requestId: rid(),
        importId: v1.importId,
        replacementConfirmed: false,
      }),
    );
    const v2 = await begun(world, 2);
    const v3 = await begun(world, 3);
    expect(
      result(
        await call(world, staging.check, (await register(ROWS, 4)).source),
      ),
    ).toMatchObject({ ok: true, replacements: ROWS });
    await attachAll(world, v2.importId, v2.files);
    await attachAll(world, v3.importId, v3.files);
    refused(
      await call(world, staging.publish, {
        requestId: rid(),
        importId: v2.importId,
        replacementConfirmed: false,
      }),
      "PAYSLIP_REPLACEMENT_CONFIRMATION_REQUIRED",
    );
    written(
      await call(world, staging.publish, {
        requestId: rid(),
        importId: v2.importId,
        replacementConfirmed: true,
      }),
    );
    refused(
      await call(world, staging.publish, {
        requestId: rid(),
        importId: v3.importId,
        replacementConfirmed: true,
      }),
      "PAYSLIP_PUBLICATION_STALE",
    );
    const rows = await world.t.run((ctx) =>
      ctx.db.query("hrPayslipRows").collect(),
    );
    const of = (importId: string) =>
      rows.filter((row) => row.importId === importId);
    // History stays: v1 rows remain published and point at their successor.
    expect(of(v1.importId).every((row) => row.version === 1)).toBe(true);
    expect(
      of(v1.importId).every(
        (row) => row.publishedAt === now && row.supersededById !== undefined,
      ),
    ).toBe(true);
    expect(of(v2.importId).every((row) => row.version === 2)).toBe(true);
    expect(of(v3.importId).every((row) => row.publishedAt === undefined)).toBe(
      true,
    );
    // The employee's list shows both versions, the current one unsuperseded.
    const listed = result(await call(world, payslips.list, {})).items as {
      version: number;
      superseded: boolean;
    }[];
    expect(
      listed.map((item) => [item.version, item.superseded]).sort(),
    ).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it("isolates staged imports between tenants", async () => {
    const world = await fixture();
    const { importId, files } = await begun(world);
    const before = await counts(world);
    expect(
      result(await call(world, staging.progress, { importId }, TENANT_B)),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(
      result(await call(world, staging.rows, { importId }, TENANT_B)),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
    refused(
      await call(
        world,
        staging.attach,
        {
          requestId: rid(),
          importId,
          step: 0,
          documents: [{ employeeCode: "E001", base64: files.get("E001")! }],
        },
        TENANT_B,
      ),
      "NOT_FOUND",
    );
    for (const fn of [staging.publish, staging.discard])
      refused(
        await call(
          world,
          fn,
          { requestId: rid(), importId, replacementConfirmed: true, step: 0 },
          TENANT_B,
        ),
        "NOT_FOUND",
      );
    // Tenant B's own E001 cannot satisfy tenant A's other codes.
    expect(
      result(
        await call(world, staging.check, (await register(2)).source, TENANT_B),
      ),
    ).toMatchObject({
      ok: false,
      code: "PAYSLIP_EMPLOYEE_UNKNOWN",
      field: "E002",
    });
    const after = await counts(world);
    expect(after.rows).toBe(before.rows);
    expect(after.payloads).toBe(before.payloads);
    expect(after.imports).toBe(before.imports);
  });

  it("discards unpublished staging in bounded steps and keeps published history", async () => {
    const world = await fixture();
    const kept = await begun(world, 1);
    await attachAll(world, kept.importId, kept.files);
    written(
      await call(world, staging.publish, {
        requestId: rid(),
        importId: kept.importId,
        replacementConfirmed: false,
      }),
    );
    const dropped = await begun(world, 2);
    // Attach a few PDFs, then abandon the import.
    const progress = result(
      await call(world, staging.progress, { importId: dropped.importId }),
    ) as unknown as { missing: { employeeCode: string }[] };
    written(
      await call(world, staging.attach, {
        requestId: rid(),
        importId: dropped.importId,
        step: 0,
        documents: progress.missing.slice(0, 8).map(({ employeeCode }) => ({
          employeeCode,
          base64: dropped.files.get(employeeCode)!,
        })),
      }),
    );
    let step = 1;
    let steps = 0;
    for (;;) {
      const out = written(
        await call(world, staging.discard, {
          requestId: rid(),
          importId: dropped.importId,
          step,
        }),
      );
      steps += 1;
      if (out.state === "DISCARDED") break;
      expect(out.state).toBe("DISCARDING");
      // A discarding import accepts no attachments or publish.
      refused(
        await call(world, staging.attach, {
          requestId: rid(),
          importId: dropped.importId,
          step: out.step,
          documents: [
            { employeeCode: "E120", base64: dropped.files.get("E120")! },
          ],
        }),
        "PAYSLIP_IMPORT_NOT_UPLOADING",
      );
      step = out.step as number;
    }
    expect(steps).toBe(Math.ceil(ROWS / staging.DISCARD_ROWS) + 1);
    expect(await counts(world)).toMatchObject({
      imports: 1,
      rows: ROWS,
      payloads: ROWS,
    });
    // Published history is never discarded.
    refused(
      await call(world, staging.discard, {
        requestId: rid(),
        importId: kept.importId,
        step: 0,
      }),
      "PAYSLIP_ALREADY_PUBLISHED",
    );
  });

  it("keeps rows of the original import path revealing totals with no line items", async () => {
    const world = await fixture();
    const text = "%PDF-1.7\nLegacy statement\n%%EOF\n";
    const staged = written(
      await call(world, payslips.stage, {
        requestId: rid(),
        from: "2026-10-01",
        to: "2026-10-31",
        sourceName: "Legacy.csv",
        csv: `${PAYSLIP_CSV_HEADER}\nE001,2026-10-01,2026-10-31,2026-10-30,100.00,1.00,99.00`,
        sourceConfirmed: true,
        documents: [
          {
            employeeCode: "E001",
            base64: btoa(text),
            expectedHash: await pdfHash(new TextEncoder().encode(text)),
          },
        ],
      }),
    );
    written(
      await call(world, payslips.publish, {
        requestId: rid(),
        importId: staged.documentId,
        replacementConfirmed: false,
      }),
    );
    const id = (
      result(await call(world, payslips.list, {})).items as { id: string }[]
    )[0]!.id;
    expect(
      written(
        await call(
          world,
          payslips.detail,
          { requestId: rid(), rowId: id },
          fresh(),
        ),
      ),
    ).toMatchObject({
      gross: 100_00,
      deductions: 1_00,
      net: 99_00,
      lineItems: [],
    });
    // Legacy imports are not staged imports.
    expect(
      result(
        await call(world, staging.progress, { importId: staged.documentId }),
      ),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
});

/** Per employee: one salary line, filler earnings of 0.00, one deduction. */
function thaiLineItems(
  source: Awaited<ReturnType<typeof register>>["source"],
  perEmployee: number,
  labelChars: number,
) {
  const label = (n: number) =>
    `${"ก".repeat(labelChars - String(n).length)}${n}`;
  const lines = [PAYSLIP_LINE_ITEMS_HEADER];
  for (const row of source.csv.split("\n").slice(1)) {
    const [code, , , , gross, deductions] = row.split(",");
    lines.push(`${code},earning,${label(0)},${gross}`);
    for (let n = 1; n < perEmployee - 1; n += 1)
      lines.push(`${code},earning,${label(n)},0.00`);
    lines.push(`${code},deduction,${label(perEmployee)},${deductions}`);
  }
  return lines.join("\n");
}
describe("stored byte budgets of organization line items", () => {
  it("refuses 120 × 40 Thai 80-character lines in both the dry run and begin, writing nothing", async () => {
    const world = await fixture();
    const { source } = await register();
    const lineItemsCsv = thaiLineItems(source, 40, 80);
    // Under the old 500,000-character check, but over 1 MiB in UTF-8.
    expect(lineItemsCsv.length).toBeLessThan(500_000);
    expect(new TextEncoder().encode(lineItemsCsv).length).toBeGreaterThan(
      1024 * 1024,
    );
    const before = await counts(world);
    expect(
      result(await call(world, staging.check, { ...source, lineItemsCsv })),
    ).toMatchObject({ ok: false, code: "PAYSLIP_SOURCE_TOO_LARGE" });
    refused(
      await call(world, staging.begin, {
        requestId: rid(),
        sourceConfirmed: true,
        ...source,
        lineItemsCsv,
      }),
      "PAYSLIP_SOURCE_TOO_LARGE",
    );
    const after = await counts(world);
    expect(after).toMatchObject({
      imports: before.imports,
      rows: before.rows,
      payloads: before.payloads,
      idempotency: before.idempotency,
    });
  });
  it("stores and reveals Thai labels exactly when the source fits its byte budget", async () => {
    const world = await fixture();
    const { source, files } = await register();
    // 120 × 10 lines of 80 Thai characters ≈ 300 KB of UTF-8.
    const lineItemsCsv = thaiLineItems(source, 10, 80);
    expect(
      result(await call(world, staging.check, { ...source, lineItemsCsv })),
    ).toMatchObject({ ok: true, lineItemRows: ROWS });
    const begin = written(
      await call(world, staging.begin, {
        requestId: rid(),
        sourceConfirmed: true,
        ...source,
        lineItemsCsv,
      }),
    );
    const importId = String(begin.documentId);
    await attachAll(world, importId, files);
    written(
      await call(world, staging.publish, {
        requestId: rid(),
        importId,
        replacementConfirmed: false,
      }),
    );
    const id = (
      result(await call(world, payslips.list, {})).items as { id: string }[]
    )[0]!.id;
    const detail = written(
      await call(
        world,
        payslips.detail,
        { requestId: rid(), rowId: id },
        fresh(),
      ),
    );
    const items = detail.lineItems as { label: string }[];
    expect(items).toHaveLength(10);
    expect(items[0]!.label).toBe(`${"ก".repeat(79)}0`);
  });
});

describe("staged import safety checks", () => {
  it("refuses a PDF whose size differs from the validated manifest", async () => {
    const world = await fixture();
    const { source, files } = await register(ROWS);
    const documents = source.documents.map((document) =>
      document.employeeCode === "E001"
        ? { ...document, byteLength: document.byteLength + 1 }
        : document,
    );
    const begin = written(
      await call(world, staging.begin, {
        requestId: rid(),
        sourceConfirmed: true,
        ...source,
        documents,
      }),
    );
    refused(
      await call(world, staging.attach, {
        requestId: rid(),
        importId: String(begin.documentId),
        step: 0,
        documents: [{ employeeCode: "E001", base64: files.get("E001")! }],
      }),
      "PAYSLIP_PDF_INVALID",
    );
    expect((await counts(world)).payloads).toBe(0);
  });
  it("refuses publication after an employee moved to another site", async () => {
    const world = await fixture();
    const { importId, files } = await begun(world);
    await attachAll(world, importId, files);
    await world.t.run(async (ctx) => {
      const employee = await ctx.db
        .query("hrEmployees")
        .filter((q) => q.eq(q.field("code"), "E001"))
        .first();
      await ctx.db.patch(employee!._id, {
        warehouseId: world.warehouses.charlieA,
      });
    });
    refused(
      await call(world, staging.publish, {
        requestId: rid(),
        importId,
        replacementConfirmed: true,
      }),
      "PAYSLIP_EMPLOYEE_CHANGED",
    );
    const rows = await world.t.run((ctx) =>
      ctx.db.query("hrPayslipRows").collect(),
    );
    expect(rows.every((row) => row.publishedAt === undefined)).toBe(true);
  });
  it("refuses to stage over a current statement that still holds inline PDF bytes", async () => {
    const world = await fixture();
    const v1 = await begun(world, 1);
    await attachAll(world, v1.importId, v1.files);
    written(
      await call(world, staging.publish, {
        requestId: rid(),
        importId: v1.importId,
        replacementConfirmed: false,
      }),
    );
    // Simulate a statement written before the payload split.
    await world.t.run(async (ctx) => {
      const row = await ctx.db
        .query("hrPayslipRows")
        .filter((q) => q.eq(q.field("employeeCode"), "E002"))
        .first();
      await ctx.db.patch(row!._id, { sourceBase64: v1.files.get("E002")! });
    });
    const { source } = await register(ROWS, 2);
    expect(result(await call(world, staging.check, source))).toMatchObject({
      ok: false,
      code: "PAYSLIP_SOURCE_MIGRATION_PENDING",
      field: "E002",
    });
  });
});
