/** Configurable running numbers for HR documents. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  documentNumber,
  documentPeriodKey,
  REQUEST_KINDS,
} from "../model/hr/requests";
import { fail, hrCommand } from "./shared";

type Format = Pick<Doc<"hrDocumentFormats">, "prefix" | "period" | "digits">;
const DEFAULT_PREFIX: Readonly<Record<string, string>> = {
  OVERTIME: "OT",
  OFFSITE: "WFH",
  HOLIDAY_CHANGE: "CH",
  SHIFT_CHANGE: "SC",
  SHIFT_SWAP: "SW",
  EXPENSE: "EX",
  ADVANCE: "AD",
  WARNING: "WL",
  PAYROLL_RUN: "PR",
};
export const DOCUMENT_TYPES = [
  ...REQUEST_KINDS,
  "WARNING",
  "PAYROLL_RUN",
] as const;
export type HrDocumentType = (typeof DOCUMENT_TYPES)[number];

async function formatRow(ctx: TenantFunctionContext, docType: string) {
  return await ctx.tenantDb
    .byIndex<Doc<"hrDocumentFormats">>(
      "hrDocumentFormats",
      "by_orgId_docType",
      [{ field: "docType", value: docType }],
    )
    .unique();
}
const formatOf = (
  row: Doc<"hrDocumentFormats"> | null,
  docType: string,
): Format =>
  row ?? { prefix: DEFAULT_PREFIX[docType]!, period: "MONTH", digits: 4 };

/** How numbers of this document type look now. */
export const documentFormat = async (
  ctx: TenantFunctionContext,
  docType: HrDocumentType,
): Promise<Format> => formatOf(await formatRow(ctx, docType), docType);

/** Take the next number in the caller's transaction, so gaps need a rollback. */
export async function nextDocumentNumber(
  ctx: TenantFunctionContext,
  docType: HrDocumentType,
  date: string,
): Promise<string> {
  const format = await documentFormat(ctx, docType);
  const series = `${format.prefix}:${documentPeriodKey(format.period, date)}`;
  const row = await ctx.tenantDb
    .byIndex<Doc<"hrDocumentSequences">>(
      "hrDocumentSequences",
      "by_orgId_docType_series",
      [
        { field: "docType", value: docType },
        { field: "series", value: series },
      ],
    )
    .unique();
  const next = row?.next ?? 1;
  if (row === null)
    await ctx.tenantDb.insert("hrDocumentSequences", {
      docType,
      series,
      next: next + 1,
    });
  else
    await ctx.tenantDb.patch("hrDocumentSequences", row._id, {
      next: next + 1,
    });
  return documentNumber(format, date, next);
}

export const formats = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrDocumentFormats" },
  handler: async (ctx) =>
    await Promise.all(
      DOCUMENT_TYPES.map(async (docType) => {
        const row = await formatRow(ctx, docType);
        const { prefix, period, digits } = formatOf(row, docType);
        return { docType, prefix, period, digits, version: row?.version ?? 0 };
      }),
    ),
});

export const saveFormat = mutationWithOrg({
  args: {
    requestId: v.string(),
    docType: v.string(),
    prefix: v.string(),
    period: v.union(v.literal("NONE"), v.literal("YEAR"), v.literal("MONTH")),
    digits: v.number(),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrDocumentFormats" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.documentFormat.save",
      requestId: args.requestId,
      payload: args,
      table: "hrDocumentFormats",
      run: async () => {
        if (!(DOCUMENT_TYPES as readonly string[]).includes(args.docType))
          return fail("DOCUMENT_TYPE_INVALID", "docType");
        if (!/^[A-Z0-9]{1,8}$/.test(args.prefix))
          return fail("DOCUMENT_PREFIX_INVALID", "prefix");
        if (
          !Number.isInteger(args.digits) ||
          args.digits < 3 ||
          args.digits > 8
        )
          return fail("DOCUMENT_DIGITS_INVALID", "digits");
        // Request numbers are unique per organization, so types sharing the
        // request ledger may not share a prefix.
        for (const other of DOCUMENT_TYPES) {
          if (other === args.docType) continue;
          const used = formatOf(await formatRow(ctx, other), other).prefix;
          if (used === args.prefix)
            return fail("DOCUMENT_PREFIX_USED", "prefix");
        }
        const row = await formatRow(ctx, args.docType);
        if ((row?.version ?? 0) !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        const fields = {
          docType: args.docType,
          prefix: args.prefix,
          period: args.period,
          digits: args.digits,
          version: args.expectedVersion + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        };
        if (row === null)
          return {
            documentId: await ctx.tenantDb.insert("hrDocumentFormats", fields),
          };
        await ctx.tenantDb.patch("hrDocumentFormats", row._id, fields);
        return { documentId: row._id };
      },
    }),
});
