/** Typed HR self-service navigation for the authenticated organization. */
import { v } from "convex/values";

import { HR_PERMISSION } from "../lib/permissions";
import { actionWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { decideAssistant } from "../model/assistant/intent";
import { requestAssistantCategory } from "../lib/hrAssistantProvider";
import { timezoneOffsetMinutes, toLocal } from "../model/hr/calendar";
import { activePolicy } from "./policies";
import { orgClock } from "./shared";
import { leaveTypeValidator } from "./schema/policy";

const RATE_LIMIT = { key: "hr.assistant.ai", limit: 20, windowMs: 10 * 60_000 };

const actionValidator = v.object({
  target: v.union(
    v.literal("leave"),
    v.literal("correction"),
    v.literal("requests"),
    v.literal("tasks"),
    v.literal("announcements"),
    v.literal("holidays"),
    v.literal("payslips"),
    v.literal("profile"),
  ),
  leaveType: v.optional(leaveTypeValidator),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  date: v.optional(v.string()),
});

export const resolve = actionWithOrg({
  args: { text: v.string(), orgId: v.optional(v.string()) },
  returns: v.union(
    v.object({ kind: v.literal("result"), action: actionValidator }),
    v.object({ kind: v.literal("clarify"), actions: v.array(actionValidator) }),
    v.object({ kind: v.literal("needs_form") }),
    v.object({ kind: v.literal("unsupported") }),
    v.object({ kind: v.literal("rate_limited"), retryAfterMs: v.number() }),
  ),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrEmployees" },
  rateLimit: RATE_LIMIT,
  handler: async (ctx, args) => {
    const org = ctx.tenant.organization;
    if (
      args.orgId !== undefined &&
      args.orgId !== org._id &&
      args.orgId !== org.clerkOrganizationId
    )
      return { kind: "unsupported" as const };
    if (!ctx.quota?.allowed)
      return {
        kind: "rate_limited" as const,
        retryAfterMs: ctx.quota?.retryAfterMs ?? RATE_LIMIT.windowMs,
      };

    const offset = timezoneOffsetMinutes(org.settings.timezone);
    const today = offset.ok ? toLocal(Date.now(), offset.value).date : null;
    const decision = decideAssistant(args.text, today, "web");
    if (decision.providerInput === undefined) return decision.resolve();

    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    const model = process.env.OPENROUTER_SEARCH_MODEL?.trim();
    if (!apiKey || !model) return decision.resolve();
    const choice = await requestAssistantCategory({
      apiKey,
      model,
      signals: decision.providerInput,
      usage: ctx.aiUsage,
    }).catch(() => undefined);
    return decision.resolve(choice);
  },
});

// Self-only pages perform their own checks. These capabilities hide entries
// that cannot currently open a leave draft or the payslip list.
export const menu = queryWithOrg({
  args: { clockRefresh: v.optional(v.number()) },
  returns: v.object({ leave: v.boolean(), payslips: v.boolean() }),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrPolicyVersions" },
  handler: async (ctx) => {
    const clock = orgClock(ctx);
    if (!clock) return { leave: false, payslips: false };
    const [leave, payslips] = await Promise.all([
      activePolicy(ctx, "LEAVE", clock.today),
      activePolicy(ctx, "PAYSLIPS", clock.today),
    ]);
    return { leave: !!leave, payslips: !!payslips };
  },
});
