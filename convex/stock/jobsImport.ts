/**
 * Jobs from another system: what each one would do, adding and updating them
 * in parts, and taking an import back. A file is one sender; anything that
 * can list jobs as `JobRow`s calls `check` and `run` the same way.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { inventoryWriter } from "../lib/inventoryWriter";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { MAX_JOB_ROWS, MAX_ROWS_A_CALL, oneEach } from "../model/stock/jobRows";
import { finished, stateOf } from "../model/stock/packJobs";
import { stockCommand } from "./command";
import { insertJob, jobProblem, pick } from "./jobs";
import {
  jobPlanner,
  sharesPallet,
  type Plan,
  type Problem,
} from "./jobsImportRows";
import {
  differencesOf,
  IMPORTED_FIELDS,
  valueReader,
  type ImportedField,
} from "./jobsImportValues";
import { signedCustomerReader } from "./jobsReading";
import { peopleReader } from "./people";
import { labelReader } from "./productsShared";
import {
  ofWarehouse,
  refused,
  rowOf,
  warehouseArgs,
  writeArgs,
} from "./shared";

type Job = Doc<"stockPackJobs">;
type Import = Doc<"stockJobImports">;
type Change = Doc<"stockJobImportChanges">;
type Skipped = Import["skipped"][number];

/** Enough to say what to correct; the rest is counted. */
const MAX_LISTED_SKIPPED = 200;
/** Jobs one call takes back. */
const BACK_A_PART = 100;
const LAST_IMPORTS = 5;

const jobRow = v.object({
  ref: v.number(),
  number: v.string(),
  customer: v.optional(v.string()),
  product: v.optional(v.string()),
  productCode: v.optional(v.string()),
  ordered: v.optional(v.number()),
  perPallet: v.optional(v.number()),
  deliveryOn: v.optional(v.string()),
});

interface Shown {
  readonly field: ImportedField;
  readonly value: string | number;
  /** The name of a customer or product. */
  readonly label: string | null;
}
/** What the import would do with one row. */
export interface CheckedRow {
  readonly ref: number;
  readonly number: string;
  readonly kind: Plan["kind"] | "CHANGED" | "SAME";
  /** A new job that the office still chooses the product of. */
  readonly waits?: boolean;
  readonly changes?: readonly Shown[];
  /** Nothing of the job changes, but the row says something new of it. */
  readonly tells?: boolean;
  /** Values that stay as somebody set them here. */
  readonly kept?: readonly Shown[];
  /** Why the row, or a name in it, is not taken. */
  readonly problem?: Problem;
}

/** What the import would do with each row. Nothing changes. */
export const check = queryWithOrg({
  args: { ...warehouseArgs, rows: v.array(jobRow) },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockPackJobs" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const plan = jobPlanner(ctx, args.warehouseId);
    const shown = valueReader(
      signedCustomerReader(ctx),
      labelReader(ctx, args.warehouseId),
    );
    const items: CheckedRow[] = [];
    for (const row of args.rows.slice(0, MAX_ROWS_A_CALL)) {
      const made = await plan(row);
      const { ref, number } = row;
      if (made.kind === "SKIP") {
        items.push({ ref, number, kind: "SKIP", problem: made.problem });
        continue;
      }
      if (made.kind === "NEW") {
        items.push({
          ref,
          number,
          kind: "NEW",
          waits: made.productText !== undefined,
        });
        continue;
      }
      const { job, patch, imported, tells, note } = made;
      const changes = IMPORTED_FIELDS.flatMap((field) =>
        patch[field] === undefined ? [] : [{ field, value: patch[field]! }],
      );
      const kept = differencesOf({
        ...job,
        ...patch,
        imported: imported as Job["imported"] & object,
      });
      items.push({
        ref,
        number: job.number,
        kind: Object.keys(patch).length ? "CHANGED" : "SAME",
        tells,
        changes: await Promise.all(
          changes.map(({ field, value }) => shown(field, value)),
        ),
        kept: await Promise.all(
          kept.map(({ field, value }) => shown(field, value)),
        ),
        ...(note ? { problem: note } : {}),
      });
    }
    return { items };
  },
});

const skippedRow = (
  ref: number,
  number: string,
  problem: { code: string; values?: Skipped["values"] },
): Skipped => ({
  ref,
  number: number.slice(0, 80),
  code: problem.code,
  ...(problem.values ? { values: problem.values } : {}),
});

