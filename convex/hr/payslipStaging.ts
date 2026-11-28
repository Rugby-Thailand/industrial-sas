/**
 * Staged payslip imports of a whole site (UX-037), with optional
 * organization-supplied line items (UX-171).
 *
 *   check (read-only dry run)
 *   begin ──▶ STAGED/UPLOADING ──attach×n──▶ STAGED/READY ──publish──▶ PUBLISHED
 *                   │                             │
 *                   └────────── discard×n ────────┴──▶ removed (never published)
 *
 * `begin` validates the whole source the way `check` does (permission,
 * period, employees, site scope, duplicate codes, version limits, line-item
 * reconciliation) and writes the import plus every row as metadata only, each
 * bound to the SHA-256 the client computed for that employee's PDF. Nothing is
 * visible to employees: rows carry no `publishedAt`.
 *
 * Each `attach` writes at most `ATTACH_DOCUMENTS` PDFs (≤ 4 MiB encoded), so
 * PDF bytes never approach Convex's transaction budget. A step number makes
 * every chunk apply exactly once: a duplicate or late delivery names an older
 * step and changes nothing. A PDF is accepted only when its decoded bytes hash
 * to the row's bound hash; a row that already has its PDF is skipped, so
 * resuming after a lost answer is safe. The bytes become an immutable private
 * payload in the same transaction that links the row.
 *
 * `publish` is one transaction that reads row metadata only (never payload
 * bytes): it re-derives every row from the retained sources, checks each row
 * has its verified payload, the employee is unchanged and the predecessor is
 * still the current published version, then publishes the whole set at once.
 * A partial import is therefore never visible. Download still re-hashes the
 * payload at read time (`payslips:document`).
 *
 * `discard` deletes unpublished staging in bounded steps; published history
 * is never touched. See docs/operations/hr-payslip-staged-import.md.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { sha256Hex } from "../lib/idempotency";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { isIsoDate } from "../model/hr/calendar";
import {
  MAX_PDF_BYTES,
  MAX_STAGED_EXCLUSIONS,
  MAX_STAGED_IMPORT_ROWS,
  parsePayslipLineItems,
  pdfBytes,
  pdfHash,
  sameLineItems,
  selectPayslipSource,
  stagedSourceBudget,
  type PayslipLineItem,
} from "../model/hr/payslip";
import { deliverNotification } from "./notifications";
import { adminRow, capabilities, policyOf } from "./payslips";
import {
  fail,
  hrCommand,
  isRefusal,
  siteAllowed,
  siteScope,
  type Employee,
  type Refusal,
} from "./shared";

type Batch = Doc<"hrPayslipImports">;
type Statement = Doc<"hrPayslipRows">;
type Build = NonNullable<Batch["build"]>;
const ADMIN = HR_PERMISSION.adminManage;
/** PDFs one attach step writes (≤ 8 × 384 KiB, like the payload migration). */
export const ATTACH_DOCUMENTS = 8;
/** Encoded bytes one attach step accepts. */
export const ATTACH_ENCODED_BYTES = 4 * 1024 * 1024;
/** Staged rows (and their payloads) one discard step deletes. */
export const DISCARD_ROWS = 8;
/** Rows one review page returns. */
export const ROWS_PAGE = 50;
const HASH = /^[a-f0-9]{64}$/;

const sourceArgs = {
  from: v.string(),
  to: v.string(),
  sourceName: v.string(),
  csv: v.string(),
  lineItemsCsv: v.optional(v.string()),
  exclusions: v.optional(
    v.array(v.object({ rowNumber: v.number(), reason: v.string() })),
  ),
  /** One entry per included row: the PDF's hash and size, never its bytes. */
  documents: v.array(
    v.object({
      employeeCode: v.string(),
      expectedHash: v.string(),
      byteLength: v.number(),
    }),
  ),
};
type SourceArgs = {
  from: string;
  to: string;
  sourceName: string;
  csv: string;
  lineItemsCsv?: string;
  exclusions?: { rowNumber: number; reason: string }[];
  documents: {
    employeeCode: string;
    expectedHash: string;
    byteLength: number;
  }[];
};

