/**
 * The daily people job, per organization: apply planned employment changes
 * that are due, warn employees about expiring documents, end the HR access of
 * people who have left and forget the addresses of old invitations. Every step
 * is safe to repeat.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { createMemberDirectory } from "../lib/memberDirectory";
import { HR_PERMISSION } from "../lib/permissions";
import { createTenantDocumentAccess } from "../lib/tenantDb";
import { createMutationTenantStorage } from "../lib/tenantStorage";
import { addDays, inclusiveDayCount } from "../model/hr/calendar";
import { addressIsOver } from "../model/hr/invitation";
import { jobContext, organizationToday } from "./jobContext";
import { endAccess, endAccessWhenDue } from "./leaverAccess";
import { planScheduledChange } from "./lifecycleSchedules";
import { deliverNotification } from "./notifications";
import { DEFAULT_PEOPLE_POLICY, policyRow } from "./peoplePolicy";
import { hrCommand, type Employee } from "./shared";

const STEPS = ["CHANGES", "DOCUMENTS", "LEAVERS", "INVITATIONS"] as const;
const ORGANIZATIONS_PER_PAGE = 25;
const ROWS_PER_PAGE = 50;
/** Days a change blocked for a passing reason is tried again. */
const RETRY_DAYS = 14;
const DAY_MS = 86_400_000;
const PASSING = new Set(["HR_PERIOD_CLOSING", "LIFECYCLE_OPEN_SHIFT"]);

function systemContext(raw: MutationCtx, orgId: Id<"organizations">) {
  const requestId = crypto.randomUUID();
  return {
    requestId,
    tenantDb: createTenantDocumentAccess(
      { orgId, requestId },
      createMutationTenantStorage(raw, requestId),
    ),
    members: createMemberDirectory(raw.db, orgId),
    scheduler: raw.scheduler,
  };
}

export const dispatch = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (raw, args) => {
    const page = await raw.db.query("organizations").paginate({
      numItems: ORGANIZATIONS_PER_PAGE,
      cursor: args.cursor ?? null,
    });
    for (const organization of page.page)
      for (const step of STEPS)
        await raw.scheduler.runAfter(0, internal.hr.peopleJobs.runOrg, {
          orgId: organization._id,
          step,
        });
    if (!page.isDone)
      await raw.scheduler.runAfter(1000, internal.hr.peopleJobs.dispatch, {
        cursor: page.continueCursor,
      });
    return null;
  },
});