/**
 * Adds and updates one part. The first part is sent without `importId` and
 * answers it as `documentId`. A part that is sent again changes nothing.
 */
export const run = mutationWithOrg({
  args: {
    ...writeArgs,
    importId: v.optional(v.id("stockJobImports")),
    label: v.optional(v.string()),
    rows: v.array(jobRow),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockJobImports" },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.jobs.import",
      "stockJobImports",
      async (inner) => {
        const { warehouseId, rows } = args;
        if (rows.length > MAX_ROWS_A_CALL) return refused("IMPORT_TOO_LARGE");
        const before = args.importId
          ? await rowOf<Import>(
              inner,
              "stockJobImports",
              warehouseId,
              args.importId,
            )
          : null;
        const actor = inner.tenant.actor._id;
        // Whoever began an import goes on with it.
        if (args.importId && before?.createdByUserId !== actor)
          return refused("IMPORT_NOT_FOUND");
        if (before?.takenBackAt !== undefined)
          return refused("IMPORT_TAKEN_BACK");
        const sofar = (before?.rows ?? 0) + rows.length;
        if (sofar > MAX_JOB_ROWS) return refused("IMPORT_TOO_LARGE");

        const now = Date.now();
        const stamps = { updatedAt: now, updatedByUserId: actor };
        const importId =
          before?._id ??
          (await inner.tenantDb.insert("stockJobImports", {
            warehouseId,
            ...(args.label ? { label: args.label.slice(0, 200) } : {}),
            createdAt: now,
            createdByUserId: actor,
            ...stamps,
            rows: 0,
            added: 0,
            changed: 0,
            same: 0,
            skipped: [],
            skippedCount: 0,
          }));

        const sums = { added: 0, changed: 0, same: 0 };
        const each = oneEach(rows);
        sums.same += each.repeated;
        const skipped: Skipped[] = each.twice.map(({ ref, number }) =>
          skippedRow(ref, number, { code: "IMPORT_TWICE" }),
        );
        let skippedCount = each.twice.length;
        const plan = jobPlanner(inner, warehouseId, importId);
        for (const row of each.rows) {
          const made = await plan(row);
          if (made.kind === "SKIP") {
            skipped.push(skippedRow(row.ref, row.number, made.problem));
            skippedCount += 1;
            continue;
          }
          if (made.kind === "NEW") {
            await add(inner, warehouseId, importId, made);
            sums.added += 1;
            continue;
          }
          if (made.tells) await update(inner, warehouseId, importId, made);
          if (made.note) {
            skipped.push(skippedRow(row.ref, row.number, made.note));
            skippedCount += 1;
          }
          sums[Object.keys(made.patch).length ? "changed" : "same"] += 1;
        }
        await inner.tenantDb.patch("stockJobImports", importId, {
          rows: sofar,
          added: (before?.added ?? 0) + sums.added,
          changed: (before?.changed ?? 0) + sums.changed,
          same: (before?.same ?? 0) + sums.same,
          skipped: [...(before?.skipped ?? []), ...skipped].slice(
            0,
            MAX_LISTED_SKIPPED,
          ),
          skippedCount: (before?.skippedCount ?? 0) + skippedCount,
          ...stamps,
        });
        return { documentId: importId };
      },
    ),
});

async function add(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  importId: string,
  made: Extract<Plan, { kind: "NEW" }>,
) {
  const jobId = await insertJob(ctx, warehouseId, made.fields, {
    source: "IMPORT",
    ...(made.productText ? { productText: made.productText } : {}),
  });
  const id = importId as Id<"stockJobImports">;
  await ctx.tenantDb.patch("stockPackJobs", jobId, {
    imported: { ...made.imported, importId: id },
    importKey: made.importKey,
  });
  await keep(ctx, {
    warehouseId,
    importId: id,
    jobId: jobId as Id<"stockPackJobs">,
    done: false,
    created: true,
    lastNo: 0,
    left: 0,
    before: {},
    after: {},
  });
}

const keep = (
  ctx: TenantFunctionContext,
  change: Omit<Change, "_id" | "_creationTime" | "orgId">,
) => ctx.tenantDb.insert("stockJobImportChanges", change);