const exclusionHash = (exclusions: Batch["exclusions"]) =>
  sha256Hex(
    JSON.stringify(
      (exclusions ?? []).map((row) => [
        row.rowNumber,
        row.employeeCode,
        row.reason,
      ]),
    ),
  );
/** Shown at most this long in a refusal field; the client re-derives rows. */
const errorList = (errors: readonly string[]) => errors.slice(0, 20).join(";");

/** Re-derive the canonical rows and line items of a source. */
function canonical(
  csv: string,
  exclusions: SourceArgs["exclusions"] | Batch["exclusions"],
  lineItemsCsv: string | undefined,
) {
  const parsed = selectPayslipSource(
    csv,
    exclusions ?? [],
    MAX_STAGED_IMPORT_ROWS,
    MAX_STAGED_EXCLUSIONS,
  );
  if (parsed.errors.length)
    return fail("PAYSLIP_CSV_INVALID", errorList(parsed.errors));
  let lineItems = new Map<string, PayslipLineItem[]>();
  if (lineItemsCsv !== undefined) {
    const lines = parsePayslipLineItems(
      lineItemsCsv,
      parsed.rows,
      new Set(parsed.exclusions.map((row) => row.employeeCode)),
    );
    if (lines.errors.length)
      return fail("PAYSLIP_LINE_ITEMS_INVALID", errorList(lines.errors));
    lineItems = lines.items;
  }
  return { ...parsed, lineItems };
}

/** The whole dry run; `begin` writes exactly what this accepts. */
async function validateSource(ctx: TenantFunctionContext, args: SourceArgs) {
  if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
    return fail("POLICY_ORG_SCOPE_REQUIRED");
  const policy = await policyOf(ctx);
  if (!policy) return fail("POLICY_NOT_ACTIVE");
  if (!capabilities()) return fail("PAYSLIP_CAPABILITY_UNAVAILABLE");
  if (!isIsoDate(args.from) || !isIsoDate(args.to) || args.from > args.to)
    return fail("PAYSLIP_PERIOD_INVALID");
  if (
    !args.sourceName.trim() ||
    args.sourceName.length > 120 ||
    args.documents.length > MAX_STAGED_IMPORT_ROWS
  )
    return fail("PAYSLIP_SOURCE_INVALID");
  // Stored UTF-8 bytes, not JS characters: Thai text is 3 bytes a character.
  const budget = stagedSourceBudget(args);
  if (budget) return fail(budget);
  const source = canonical(args.csv, args.exclusions, args.lineItemsCsv);
  if (isRefusal(source)) return source;
  const documents = new Map(
    args.documents.map((document) => [document.employeeCode, document]),
  );
  if (
    documents.size !== args.documents.length ||
    documents.size !== source.rows.length
  )
    return fail("PAYSLIP_DOCUMENT_MAPPING_INVALID");
  const scope = await siteScope(ctx);
  const rows = [];
  const totals = { gross: 0, deductions: 0, net: 0 };
  let replacements = 0;
  for (const row of source.rows) {
    if (row.from !== args.from || row.to !== args.to)
      return fail("PAYSLIP_PERIOD_MISMATCH", row.code);
    const document = documents.get(row.code);
    if (!document) return fail("PAYSLIP_DOCUMENT_MAPPING_INVALID", row.code);
    if (
      !HASH.test(document.expectedHash) ||
      !Number.isSafeInteger(document.byteLength) ||
      document.byteLength < 1 ||
      document.byteLength > MAX_PDF_BYTES
    )
      return fail("PAYSLIP_PDF_INVALID", row.code);
    const employee = await ctx.tenantDb
      .byIndex<Employee>("hrEmployees", "by_orgId_code", [
        { field: "code", value: row.code },
      ])
      .unique();
    if (!employee || !(await siteAllowed(ctx, scope, employee.warehouseId)))
      return fail("PAYSLIP_EMPLOYEE_UNKNOWN", row.code);
    const latest = await currentVersion(ctx, employee._id, args.from);
    if (latest === "PENDING")
      return fail("PAYSLIP_SOURCE_MIGRATION_PENDING", row.code);
    if (latest && latest.version >= 100)
      return fail("PAYSLIP_VERSION_LIMIT", row.code);
    if (latest) replacements += 1;
    totals.gross += row.gross;
    totals.deductions += row.deductions;
    totals.net += row.net;
    rows.push({
      source: row,
      employee,
      hash: document.expectedHash,
      byteLength: document.byteLength,
      predecessorId: latest?._id,
      lineItems: source.lineItems.get(row.code),
    });
  }
  return {
    policy,
    rows,
    exclusions: source.exclusions,
    totals,
    replacements,
    lineItemRows: source.lineItems.size,
  };
}