export const runOrg = internalMutation({
  args: {
    orgId: v.id("organizations"),
    step: v.union(...STEPS.map((step) => v.literal(step))),
    cursor: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (raw, args) => {
    const organization = await raw.db.get(args.orgId);
    const today = organization && organizationToday(organization);
    if (!today) return null;
    const ctx = systemContext(raw, args.orgId);
    const paging = {
      limit: ROWS_PER_PAGE,
      ...(args.cursor ? { cursor: args.cursor } : {}),
    };
    const saved = await policyRow(ctx);
    const policy = saved ?? DEFAULT_PEOPLE_POLICY;
    let next: string | null;
    if (args.step === "CHANGES") {
      const page = await ctx.tenantDb
        .byIndex<Doc<"hrLifecycleSchedules">>(
          "hrLifecycleSchedules",
          "by_orgId_status_dueDate",
          [{ field: "status", value: "SCHEDULED" }],
          { field: "dueDate", upper: { value: today, inclusive: true } },
        )
        .page(paging);
      // Each change gets its own transaction, so one failure stays alone.
      for (const row of page.page)
        await raw.scheduler.runAfter(0, internal.hr.peopleJobs.applyChange, {
          id: row._id,
        });
      next = page.isDone ? null : page.continueCursor;
    } else if (args.step === "DOCUMENTS") {
      const page = await ctx.tenantDb
        .byIndex<Doc<"hrEmployeeDocuments">>(
          "hrEmployeeDocuments",
          "by_orgId_status_expiresDate",
          [{ field: "status", value: "ACTIVE" }],
          {
            field: "expiresDate",
            lower: { value: today, inclusive: true },
            upper: {
              value: addDays(today, policy.noticeDays),
              inclusive: true,
            },
          },
        )
        .page(paging);
      for (const row of page.page) {
        if (!row.visibleToEmployee) continue;
        const employee = await ctx.tenantDb.get<Employee>(
          "hrEmployees",
          row.employeeId,
        );
        if (employee?.status === "ACTIVE")
          await deliverNotification(ctx, {
            employeeId: employee._id,
            event: "DOCUMENT_EXPIRING",
            title: row.title,
            resourceId: row._id,
            eventKey: `document:${row._id}:${row.expiresDate}`,
          });
      }
      next = page.isDone ? null : page.continueCursor;
    } else if (args.step === "INVITATIONS") {
      // Only rows that still have an address.
      const page = await ctx.tenantDb
        .byIndex<Doc<"hrInvitations">>("hrInvitations", "by_orgId_email", [], {
          field: "email",
          lower: { value: "", inclusive: false },
        })
        .page(paging);
      for (const row of page.page)
        if (addressIsOver(row, Date.now()))
          await ctx.tenantDb.patch("hrInvitations", row._id, {
            email: undefined,
          });
      next = page.isDone ? null : page.continueCursor;
    } else {
      const page = await ctx.tenantDb
        .byIndex<Employee>("hrEmployees", "by_orgId_code", [])
        .page(paging);
      for (const employee of page.page)
        await endAccessWhenDue(ctx, employee, today, saved);
      next = page.isDone ? null : page.continueCursor;
    }
    if (next !== null)
      await raw.scheduler.runAfter(0, internal.hr.peopleJobs.runOrg, {
        orgId: args.orgId,
        step: args.step,
        cursor: next,
      });
    return null;
  },
});

/** Apply one due change as the person who planned it. */
export const applyChange = internalMutation({
  args: { id: v.id("hrLifecycleSchedules") },
  returns: v.any(),
  handler: async (raw, args) => {
    const row = await raw.db.get(args.id);
    const organization = row && (await raw.db.get(row.orgId));
    const today = organization && organizationToday(organization);
    if (row?.status !== "SCHEDULED" || !today || row.dueDate > today)
      return { skipped: true };
    const requestId = `lifecycle-${row._id}-${row.version}`;
    const ctx = await jobContext(raw, {
      orgId: row.orgId,
      userId: row.createdByUserId,
      permissionCode: HR_PERMISSION.peopleManage,
      source: "hr-people-job",
      requestId,
    });
    let error = "SCHEDULE_PLANNER_UNAVAILABLE";
    if (ctx !== null) {
      const employee = await ctx.tenantDb.getX<Employee>(
        "hrEmployees",
        row.employeeId,
      );
      const result = await hrCommand(ctx, {
        // The employee history shows saves, so a transfer is recorded as one.
        operation:
          row.change.kind === "ASSIGNMENT"
            ? "hr.employee.save"
            : "hr.employee.lifecycle",
        requestId,
        payload: { scheduleId: row._id, version: row.version },
        table: "hrEmployees",
        warehouseId: employee.warehouseId,
        run: async () => {
          const plan = await planScheduledChange(
            ctx,
            employee,
            row.change,
            row.effectiveDate,
          );
          return "write" in plan
            ? { documentId: employee._id, changes: await plan.write() }
            : plan;
        },
      });
      if (result.written) {
        await raw.db.patch("hrLifecycleSchedules", row._id, {
          status: "APPLIED",
          errorCode: undefined,
          appliedAt: Date.now(),
          version: row.version + 1,
          updatedAt: Date.now(),
        });
        return { applied: true };
      }
      error = result.error.code;
    }
    const again =
      PASSING.has(error) && today < addDays(row.dueDate, RETRY_DAYS);
    await raw.db.patch("hrLifecycleSchedules", row._id, {
      status: again ? "SCHEDULED" : "FAILED",
      errorCode: error,
      version: row.version + 1,
      updatedAt: Date.now(),
    });
    // Somebody still in their last night shift has until tomorrow to clock out.
    if (error !== "LIFECYCLE_OPEN_SHIFT" || today > row.dueDate)
      await endUnsavedAccess(raw, row._id, today);
    return { applied: false, code: error };
  },
});

/**
 * The last day has passed, whatever keeps the leaving from being saved: access
 * ends as many days after it as for everybody, once, unless HR takes the
 * leaving back. The roles that go are kept with it, to give them back then.
 */
async function endUnsavedAccess(
  raw: MutationCtx,
  id: Id<"hrLifecycleSchedules">,
  today: string,
) {
  const row = await raw.db.get(id);
  if (
    row?.change.kind !== "OFFBOARD" ||
    (row.status !== "FAILED" && row.status !== "SCHEDULED") ||
    row.accessEndedAt !== undefined
  )
    return;
  const ctx = systemContext(raw, row.orgId);
  const { leaverAccessDays } = (await policyRow(ctx)) ?? DEFAULT_PEOPLE_POLICY;
  const ends = addDays(row.dueDate, leaverAccessDays);
  if (today < ends) {
    // One that is tried again tomorrow comes back here by itself.
    if (row.status === "FAILED")
      await raw.scheduler.runAfter(
        (inclusiveDayCount(today, ends) - 1) * DAY_MS,
        internal.hr.peopleJobs.endUnsavedLeaver,
        { id },
      );
    return;
  }
  const employee = await ctx.tenantDb.get<Employee>(
    "hrEmployees",
    row.employeeId,
  );
  const taken = employee === null ? [] : await endAccess(ctx, employee);
  await raw.db.patch("hrLifecycleSchedules", id, {
    accessEndedAt: Date.now(),
    endedRoles: [...new Set([...(row.endedRoles ?? []), ...taken])],
    version: row.version + 1,
    updatedAt: Date.now(),
  });
}

/** End the access of somebody whose leaving was due and is still not saved. */
export const endUnsavedLeaver = internalMutation({
  args: { id: v.id("hrLifecycleSchedules") },
  returns: v.null(),
  handler: async (raw, args) => {
    const row = await raw.db.get(args.id);
    const organization = row && (await raw.db.get(row.orgId));
    const today = organization && organizationToday(organization);
    if (today) await endUnsavedAccess(raw, args.id, today);
    return null;
  },
});