async function update(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  importId: string,
  { job, patch, imported, importKey }: Extract<Plan, { kind: "KNOWN" }>,
) {
  const id = importId as Id<"stockJobImports">;
  const values = (of: Partial<Job>) =>
    Object.fromEntries(
      [...IMPORTED_FIELDS, "productText" as const].flatMap((field) =>
        field in patch && of[field] !== undefined ? [[field, of[field]]] : [],
      ),
    );
  await keep(ctx, {
    warehouseId,
    importId: id,
    jobId: job._id,
    done: false,
    created: false,
    lastNo: job.lastNo,
    left: job.left,
    before: {
      ...values(job),
      ...("orderedFirst" in patch && job.orderedFirst !== undefined
        ? { orderedFirst: job.orderedFirst }
        : {}),
    },
    after: values(patch as Partial<Job>),
    ...(job.imported ? { importedBefore: job.imported } : {}),
    ...(job.importKey ? { importKeyBefore: job.importKey } : {}),
  });
  await ctx.tenantDb.patch("stockPackJobs", job._id, {
    ...patch,
    imported: { ...imported, importId: id },
    importKey,
    // Only a change of the job makes an open form out of date.
    ...(Object.keys(patch).length
      ? {
          updatedAt: Math.max(Date.now(), job.updatedAt + 1),
          updatedByUserId: ctx.tenant.actor._id,
        }
      : {}),
  });
}

const changesLeft = (ctx: TenantFunctionContext, importId: string) =>
  ctx.tenantDb.byIndex<Change>(
    "stockJobImportChanges",
    "by_orgId_importId_done",
    [
      { field: "importId", value: importId },
      { field: "done", value: false },
    ],
  );

/** The last imports of a warehouse, the newest first, or only the one. */
export const recent = queryWithOrg({
  args: { ...warehouseArgs, importId: v.optional(v.id("stockJobImports")) },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockJobImports" },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const { warehouseId, importId } = args;
    const one = importId
      ? await rowOf<Import>(ctx, "stockJobImports", warehouseId, importId)
      : null;
    const rows = importId
      ? one
        ? [one]
        : []
      : await ctx.tenantDb
          .byIndex<Import>(
            "stockJobImports",
            "by_orgId_warehouseId_createdAt",
            [{ field: "warehouseId", value: warehouseId }],
          )
          .take(LAST_IMPORTS, "desc");
    const person = peopleReader(ctx);
    return Promise.all(
      rows.map(async (row) => ({
        id: row._id,
        at: row.createdAt,
        by: await person(row.createdByUserId),
        label: row.label ?? null,
        added: row.added,
        changed: row.changed,
        same: row.same,
        skipped: row.skipped,
        skippedCount: row.skippedCount,
        takenBackAt: row.takenBackAt ?? null,
        kept: row.kept ?? 0,
        /** Taking it back stopped before its end. */
        unfinished:
          row.takenBackAt !== undefined &&
          (await changesLeft(ctx, row._id).first()) !== null,
      })),
    );
  },
});

/** The job as it was before the import, where nobody changed it since. */
function backPatch(job: Job, change: Change) {
  const patch: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(change.after))
    if (job[field as keyof Job] === value)
      patch[field] = change.before[field as keyof Change["before"]];
  if ("ordered" in patch && job.closedBecause !== "CANCELLED") {
    const { status, closedAt, closedBecause } = stateOf(
      { ...job, ordered: patch["ordered"] as number },
      job.closedAt ?? Date.now(),
    );
    Object.assign(patch, {
      orderedFirst: change.before.orderedFirst,
      status,
      closedAt,
      closedBecause,
    });
  }
  return patch;
}

/**
 * Whether the job stays as it is: a later import said something else of it,
 * pallets were packed for it or left since, another job shares one now, and
 * the two have to have one customer, or its old values do not go with what
 * somebody changed since.
 */
async function hasToStay(
  ctx: TenantFunctionContext,
  job: Job,
  change: Change,
  patch: Record<string, unknown>,
) {
  if (!change.created && !Object.keys(change.after).length) return false;
  if (
    job.imported?.importId !== change.importId ||
    job.lastNo > change.lastNo ||
    job.left !== change.left
  )
    return true;
  if (change.created) return false;
  if (patch["customerId"] !== undefined && (await sharesPallet(ctx, job)))
    return true;
  const back = { ...job, ...patch } as Job;
  return (await jobProblem(ctx, job.warehouseId, pick(back), back)) !== null;
}