/**
 * The current published version of one employee and period, read as one
 * document (highest version first; staged rows are version 0) instead of the
 * whole history. "PENDING" for a legacy row still holding inline PDF bytes:
 * the staged path requires `payslipMigration:migrateInlinePayloads` first.
 */
async function currentVersion(
  ctx: TenantFunctionContext,
  employeeId: string,
  from: string,
): Promise<Statement | undefined | "PENDING"> {
  const [top] = await ctx.tenantDb
    .byIndex<Statement>("hrPayslipRows", "by_orgId_employeeId_from_version", [
      { field: "employeeId", value: employeeId },
      { field: "from", value: from },
    ])
    .take(1, "desc");
  if (!top || top.publishedAt === undefined) return undefined;
  return top.sourceBase64 !== undefined ? "PENDING" : top;
}

async function scopedBatch(ctx: TenantFunctionContext, importId: string) {
  if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
    return fail("POLICY_ORG_SCOPE_REQUIRED");
  const batch = await ctx.tenantDb.get<Batch>("hrPayslipImports", importId);
  return batch && batch.build ? (batch as Batch & { build: Build }) : null;
}

/** Where a staged import stands, as every staged command answers it. */
function progressOf(batch: Batch & { build: Build }) {
  return {
    status: batch.status,
    state: batch.build.state,
    step: batch.build.step,
    attached: batch.build.attached,
    rowCount: batch.rowCount,
  };
}

const rowsOf = (ctx: TenantFunctionContext, importId: string) =>
  ctx.tenantDb
    .byIndex<Statement>("hrPayslipRows", "by_orgId_importId", [
      { field: "importId", value: importId },
    ])
    // Complete read: refuses rather than truncates past the row limit.
    .all(MAX_STAGED_IMPORT_ROWS);

/** Read-only dry run of a full source: no write, no audit, no idempotency. */
export const check = queryWithOrg({
  args: sourceArgs,
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrPayslipImports" },
  handler: async (ctx, args) => {
    const checked = await validateSource(ctx, args);
    if (isRefusal(checked))
      return {
        ok: false as const,
        code: checked.error.code,
        ...(checked.error.field ? { field: checked.error.field } : {}),
      };
    return {
      ok: true as const,
      rowCount: checked.rows.length,
      excluded: checked.exclusions.length,
      replacements: checked.replacements,
      lineItemRows: checked.lineItemRows,
      totals: checked.totals,
    };
  },
});

