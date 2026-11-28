/**
 * Saved AI usage report views: an explicit, organization-scoped record of
 * pinned dates, the organization timezone at save time, and the report
 * filters (including user and warehouse) that public links never carry.
 *
 * A view is addressed only by an opaque random `viewKey` and is read through
 * the organization-scoped index, so another tenant's key resolves to
 * nothing. Create and read both require `aiUsage.read` and, from current
 * clients, the expected Clerk organization and actor. A missing, foreign or
 * malformed key answers `VIEW_UNAVAILABLE`; it never reveals whether a view
 * exists elsewhere. Views hold IDs, not names: labels come from the
 * permission-checked label lookup when the report renders.
 */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { reportRange } from "../model/aiUsage/metrics";
import { NAVIGATION_PERMISSION } from "../model/authorization/navigationPermissions";
import {
  feature,
  reportScopeArgs,
  reportScopePreconditions,
} from "./validators";

const READ = NAVIGATION_PERMISSION.aiUsage;
const TABLE = "aiUsageReportViews" as const;
/** Views one member may keep in an organization; creation stops beyond it. */
export const MAX_VIEWS_PER_ACTOR = 100;
/** Bound on stored free-text dimensions (model and environment names). */
export const MAX_DIMENSION_LENGTH = 200;
const VIEW_KEY = /^[0-9a-f]{32}$/;

type View = Doc<"aiUsageReportViews">;
/** Every stored field that defines what a view shows. */
const VIEW_FIELDS = [
  "timezone",
  "from",
  "to",
  "feature",
  "actorUserId",
  "warehouseId",
  "requestedModel",
  "environment",
  "group",
  "sort",
] as const satisfies readonly (keyof View)[];

export const viewGroup = v.union(
  v.literal("detail"),
  v.literal("user"),
  v.literal("warehouse"),
  v.literal("feature"),
  v.literal("model"),
);
export const viewSort = v.union(v.literal("usd"), v.literal("calls"));

const viewArgs = {
  ...reportScopeArgs,
  /**
   * The timezone of the report whose dates are being pinned. Required at
   * runtime (optional in the validator so the published contract only
   * grows): the dates are local to it, so a missing or different value is a
   * conflict, never a silent reinterpretation in today's timezone.
   */
  expectedTimezone: v.optional(v.string()),
  from: v.string(),
  to: v.string(),
  feature: v.optional(feature),
  actorUserId: v.optional(v.string()),
  warehouseId: v.optional(v.string()),
  requestedModel: v.optional(v.string()),
  environment: v.optional(v.string()),
  group: v.optional(viewGroup),
  sort: v.optional(viewSort),
};

const textProblem = (value: string | undefined) =>
  value !== undefined &&
  (value.length === 0 ||
    value.length > MAX_DIMENSION_LENGTH ||
    value.trim() !== value);

export const create = mutationWithOrg({
  args: viewArgs,
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: TABLE },
  handler: async (ctx, args) => {
    const timezone = ctx.tenant.organization.settings.timezone;
    if (args.expectedTimezone !== timezone)
      return { ok: false as const, code: "VIEW_TIMEZONE_CHANGED" as const };
    const range = reportRange(timezone, Date.now(), {
      from: args.from,
      to: args.to,
    });
    // Exact canonical dates only: the stored text is what was validated.
    if (
      !range.ok ||
      range.value.from !== args.from ||
      range.value.to !== args.to
    )
      return { ok: false as const, code: "VIEW_DATES_INVALID" as const };
    if (textProblem(args.requestedModel) || textProblem(args.environment))
      return { ok: false as const, code: "VIEW_FILTER_INVALID" as const };
    // User and warehouse must belong to this organization; the refusal is
    // the same whether an ID is malformed, foreign or unknown.
    if (args.actorUserId !== undefined) {
      const member = await ctx.members.get(args.actorUserId).catch(() => null);
      if (!member)
        return { ok: false as const, code: "VIEW_FILTER_INVALID" as const };
    }
    if (args.warehouseId !== undefined) {
      const warehouse = await ctx.tenantDb
        .get<Doc<"warehouses">>("warehouses", args.warehouseId)
        .catch(() => null);
      if (!warehouse)
        return { ok: false as const, code: "VIEW_FILTER_INVALID" as const };
    }
    const actor = ctx.tenant.actor._id;
    const stored = {
      timezone,
      from: args.from,
      to: args.to,
      ...(args.feature ? { feature: args.feature } : {}),
      ...(args.actorUserId ? { actorUserId: args.actorUserId } : {}),
      ...(args.warehouseId ? { warehouseId: args.warehouseId } : {}),
      ...(args.requestedModel ? { requestedModel: args.requestedModel } : {}),
      ...(args.environment ? { environment: args.environment } : {}),
      group: args.group ?? "detail",
      sort: args.sort ?? "usd",
    };
    const existing = await ctx.tenantDb
      .byIndex<View>(TABLE, "by_orgId_createdByUserId", [
        { field: "createdByUserId", value: actor },
      ])
      .take(MAX_VIEWS_PER_ACTOR);
    // Saving the same view again reuses this member's existing key: it uses
    // no allowance and works even at the limit. Only the member's own views
    // are compared, so nothing about another member's views is revealed.
    const same = existing.find((view) =>
      VIEW_FIELDS.every(
        (field) => view[field] === (stored as Partial<View>)[field],
      ),
    );
    if (same) return { ok: true as const, viewKey: same.viewKey, reused: true };
    if (existing.length >= MAX_VIEWS_PER_ACTOR)
      return { ok: false as const, code: "VIEW_LIMIT_REACHED" as const };
    const viewKey = crypto.randomUUID().replaceAll("-", "");
    await ctx.tenantDb.insert(TABLE, {
      viewKey,
      createdByUserId: actor,
      createdAt: Date.now(),
      ...stored,
    });
    return { ok: true as const, viewKey, reused: false };
  },
});

export const get = queryWithOrg({
  args: { ...reportScopeArgs, viewKey: v.string() },
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: TABLE },
  handler: async (ctx, args) => {
    const unavailable = {
      ok: false as const,
      code: "VIEW_UNAVAILABLE" as const,
    };
    if (!VIEW_KEY.test(args.viewKey)) return unavailable;
    const view = await ctx.tenantDb
      .byIndex<View>(TABLE, "by_orgId_viewKey", [
        { field: "viewKey", value: args.viewKey },
      ])
      .first();
    if (!view) return unavailable;
    // A view whose user or warehouse no longer belongs to this organization
    // no longer describes a permitted filter: it answers like a missing key
    // and returns none of its stored values.
    if (
      view.actorUserId !== undefined &&
      !(await ctx.members.get(view.actorUserId).catch(() => null))
    )
      return unavailable;
    if (
      view.warehouseId !== undefined &&
      !(await ctx.tenantDb
        .get<Doc<"warehouses">>("warehouses", view.warehouseId)
        .catch(() => null))
    )
      return unavailable;
    // Dates were pinned in the organization's timezone; a changed timezone
    // would silently shift them, so the view is refused instead.
    if (view.timezone !== ctx.tenant.organization.settings.timezone)
      return { ok: false as const, code: "VIEW_TIMEZONE_CHANGED" as const };
    return {
      ok: true as const,
      view: {
        timezone: view.timezone,
        from: view.from,
        to: view.to,
        feature: view.feature ?? null,
        actorUserId: view.actorUserId ?? null,
        warehouseId: view.warehouseId ?? null,
        requestedModel: view.requestedModel ?? null,
        environment: view.environment ?? null,
        group: view.group,
        sort: view.sort,
      },
    };
  },
});
