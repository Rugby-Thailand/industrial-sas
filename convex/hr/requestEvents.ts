/**
 * Tells people about request events. The engine calls `emitRequestEvent`
 * once per event, inside its transaction: in-app notices are written
 * directly, external messages only queue an outbox row (`requestOutbox`).
 * Both carry an event key, so a replay or retry never notifies twice.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { REQUEST_EVENTS, type RequestEvent } from "../model/hr/requestRules";
import { deliverNotification } from "./notifications";
import { externalNotificationsEnabled } from "./outboxPolicy";
import { requestEventValidator } from "./schema/requestSettings";
import { fail, hrCommand, type Employee } from "./shared";

/** Channels one organization may run at a time. */
export const MAX_CHANNELS = 10;
/** Events the employee caused, so telling them again adds nothing. */
const OWN_EVENTS: ReadonlySet<RequestEvent> = new Set([
  "SUBMITTED",
  "WITHDRAWN",
  "CANCELLATION_REQUESTED",
]);

async function switchRow(ctx: TenantFunctionContext, event: RequestEvent) {
  return await ctx.tenantDb
    .byIndex<Doc<"hrRequestEventSwitches">>(
      "hrRequestEventSwitches",
      "by_orgId_event",
      [{ field: "event", value: event }],
    )
    .unique();
}

async function notifyApprovers(
  ctx: TenantFunctionContext,
  userIds: readonly Id<"users">[],
  notice: { title: string; resourceId: string; eventKey: string },
) {
  for (const userId of userIds) {
    // Notices belong to employee records; others still see the queue.
    const approver = await ctx.tenantDb
      .byIndex<Employee>("hrEmployees", "by_orgId_userId", [
        { field: "userId", value: userId },
      ])
      .unique();
    if (approver !== null)
      await deliverNotification(ctx, {
        employeeId: approver._id,
        event: "REQUEST_WAITING",
        ...notice,
      });
  }
}

/** Notify for one event of a request, whichever table it lives in. */
export async function emitEvent(
  ctx: TenantFunctionContext,
  input: {
    readonly event: RequestEvent;
    readonly kind: string;
    readonly title: string;
    readonly resourceId: string;
    readonly key: string;
    /** Set when this employee should hear about it too. */
    readonly employeeId?: Id<"hrEmployees"> | undefined;
    readonly approverUserIds: readonly Id<"users">[];
    /** Send nothing unless HR has saved a switch for this event. */
    readonly onlyWhenSwitched?: boolean;
  },
): Promise<void> {
  const { event, resourceId, title, key } = input;
  const setting = await switchRow(ctx, event);
  if (input.onlyWhenSwitched && setting === null) return;
  if (setting?.inApp ?? true) {
    const notice = { title, resourceId, eventKey: key };
    if (input.employeeId !== undefined)
      await deliverNotification(ctx, {
        employeeId: input.employeeId,
        event: "REQUEST_UPDATED",
        ...notice,
      });
    await notifyApprovers(ctx, input.approverUserIds, notice);
  }
  if (!setting?.external || !externalNotificationsEnabled()) return;
  const channels = await ctx.tenantDb
    .byIndex<Doc<"hrNotificationChannels">>(
      "hrNotificationChannels",
      "by_orgId_active",
      [{ field: "active", value: true }],
    )
    .take(MAX_CHANNELS);
  const now = Date.now();
  for (const channel of channels) {
    const sent = await ctx.tenantDb
      .byIndex<Doc<"hrNotificationOutbox">>(
        "hrNotificationOutbox",
        "by_orgId_channelId_eventKey",
        [
          { field: "channelId", value: channel._id },
          { field: "eventKey", value: key },
        ],
      )
      .unique();
    if (sent !== null) continue;
    const id = (await ctx.tenantDb.insert("hrNotificationOutbox", {
      channelId: channel._id,
      eventKey: key,
      event,
      resourceId,
      // No name, reason or amount leaves the system.
      text: `HR ${input.kind}: ${event}`,
      status: "QUEUED",
      attempts: 0,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    })) as Id<"hrNotificationOutbox">;
    await ctx.scheduler!.runAfter(0, internal.hr.requestOutbox.deliver, { id });
  }
}

/** The shared request engine's events. */
export async function emitRequestEvent(
  ctx: TenantFunctionContext,
  input: {
    readonly event: RequestEvent;
    readonly request: Doc<"hrRequests">;
    /** Users who must act next, if any. */
    readonly approverUserIds: readonly Id<"users">[];
  },
): Promise<void> {
  const { event, request } = input;
  const byHr = request.submittedByUserId !== ctx.tenant.actor._id;
  await emitEvent(ctx, {
    event,
    kind: `${request.kind} ${request.number}`,
    title: request.number,
    resourceId: request._id,
    key: `request:${request._id}:${request.version}:${event}`,
    employeeId: !OWN_EVENTS.has(event) || byHr ? request.employeeId : undefined,
    approverUserIds: input.approverUserIds,
  });
}

export const switches = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrRequestEventSwitches" },
  handler: async (ctx) =>
    await Promise.all(
      REQUEST_EVENTS.map(async (event) => {
        const row = await switchRow(ctx, event);
        return {
          event,
          inApp: row?.inApp ?? true,
          external: row?.external ?? false,
          version: row?.version ?? 0,
        };
      }),
    ),
});

export const saveSwitch = mutationWithOrg({
  args: {
    requestId: v.string(),
    event: requestEventValidator,
    inApp: v.boolean(),
    external: v.boolean(),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrRequestEventSwitches" },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.requestEventSwitch.save",
      requestId: args.requestId,
      payload: args,
      table: "hrRequestEventSwitches",
      run: async () => {
        const row = await switchRow(ctx, args.event);
        if ((row?.version ?? 0) !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        const fields = {
          event: args.event,
          inApp: args.inApp,
          external: args.external,
          version: args.expectedVersion + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        };
        if (row === null)
          return {
            documentId: await ctx.tenantDb.insert(
              "hrRequestEventSwitches",
              fields,
            ),
          };
        await ctx.tenantDb.patch("hrRequestEventSwitches", row._id, fields);
        return { documentId: row._id };
      },
    }),
});

/** What the sender is told: decided already, or whether HR has it now. */
export async function sentAnswer(ctx: TenantFunctionContext, id: string) {
  const row = await ctx.tenantDb.get<Doc<"hrRequests">>("hrRequests", id);
  return row === null
    ? null
    : {
        number: row.number,
        status: row.status,
        hr: row.steps[row.currentStep]?.lane === "HR",
      };
}
