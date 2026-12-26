/** Writes one punch: the day, its original event and the overtime it ends. */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { claimAttachments } from "./attachments";
import {
  clockProof,
  type ClockEvidence,
  type ClockProof,
} from "./clockEvidence";
import { overtimeChange, overtimeEnd } from "./overtimeEntries";
import {
  linkedEmployee,
  planFromStored,
  type AttendanceDay,
  type Employee,
  type OrgClock,
} from "./shared";

export const clockArgs = {
  requestId: v.string(),
  expectedBusinessDate: v.optional(v.string()),
  /** Where and how the punch is made; sites may require it. */
  proof: v.optional(clockProof),
};
/** Absent values stay out, so older clients keep their retry identity. */
export const clockPayload = (args: {
  readonly expectedBusinessDate?: string | undefined;
  readonly proof?: ClockProof | undefined;
}) => ({
  ...(args.expectedBusinessDate === undefined
    ? {}
    : { expectedBusinessDate: args.expectedBusinessDate }),
  ...(args.proof === undefined ? {} : { proof: args.proof }),
});

/** Overtime of the day once it is clocked out at `at`. */
export const clockOutOvertime = (
  ctx: TenantFunctionContext,
  employee: Employee,
  day: AttendanceDay,
  at: number,
  clock: OrgClock,
) =>
  overtimeChange(ctx, {
    employee,
    date: day.businessDate,
    clock,
    day: {
      plan: planFromStored(day.plan),
      revision: day.revision + 1,
      clockInAt: day.clockInAt,
      clockOutAt: at,
    },
  });

export const clockReplay =
  (ctx: TenantFunctionContext) => async (eventId: string) => {
    const event = await ctx.tenantDb.get<Doc<"hrAttendanceEvents">>(
      "hrAttendanceEvents",
      eventId,
    );
    // A relinked account cannot recover a previous employee's saved receipt.
    const employee = await linkedEmployee(ctx);
    return event === null ||
      event.actorUserId !== ctx.tenant.actor._id ||
      employee?._id !== event.employeeId
      ? null
      : {
          occurredAt: event.occurredAt,
          businessDate: event.businessDate,
          kind: event.kind,
        };
  };

export async function recordClock(
  ctx: TenantFunctionContext,
  employee: Employee,
  day: AttendanceDay,
  kind: "CLOCK_IN" | "CLOCK_OUT",
  requestId: string,
  now: number,
  evidence: ClockEvidence = {},
  source: Doc<"hrAttendanceEvents">["source"] = "ONLINE_SELF",
) {
  // An imported punch belongs to the employee, not to who imported it.
  const ownerUserId =
    source === "DEVICE_IMPORT" ? employee.userId : ctx.tenant.actor._id;
  const overtimeEndAt =
    kind === "CLOCK_IN"
      ? await overtimeEnd(ctx, employee._id, day.businessDate)
      : undefined;
  await ctx.tenantDb.patch("hrAttendanceDays", day._id, {
    ...(kind === "CLOCK_IN" && ownerUserId !== undefined
      ? { attendanceUserId: ownerUserId }
      : {}),
    ...(kind === "CLOCK_IN"
      ? { clockInAt: now, open: true, plan: day.plan, overtimeEndAt }
      : { clockOutAt: now, open: false }),
    revision: day.revision + 1,
    // An imported punch happened before it was written.
    updatedAt: Date.now(),
  });
  const eventId = await ctx.tenantDb.insert("hrAttendanceEvents", {
    dayId: day._id,
    employeeId: employee._id,
    warehouseId: employee.warehouseId,
    businessDate: day.businessDate,
    kind,
    occurredAt: now,
    actorUserId: ctx.tenant.actor._id,
    requestId,
    source,
    ...evidence,
  });
  if (evidence.selfieId !== undefined)
    await claimAttachments(ctx, [evidence.selfieId], eventId);
  return {
    documentId: eventId,
    warehouseId: employee.warehouseId,
    extra: { occurredAt: now, businessDate: day.businessDate, kind },
    changes: [
      { field: "businessDate", to: day.businessDate },
      {
        field: kind === "CLOCK_IN" ? "clockInAt" : "clockOutAt",
        to: String(now),
      },
    ],
  };
}
