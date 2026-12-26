/**
 * Channel settings and the delivery worker for external HR messages. A row
 * is claimed before it is sent, so two workers never send it together, and
 * failed sends retry a bounded number of times with growing delays.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalAction, internalMutation } from "../_generated/server";
import { HR_PERMISSION } from "../lib/permissions";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import {
  channelVariableAllowed,
  channelCall,
  externalNotificationsEnabled,
  MAX_SEND_ATTEMPTS,
  retryDelay,
} from "./outboxPolicy";
import { MAX_CHANNELS } from "./requestEvents";
import { channelTypeValidator } from "./schema/requestSettings";
import { fail, hrCommand } from "./shared";

type Channel = Doc<"hrNotificationChannels">;
const SEND_TIMEOUT_MS = 10_000;

export const channels = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrNotificationChannels" },
  handler: async (ctx) => ({
    items: (
      await Promise.all(
        [true, false].map((active) =>
          ctx.tenantDb
            .byIndex<Channel>("hrNotificationChannels", "by_orgId_active", [
              { field: "active", value: active },
            ])
            .take(50),
        ),
      )
    ).flat(),
    /** False: nothing is sent, whatever the switches say. */
    sendingEnabled: externalNotificationsEnabled(),
  }),
});

export const saveChannel = mutationWithOrg({
  args: {
    requestId: v.string(),
    channelId: v.optional(v.id("hrNotificationChannels")),
    type: channelTypeValidator,
    name: v.string(),
    variableName: v.string(),
    recipient: v.optional(v.string()),
    active: v.boolean(),
    expectedVersion: v.number(),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrNotificationChannels", id: (args) => args.channelId },
  handler: async (ctx, args) =>
    await hrCommand(ctx, {
      operation: "hr.notificationChannel.save",
      requestId: args.requestId,
      payload: args,
      table: "hrNotificationChannels",
      run: async () => {
        const name = args.name.trim();
        if (name === "" || name.length > 80)
          return fail("CHANNEL_INVALID", "name");
        if (
          !channelVariableAllowed(
            args.variableName,
            ctx.tenant.organization._id,
          )
        )
          return fail("CHANNEL_INVALID", "variableName");
        const recipient = args.recipient?.trim() || undefined;
        if (
          (recipient?.length ?? 0) > 100 ||
          ((args.type === "TELEGRAM" || args.type === "LINE_OA") &&
            recipient === undefined)
        )
          return fail("CHANNEL_INVALID", "recipient");
        const row =
          args.channelId === undefined
            ? null
            : await ctx.tenantDb.get<Channel>(
                "hrNotificationChannels",
                args.channelId,
              );
        if (args.channelId !== undefined && row === null)
          return fail("NOT_FOUND", "channelId");
        if ((row?.version ?? 0) !== args.expectedVersion)
          return fail("VERSION_CONFLICT", "expectedVersion");
        if (args.active && row?.active !== true) {
          const active = await ctx.tenantDb
            .byIndex<Channel>("hrNotificationChannels", "by_orgId_active", [
              { field: "active", value: true },
            ])
            .take(MAX_CHANNELS);
          if (active.length >= MAX_CHANNELS) return fail("LIMIT_EXCEEDED");
        }
        const fields = {
          type: args.type,
          name,
          variableName: args.variableName,
          ...(recipient === undefined ? {} : { recipient }),
          active: args.active,
          version: args.expectedVersion + 1,
          updatedAt: Date.now(),
          updatedByUserId: ctx.tenant.actor._id,
        };
        if (row === null)
          return {
            documentId: await ctx.tenantDb.insert(
              "hrNotificationChannels",
              fields,
            ),
          };
        await ctx.tenantDb.replace("hrNotificationChannels", row._id, fields);
        return { documentId: row._id };
      },
    }),
});

/** Recent failures, so HR can see a broken channel. */
export const failures = queryWithOrg({
  args: {},
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrNotificationOutbox" },
  handler: async (ctx) =>
    await ctx.tenantDb
      .byIndex<Doc<"hrNotificationOutbox">>(
        "hrNotificationOutbox",
        "by_orgId_status_nextAttemptAt",
        [{ field: "status", value: "FAILED" }],
      )
      .take(50, "desc"),
});

/** Take the row for one attempt, or null when it must not be sent. */
export const claim = internalMutation({
  args: { id: v.id("hrNotificationOutbox") },
  returns: v.any(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    const now = Date.now();
    if (row?.status !== "QUEUED" || row.nextAttemptAt > now) return null;
    const channel = await ctx.db.get(row.channelId);
    if (!externalNotificationsEnabled() || !channel?.active) {
      await ctx.db.patch("hrNotificationOutbox", row._id, {
        status: "FAILED",
        lastError: "CHANNEL_OFF",
        updatedAt: now,
      });
      return null;
    }
    await ctx.db.patch("hrNotificationOutbox", row._id, {
      status: "SENDING",
      attempts: row.attempts + 1,
      updatedAt: now,
    });
    // A crashed action leaves SENDING; this releases it for a retry.
    await ctx.scheduler.runAfter(
      SEND_TIMEOUT_MS * 6,
      internal.hr.requestOutbox.settle,
      { id: row._id, attempt: row.attempts + 1, error: "SEND_INTERRUPTED" },
    );
    return {
      attempt: row.attempts + 1,
      text: row.text,
      key: `${row.channelId}:${row.eventKey}`,
      type: channel.type,
      variableName: channel.variableName,
      recipient: channel.recipient,
      orgId: row.orgId,
    };
  },
});

/** Record one attempt's outcome and schedule the next when it failed. */
export const settle = internalMutation({
  args: {
    id: v.id("hrNotificationOutbox"),
    attempt: v.number(),
    error: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (row?.status !== "SENDING" || row.attempts !== args.attempt) return null;
    const now = Date.now();
    if (args.error === undefined) {
      await ctx.db.patch("hrNotificationOutbox", row._id, {
        status: "SENT",
        updatedAt: now,
      });
      return null;
    }
    const last = row.attempts >= MAX_SEND_ATTEMPTS;
    const delay = retryDelay(row.attempts);
    await ctx.db.patch("hrNotificationOutbox", row._id, {
      status: last ? "FAILED" : "QUEUED",
      lastError: args.error.slice(0, 200),
      nextAttemptAt: now + (last ? 0 : delay),
      updatedAt: now,
    });
    if (!last)
      await ctx.scheduler.runAfter(delay, internal.hr.requestOutbox.deliver, {
        id: row._id,
      });
    return null;
  },
});

export const deliver = internalAction({
  args: { id: v.id("hrNotificationOutbox") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const job = await ctx.runMutation(internal.hr.requestOutbox.claim, args);
    if (job === null) return null;
    let error: string | undefined;
    const value = process.env[job.variableName];
    const call =
      value && channelVariableAllowed(job.variableName, job.orgId)
        ? channelCall(job, value, job)
        : null;
    if (call === null) error = "CHANNEL_NOT_CONFIGURED";
    else
      try {
        const response = await fetch(call.url, {
          method: "POST",
          headers: call.headers,
          body: call.body,
          redirect: "error",
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
        if (!response.ok) error = `HTTP_${response.status}`;
      } catch {
        // The provider's message may echo the address, so it is not kept.
        error = "SEND_FAILED";
      }
    await ctx.runMutation(internal.hr.requestOutbox.settle, {
      id: args.id,
      attempt: job.attempt,
      ...(error === undefined ? {} : { error }),
    });
    return null;
  },
});