export const begin = mutationWithOrg({
  args: {
    requestId: v.string(),
    sourceConfirmed: v.boolean(),
    ...sourceArgs,
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrPayslipImports" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.payslip.import.begin",
      requestId: args.requestId,
      payload: args,
      table: "hrPayslipImports",
      replay: async (id) => {
        const batch = await scopedBatch(ctx, id);
        if (isRefusal(batch)) return batch;
        return batch ? progressOf(batch) : fail("NOT_FOUND");
      },
      run: async () => {
        if (!args.sourceConfirmed)
          return fail(
            "PAYSLIP_SOURCE_CONFIRMATION_REQUIRED",
            "sourceConfirmed",
          );
        const checked = await validateSource(ctx, args);
        if (isRefusal(checked)) return checked;
        const sourceHash = await sha256Hex(args.csv);
        const build: Build = {
          state: "UPLOADING",
          step: 0,
          attached: 0,
          ...checked.totals,
          replacements: checked.replacements,
        };
        const id = (await ctx.tenantDb.insert("hrPayslipImports", {
          from: args.from,
          to: args.to,
          sourceName: args.sourceName.trim(),
          sourceCsv: args.csv,
          sourceHash,
          ...(args.lineItemsCsv === undefined
            ? {}
            : {
                lineItemsCsv: args.lineItemsCsv,
                lineItemsHash: await sha256Hex(args.lineItemsCsv),
              }),
          policyVersionId: checked.policy._id,
          status: "STAGED",
          rowCount: checked.rows.length,
          exclusions: checked.exclusions,
          inclusionHash: await exclusionHash(checked.exclusions),
          build,
          createdAt: Date.now(),
          createdByUserId: ctx.tenant.actor._id,
        })) as Id<"hrPayslipImports">;
        for (const row of checked.rows)
          await ctx.tenantDb.insert("hrPayslipRows", {
            importId: id,
            employeeId: row.employee._id,
            warehouseId: row.employee.warehouseId,
            employeeCode: row.employee.code,
            employeeName: row.employee.displayName,
            from: row.source.from,
            to: row.source.to,
            paymentDate: row.source.paymentDate,
            gross: row.source.gross,
            deductions: row.source.deductions,
            net: row.source.net,
            ...(row.lineItems ? { lineItems: row.lineItems } : {}),
            // The PDF arrives later and must match exactly this hash and size.
            sourceHash: row.hash,
            sourceByteLength: row.byteLength,
            version: 0,
            ...(row.predecessorId ? { predecessorId: row.predecessorId } : {}),
          });
        return {
          documentId: id,
          extra: {
            status: "STAGED",
            state: build.state,
            step: build.step,
            attached: 0,
            rowCount: checked.rows.length,
          },
          changes: [
            { field: "sourceHash", to: sourceHash },
            { field: "rowCount", to: String(checked.rows.length) },
            { field: "excludedRows", to: String(checked.exclusions.length) },
            { field: "lineItemRows", to: String(checked.lineItemRows) },
          ],
        };
      },
    }),
});

/** Progress and the employee codes still waiting for their PDF. */
export const progress = queryWithOrg({
  args: { importId: v.string() },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrPayslipImports" },
  handler: async (ctx, args) => {
    const batch = await scopedBatch(ctx, args.importId);
    if (isRefusal(batch)) return { ok: false as const, code: batch.error.code };
    if (!batch) return { ok: false as const, code: "NOT_FOUND" };
    const rows = await rowsOf(ctx, batch._id);
    return {
      ok: true as const,
      ...progressOf(batch),
      missing: rows
        .filter((row) => row.payloadId === undefined)
        .map((row) => ({
          employeeCode: row.employeeCode,
          hash: row.sourceHash,
        })),
    };
  },
});

