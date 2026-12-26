/** Employee papers: contracts, permits and cards, with their expiry. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { isIsoDate } from "../model/hr/calendar";
import {
  attachmentRefusal,
  attachmentViews,
  claimAttachments,
  signAttachment,
} from "./attachments";
import { scopedEmployee } from "./employeeProfile";
import { recordedRead } from "./recordedRead";
import { documentFields } from "./schema/people";
import { fail, hrCommand, isRefusal, linkedEmployee } from "./shared";

const MAX_DOCUMENTS = 100;
type Document = Doc<"hrEmployeeDocuments">;

const activeDocuments = async (ctx: TenantFunctionContext, id: string) =>
  await ctx.tenantDb
    .byIndex<Document>("hrEmployeeDocuments", "by_orgId_employeeId_status", [
      { field: "employeeId", value: id },
      { field: "status", value: "ACTIVE" },
    ])
    .all(MAX_DOCUMENTS);

const view = async (ctx: TenantFunctionContext, row: Document) => ({
  id: row._id,
  type: row.type,
  title: row.title,
  issuedDate: row.issuedDate,
  expiresDate: row.expiresDate,
  attachments: await attachmentViews(ctx, row.attachmentIds),
});

export const list = queryWithOrg({
  args: { employeeId: v.id("hrEmployees") },
  returns: v.any(),
  permissionCode: HR_PERMISSION.privateRead,
  target: { table: "hrEmployeeDocuments" },
  handler: async (ctx, args) => {
    const employee = await scopedEmployee(ctx, args.employeeId);
    if (employee === null) return { ok: false as const, code: "NOT_FOUND" };
    return {
      ok: true as const,
      items: await Promise.all(
        (await activeDocuments(ctx, employee._id)).map(async (row) => ({
          ...(await view(ctx, row)),
          note: row.note,
          visibleToEmployee: row.visibleToEmployee,
          version: row.version,
        })),
      ),
    };
  },
});

export const save = mutationWithOrg({
  args: {
    requestId: v.string(),
    employeeId: v.id("hrEmployees"),
    documentId: v.optional(v.id("hrEmployeeDocuments")),
    expectedVersion: v.number(),
    ...documentFields,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.privateManage,
  target: { table: "hrEmployeeDocuments", id: (args) => args.documentId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.employeeDocument.save",
      requestId: args.requestId,
      payload: args,
      table: "hrEmployeeDocuments",
      run: async () => {
        const employee = await scopedEmployee(ctx, args.employeeId);
        if (employee === null) return fail("NOT_FOUND", "employeeId");
        const before =
          args.documentId === undefined
            ? null
            : await ctx.tenantDb.get<Document>(
                "hrEmployeeDocuments",
                args.documentId,
              );
        if (
          args.documentId !== undefined &&
          (before?.employeeId !== employee._id || before.status !== "ACTIVE")
        )
          return fail("NOT_FOUND", "documentId");
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        const title = args.title.trim();
        const note = args.note?.trim();
        if (title === "" || title.length > 200)
          return fail("TITLE_INVALID", "title");
        if ((note?.length ?? 0) > 1000) return fail("NOTE_INVALID", "note");
        for (const field of ["issuedDate", "expiresDate"] as const)
          if (args[field] !== undefined && !isIsoDate(args[field]))
            return fail("DATE_INVALID", field);
        if (
          args.issuedDate !== undefined &&
          args.expiresDate !== undefined &&
          args.expiresDate < args.issuedDate
        )
          return fail("DATE_RANGE_INVALID", "expiresDate");
        const refused = await attachmentRefusal(
          ctx,
          args.attachmentIds,
          "EMPLOYEE_DOCUMENT",
          before?._id,
        );
        if (refused) return refused;
        if (
          before === null &&
          (await activeDocuments(ctx, employee._id)).length >= MAX_DOCUMENTS - 1
        )
          return fail("LIMIT_EXCEEDED");
        const now = Date.now();
        const fields = {
          type: args.type,
          title,
          issuedDate: args.issuedDate,
          expiresDate: args.expiresDate,
          note: note === "" ? undefined : note,
          attachmentIds: args.attachmentIds,
          visibleToEmployee: args.visibleToEmployee,
          version: args.expectedVersion + 1,
          updatedAt: now,
          updatedByUserId: ctx.tenant.actor._id,
        };
        let id: string;
        if (before === null)
          id = await ctx.tenantDb.insert("hrEmployeeDocuments", {
            ...fields,
            employeeId: employee._id,
            warehouseId: employee.warehouseId,
            status: "ACTIVE",
            createdAt: now,
            createdByUserId: ctx.tenant.actor._id,
          });
        else {
          id = before._id;
          await ctx.tenantDb.patch("hrEmployeeDocuments", id, fields);
        }
        await claimAttachments(ctx, args.attachmentIds, id);
        return { documentId: id, warehouseId: employee.warehouseId };
      },
    }),
});

/** Hide a document; the row and its files stay for the audit trail. */
export const remove = mutationWithOrg({
  args: {
    requestId: v.string(),
    documentId: v.id("hrEmployeeDocuments"),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.privateManage,
  target: { table: "hrEmployeeDocuments", id: (args) => args.documentId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.employeeDocument.remove",
      requestId: args.requestId,
      payload: args,
      table: "hrEmployeeDocuments",
      run: async () => {
        const row = await ctx.tenantDb.get<Document>(
          "hrEmployeeDocuments",
          args.documentId,
        );
        if (
          row?.status !== "ACTIVE" ||
          (await scopedEmployee(ctx, row.employeeId)) === null
        )
          return fail("NOT_FOUND", "documentId");
        if (row.version !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        await ctx.tenantDb.patch("hrEmployeeDocuments", row._id, {
          status: "REMOVED",
          version: row.version + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        });
        return { documentId: row._id, warehouseId: row.warehouseId };
      },
    }),
});

/** Documents expiring up to a date, the longest overdue first. */
export const expiring = queryWithOrg({
  args: { until: v.string(), cursor: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.privateRead,
  target: { table: "hrEmployeeDocuments" },
  handler: async (ctx, args) => {
    const page = await ctx.tenantDb
      .byIndex<Document>(
        "hrEmployeeDocuments",
        "by_orgId_status_expiresDate",
        [{ field: "status", value: "ACTIVE" }],
        {
          field: "expiresDate",
          lower: { value: "0000-01-01", inclusive: true },
          upper: { value: args.until, inclusive: true },
        },
      )
      .page({ limit: 50, ...(args.cursor ? { cursor: args.cursor } : {}) });
    const items = [];
    for (const row of page.page) {
      const employee = await scopedEmployee(ctx, row.employeeId);
      // A leaver's permit needs no renewal.
      if (employee?.status !== "ACTIVE") continue;
      items.push({
        id: row._id,
        type: row.type,
        title: row.title,
        expiresDate: row.expiresDate,
        employeeId: employee._id,
        employeeCode: employee.code,
        employeeName: employee.displayName,
      });
    }
    return { items, nextCursor: page.isDone ? null : page.continueCursor };
  },
});

/** The employee's own documents HR chose to share. */
export const mine = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrEmployeeDocuments" },
  handler: async (ctx) => {
    const own = await linkedEmployee(ctx);
    if (own === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const rows = (await activeDocuments(ctx, own._id)).filter(
      (row) => row.visibleToEmployee,
    );
    return {
      ok: true as const,
      items: await Promise.all(rows.map((row) => view(ctx, row))),
    };
  },
});

const openArgs = {
  documentId: v.id("hrEmployeeDocuments"),
  attachmentId: v.id("hrAttachments"),
};

/** Opening somebody's paper records which paper it was, and whose. */
export const openFile = mutationWithOrg({
  args: { ...openArgs, requestId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.privateRead,
  target: { table: "hrEmployeeDocuments", id: (args) => args.documentId },
  handler: async (ctx, { requestId, documentId, attachmentId }) =>
    await recordedRead(ctx, {
      operation: "hr.employeeDocument.open",
      requestId,
      payload: { documentId, attachmentId },
      table: "hrEmployeeDocuments",
      read: async () => {
        const row = await ctx.tenantDb.get<Document>(
          "hrEmployeeDocuments",
          documentId,
        );
        const employee =
          row?.status === "ACTIVE"
            ? await scopedEmployee(ctx, row.employeeId)
            : null;
        if (row === null || employee === null)
          return fail("NOT_FOUND", "documentId");
        const file = await signAttachment(
          ctx,
          attachmentId,
          row._id,
          row.attachmentIds,
        );
        return isRefusal(file)
          ? file
          : { documentId: row._id, employee, extra: file };
      },
    }),
});

export const openOwnFile = mutationWithOrg({
  args: openArgs,
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrAttachments" },
  handler: async (ctx, args) => {
    const row = await ctx.tenantDb.get<Document>(
      "hrEmployeeDocuments",
      args.documentId,
    );
    return row?.status === "ACTIVE" &&
      row.visibleToEmployee &&
      (await linkedEmployee(ctx))?._id === row.employeeId
      ? await signAttachment(ctx, args.attachmentId, row._id, row.attachmentIds)
      : fail("NOT_FOUND", "documentId");
  },
});