async function withJobs(ctx: TenantFunctionContext, changes: Change[]) {
  return Promise.all(
    changes.map(async (change) => {
      const job = await ctx.tenantDb.get<Job>("stockPackJobs", change.jobId);
      const patch = job ? backPatch(job, change) : {};
      return {
        change,
        job,
        patch,
        stays: !!job && (await hasToStay(ctx, job, change, patch)),
      };
    }),
  );
}

/** What taking an import back would do now. */
export const takeBackPlan = queryWithOrg({
  args: { ...warehouseArgs, importId: v.id("stockJobImports") },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockJobImports", id: (args) => args.importId },
  warehouseId: ofWarehouse,
  handler: async (ctx, args) => {
    const one = await rowOf<Import>(
      ctx,
      "stockJobImports",
      args.warehouseId,
      args.importId,
    );
    if (!one) return null;
    const { rows } = await changesLeft(ctx, one._id).upTo(MAX_JOB_ROWS);
    let removes = 0;
    let restores = 0;
    const stay: string[] = [];
    for (const { change, job, stays } of await withJobs(ctx, [...rows])) {
      if (!job) continue;
      if (stays) stay.push(job.number);
      else if (change.created) removes += 1;
      else if (Object.keys(change.after).length) restores += 1;
    }
    return { removes, restores, stay };
  },
});

/**
 * Takes an import back, a part each call: its new jobs are cancelled, which
 * frees their numbers, as a planned truck may name them. The others get what
 * they had. Some have to stay (`hasToStay`), and only when the person has seen
 * which ones (`others`) is the rest taken back without them.
 * A connection calls it until `left` is 0.
 */
export const takeBack = mutationWithOrg({
  args: {
    ...writeArgs,
    importId: v.id("stockJobImports"),
    others: v.optional(v.boolean()),
  },
  returns: v.any(),
  permissionCode: CODE.stock.planWork,
  target: { table: "stockJobImports", id: (args) => args.importId },
  warehouseId: ofWarehouse,
  writer: inventoryWriter,
  handler: async (ctx, args) =>
    stockCommand(
      ctx,
      args,
      "stock.jobs.takeImportBack",
      "stockJobImports",
      async (inner) => {
        const one = await rowOf<Import>(
          inner,
          "stockJobImports",
          args.warehouseId,
          args.importId,
        );
        if (!one) return refused("IMPORT_NOT_FOUND");
        const { rows } = await changesLeft(inner, one._id).upTo(MAX_JOB_ROWS);
        if (one.takenBackAt === undefined && !args.others) {
          const stay = (await withJobs(inner, [...rows])).filter(
            ({ stays }) => stays,
          );
          if (stay.length)
            return refused("IMPORT_STAY", {
              count: stay.length,
              number: stay[0]!.job!.number,
            });
        }
        const now = Date.now();
        const actor = inner.tenant.actor._id;
        let kept = 0;
        const part = rows.slice(0, BACK_A_PART);
        for (const { change, job, patch, stays } of await withJobs(inner, [
          ...part,
        ])) {
          await inner.tenantDb.patch("stockJobImportChanges", change._id, {
            done: true,
          });
          if (!job) continue;
          if (stays) {
            kept += 1;
            continue;
          }
          if (change.created) {
            await inner.tenantDb.patch("stockPackJobs", job._id, {
              ...finished(job, now),
              ...{ numberKey: undefined, importKey: undefined },
              imported: undefined,
              updatedAt: Math.max(now, job.updatedAt + 1),
              updatedByUserId: actor,
            });
            continue;
          }
          // A later import has said something else by now.
          if (job.imported?.importId !== one._id) continue;
          await inner.tenantDb.patch("stockPackJobs", job._id, {
            ...patch,
            imported: change.importedBefore,
            importKey: change.importKeyBefore,
            ...(Object.keys(patch).length
              ? {
                  updatedAt: Math.max(now, job.updatedAt + 1),
                  updatedByUserId: actor,
                }
              : {}),
          });
        }
        await inner.tenantDb.patch("stockJobImports", one._id, {
          takenBackAt: one.takenBackAt ?? now,
          kept: (one.kept ?? 0) + kept,
          updatedAt: now,
          updatedByUserId: actor,
        });
        return {
          documentId: one._id,
          answer: { left: rows.length - part.length },
        };
      },
    ),
});