/** One review page of a staged import's rows (admin amounts, no bytes). */
export const rows = queryWithOrg({
  args: { importId: v.string(), cursor: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrPayslipRows" },
  handler: async (ctx, args) => {
    if (ctx.tenant.membership.scopeMode !== "ORG_WIDE")
      return { ok: false as const, code: "POLICY_ORG_SCOPE_REQUIRED" };
    const batch = await ctx.tenantDb.get<Batch>(
      "hrPayslipImports",
      args.importId,
    );
    if (!batch) return { ok: false as const, code: "NOT_FOUND" };
    const page = await ctx.tenantDb
      .byIndex<Statement>("hrPayslipRows", "by_orgId_importId", [
        { field: "importId", value: batch._id },
      ])
      .page({ limit: ROWS_PAGE, cursor: args.cursor });
    return {
      ok: true as const,
      items: page.page.map(adminRow),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

export const attach = mutationWithOrg({
  args: {
    requestId: v.string(),
    importId: v.string(),
    step: v.number(),
    documents: v.array(
      v.object({ employeeCode: v.string(), base64: v.string() }),
    ),
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrPayslipImports" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.payslip.import.attach",
      requestId: args.requestId,
      payload: args,
      table: "hrPayslipImports",
      replay: async (id) => {
        const batch = await scopedBatch(ctx, id);
        if (isRefusal(batch)) return batch;
        return batch ? progressOf(batch) : fail("NOT_FOUND");
      },
      run: async () => {
        const batch = await scopedBatch(ctx, args.importId);
        if (isRefusal(batch)) return batch;
        if (!batch) return fail("NOT_FOUND");
        const policy = await policyOf(ctx);
        if (!policy) return fail("POLICY_NOT_ACTIVE");
        if (!capabilities()) return fail("PAYSLIP_CAPABILITY_UNAVAILABLE");
        if (batch.policyVersionId !== policy._id)
          return fail("PAYSLIP_POLICY_CHANGED");
        if (batch.status !== "STAGED" || batch.build.state !== "UPLOADING")
          return fail("PAYSLIP_IMPORT_NOT_UPLOADING");
        if (batch.build.step !== args.step)
          return fail("PAYSLIP_IMPORT_STEP_STALE", String(batch.build.step));
        if (
          !args.documents.length ||
          args.documents.length > ATTACH_DOCUMENTS ||
          new Set(args.documents.map((d) => d.employeeCode)).size !==
            args.documents.length ||
          args.documents.reduce((sum, d) => sum + d.base64.length, 0) >
            ATTACH_ENCODED_BYTES
        )
          return fail("PAYSLIP_SOURCE_INVALID");
        // Validate the whole chunk before any write; a refusal writes nothing.
        const accepted = [];
        let skipped = 0;
        for (const document of args.documents) {
          const row = await ctx.tenantDb
            .byIndex<Statement>(
              "hrPayslipRows",
              "by_orgId_importId_employeeCode",
              [
                { field: "importId", value: batch._id },
                { field: "employeeCode", value: document.employeeCode },
              ],
            )
            .unique();
          if (!row)
            return fail(
              "PAYSLIP_DOCUMENT_MAPPING_INVALID",
              document.employeeCode,
            );
          const bytes = pdfBytes(document.base64);
          if (!bytes) return fail("PAYSLIP_PDF_INVALID", document.employeeCode);
          if (
            row.sourceByteLength !== undefined &&
            bytes.length !== row.sourceByteLength
          )
            return fail("PAYSLIP_PDF_INVALID", document.employeeCode);
          if ((await pdfHash(bytes)) !== row.sourceHash)
            return fail("PAYSLIP_HASH_MISMATCH", document.employeeCode);
          // The same verified bytes again: an idempotent resume, not a copy.
          if (row.payloadId !== undefined) skipped += 1;
          else accepted.push({ row, document, byteLength: bytes.length });
        }
        for (const { row, document, byteLength } of accepted) {
          const payloadId = (await ctx.tenantDb.insert("hrPayslipPayloads", {
            importId: batch._id,
            employeeId: row.employeeId,
            sourceBase64: document.base64,
            sourceHash: row.sourceHash,
            byteLength,
            createdAt: Date.now(),
          })) as Id<"hrPayslipPayloads">;
          await ctx.tenantDb.patch("hrPayslipRows", row._id, { payloadId });
        }
        const attached = batch.build.attached + accepted.length;
        const build: Build = {
          ...batch.build,
          step: batch.build.step + 1,
          attached,
          state: attached === batch.rowCount ? "READY" : "UPLOADING",
        };
        await ctx.tenantDb.patch("hrPayslipImports", batch._id, { build });
        return {
          documentId: batch._id,
          extra: {
            ...progressOf({ ...batch, build }),
            accepted: accepted.length,
            skipped,
          },
          changes: [
            { field: "step", to: String(build.step) },
            { field: "attached", to: String(attached) },
          ],
        };
      },
    }),
});

/** Every check of the single publish, on row metadata only. */
async function publishable(
  ctx: TenantFunctionContext,
  batch: Batch & { build: Build },
  replacementConfirmed: boolean,
): Promise<Refusal | { row: Statement; latest: Statement | undefined }[]> {
  if (batch.build.state !== "READY" || batch.build.attached !== batch.rowCount)
    return fail("PAYSLIP_BATCH_INCOMPLETE");
  if (
    (await sha256Hex(batch.sourceCsv)) !== batch.sourceHash ||
    batch.inclusionHash !== (await exclusionHash(batch.exclusions)) ||
    (batch.lineItemsCsv === undefined) !==
      (batch.lineItemsHash === undefined) ||
    (batch.lineItemsCsv !== undefined &&
      (await sha256Hex(batch.lineItemsCsv)) !== batch.lineItemsHash)
  )
    return fail("PAYSLIP_SOURCE_INTEGRITY_FAILED");
  const source = canonical(
    batch.sourceCsv,
    batch.exclusions,
    batch.lineItemsCsv,
  );
  if (isRefusal(source)) return fail("PAYSLIP_SOURCE_INTEGRITY_FAILED");
  const rows = await rowsOf(ctx, batch._id);
  if (
    !rows.length ||
    rows.length !== batch.rowCount ||
    rows.length !== source.rows.length
  )
    return fail("PAYSLIP_BATCH_INCOMPLETE");
  const byCode = new Map(source.rows.map((row) => [row.code, row]));
  const checked = [];
  for (const row of rows) {
    const expected = byCode.get(row.employeeCode);
    if (
      !expected ||
      expected.from !== row.from ||
      expected.to !== row.to ||
      expected.paymentDate !== row.paymentDate ||
      expected.gross !== row.gross ||
      expected.deductions !== row.deductions ||
      expected.net !== row.net ||
      !sameLineItems(source.lineItems.get(row.employeeCode), row.lineItems)
    )
      return fail("PAYSLIP_SOURCE_INTEGRITY_FAILED", row.employeeCode);
    // Linked only by `attach`, after re-hashing the bytes in that same
    // transaction; payloads are immutable, so bytes are not re-read here.
    if (row.payloadId === undefined)
      return fail("PAYSLIP_BATCH_INCOMPLETE", row.employeeCode);
    const employee = await ctx.tenantDb.get<Employee>(
      "hrEmployees",
      row.employeeId,
    );
    // A code change or a transfer to another site since staging is refused:
    // the row's site decides who may see it.
    if (
      !employee ||
      employee.code !== row.employeeCode ||
      employee.warehouseId !== row.warehouseId
    )
      return fail("PAYSLIP_EMPLOYEE_CHANGED", row.employeeCode);
    let latest: Statement | undefined;
    if (row.predecessorId !== undefined) {
      // At most one published, unsuperseded version exists per employee and
      // period, so this is the latest exactly when it is still unsuperseded.
      const predecessor = await ctx.tenantDb.get<Statement>(
        "hrPayslipRows",
        row.predecessorId,
      );
      if (
        !predecessor ||
        predecessor.publishedAt === undefined ||
        predecessor.supersededById !== undefined
      )
        return fail("PAYSLIP_PUBLICATION_STALE", row.employeeCode);
      latest = predecessor;
    } else {
      const current = await currentVersion(ctx, row.employeeId, row.from);
      if (current !== undefined)
        return fail("PAYSLIP_PUBLICATION_STALE", row.employeeCode);
    }
    if (latest && !replacementConfirmed)
      return fail("PAYSLIP_REPLACEMENT_CONFIRMATION_REQUIRED");
    checked.push({ row, latest });
  }
  return checked;
}

export const publish = mutationWithOrg({
  args: {
    requestId: v.string(),
    importId: v.string(),
    replacementConfirmed: v.boolean(),
  },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrPayslipImports" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.payslip.import.publish",
      requestId: args.requestId,
      payload: args,
      table: "hrPayslipImports",
      replay: async (id) => {
        const batch = await scopedBatch(ctx, id);
        if (isRefusal(batch)) return batch;
        return batch ? progressOf(batch) : fail("NOT_FOUND");
      },
      run: async () => {
        const batch = await scopedBatch(ctx, args.importId);
        if (isRefusal(batch)) return batch;
        if (!batch) return fail("NOT_FOUND");
        if (batch.status !== "STAGED") return fail("PAYSLIP_ALREADY_PUBLISHED");
        const policy = await policyOf(ctx);
        if (!policy) return fail("POLICY_NOT_ACTIVE");
        if (!capabilities()) return fail("PAYSLIP_CAPABILITY_UNAVAILABLE");
        if (batch.policyVersionId !== policy._id)
          return fail("PAYSLIP_POLICY_CHANGED");
        const checked = await publishable(
          ctx,
          batch,
          args.replacementConfirmed,
        );
        if (isRefusal(checked)) return checked;
        const now = Date.now();
        for (const { row, latest } of checked) {
          const version = (latest?.version ?? 0) + 1;
          await ctx.tenantDb.patch("hrPayslipRows", row._id, {
            version,
            publishedAt: now,
          });
          if (latest)
            await ctx.tenantDb.patch("hrPayslipRows", latest._id, {
              supersededById: row._id,
            });
          // In-app notification record only; nothing is sent outside the app.
          await deliverNotification(ctx, {
            employeeId: row.employeeId,
            event: "PAYSLIP_PUBLISHED",
            eventKey: `payslip:${row._id}:${version}`,
            title: "Payslip published",
            resourceId: row._id,
          });
        }
        await ctx.tenantDb.patch("hrPayslipImports", batch._id, {
          status: "PUBLISHED",
          publishedAt: now,
          publishedByUserId: ctx.tenant.actor._id,
        });
        return {
          documentId: batch._id,
          extra: {
            ...progressOf({ ...batch, status: "PUBLISHED" }),
          },
          changes: [
            { field: "status", from: "STAGED", to: "PUBLISHED" },
            { field: "rowCount", to: String(checked.length) },
          ],
        };
      },
    }),
});

/**
 * Remove unpublished staging in bounded steps. The first step freezes the
 * import (no more attachments or publish); the step that finds no rows left
 * deletes the import itself. Published imports are refused.
 */
export const discard = mutationWithOrg({
  args: { requestId: v.string(), importId: v.string(), step: v.number() },
  returns: v.any(),
  permissionCode: ADMIN,
  target: { table: "hrPayslipImports" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.payslip.import.discard",
      requestId: args.requestId,
      payload: args,
      table: "hrPayslipImports",
      replay: async (id) => {
        const batch = await scopedBatch(ctx, id);
        if (isRefusal(batch)) return batch;
        return batch ? progressOf(batch) : { state: "DISCARDED" };
      },
      run: async () => {
        const batch = await scopedBatch(ctx, args.importId);
        if (isRefusal(batch)) return batch;
        if (!batch) return fail("NOT_FOUND");
        if (batch.status !== "STAGED") return fail("PAYSLIP_ALREADY_PUBLISHED");
        if (batch.build.step !== args.step)
          return fail("PAYSLIP_IMPORT_STEP_STALE", String(batch.build.step));
        const chunk = await ctx.tenantDb
          .byIndex<Statement>("hrPayslipRows", "by_orgId_importId", [
            { field: "importId", value: batch._id },
          ])
          .take(DISCARD_ROWS);
        if (!chunk.length) {
          await ctx.tenantDb.delete("hrPayslipImports", batch._id);
          return {
            documentId: batch._id,
            extra: { state: "DISCARDED" },
            changes: [{ field: "status", from: "STAGED", to: "DISCARDED" }],
          };
        }
        for (const row of chunk) {
          // Staged rows are never published, so no employee ever saw them.
          if (row.publishedAt !== undefined)
            return fail("PAYSLIP_SOURCE_INTEGRITY_FAILED");
        }
        for (const row of chunk) {
          if (row.payloadId !== undefined)
            await ctx.tenantDb.delete("hrPayslipPayloads", row.payloadId);
          await ctx.tenantDb.delete("hrPayslipRows", row._id);
        }
        const build: Build = {
          ...batch.build,
          state: "DISCARDING",
          step: batch.build.step + 1,
          attached: Math.max(
            0,
            batch.build.attached -
              chunk.filter((row) => row.payloadId !== undefined).length,
          ),
        };
        await ctx.tenantDb.patch("hrPayslipImports", batch._id, { build });
        return {
          documentId: batch._id,
          extra: progressOf({ ...batch, build }),
          changes: [
            { field: "step", to: String(build.step) },
            { field: "deletedRows", to: String(chunk.length) },
          ],
        };
      },
    }),
});
