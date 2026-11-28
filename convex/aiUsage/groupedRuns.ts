/**
 * Grouped breakdowns built on the server for capped reports (UX-116).
 *
 * A run belongs to the member who started it in this organization. Each
 * `step` reads one bounded page (at most PAGE_ROWS detail rows) and folds it
 * into per-group totals stored on the run, so the browser never receives
 * the detail rows: `page` returns one page of groups, sorted on the server.
 *
 * Consistency: every page records its day's revision (the sum of the day's
 * revision shards, read in the same transaction). A day whose revision moves
 * between its pages is read again; after the last day a final step reads
 * every day's revision in one transaction. Only a full match marks the run
 * READY, exact as of that transaction's time. A mismatch restarts the run;
 * after MAX_ROUNDS it ends CHANGING. No terminal state other than READY is
 * presented as exact.
 */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { NAVIGATION_PERMISSION } from "../model/authorization/navigationPermissions";
import {
  addMetrics,
  contribution,
  EMPTY_METRICS,
  METRIC_KEYS,
  type Metrics,
} from "../model/aiUsage/metrics";
import {
  compareGroupMetrics,
  groupKeyOf,
  type GroupBy,
} from "../model/aiUsage/grouping";
import {
  dayRevision,
  filterOf,
  filters,
  matches,
  rangeOf,
  type Dimensions,
} from "./reportScope";
import { groupBy as groupByValidator } from "./schema";
import { reportScopeArgs, reportScopePreconditions } from "./validators";

const READ = NAVIGATION_PERMISSION.aiUsage;
const TABLE = "aiUsageGroupedRuns" as const;
export const GROUPED_RUN_LIMITS = Object.freeze({
  /** Detail rows one step reads (the tenant index page limit). */
  pageRows: 100,
  /** Steps one run may take before it ends TOO_LARGE. */
  maxSteps: 400,
  /** Full validation rounds before a run ends CHANGING. */
  maxRounds: 3,
  /** Groups one run may hold; keeps the run document well under 1 MiB. */
  maxGroups: 500,
  /** A run expires this long after it starts. */
  ttlMs: 15 * 60_000,
  /** Live runs one member keeps per organization; a new one evicts the oldest. */
  maxLivePerMember: 3,
  /** Expired runs one start removes. */
  cleanupPerStart: 20,
});
const PAGE_SIZES = [25, 50, 100] as const;

type Run = Doc<"aiUsageGroupedRuns">;
type StoredGroup = Run["groups"][number];
type Group = {
  readonly key: string;
  readonly dims: Partial<Dimensions>;
  readonly metrics: Metrics;
};

const metricsOf = (stored: StoredGroup): Metrics =>
  Object.fromEntries(METRIC_KEYS.map((key) => [key, stored[key]])) as Metrics;
const fromStored = (stored: StoredGroup): Group => {
  const dims: Record<string, string> = {};
  for (const field of [
    "feature",
    "actorUserId",
    "warehouseId",
    "requestedModel",
    "environment",
  ] as const)
    if (stored[field]) dims[field] = stored[field];
  return {
    key: stored.key,
    dims: dims as Partial<Dimensions>,
    metrics: metricsOf(stored),
  };
};
const toStored = (group: Group): StoredGroup => ({
  key: group.key,
  ...group.dims,
  ...group.metrics,
});

/** Only the dimensions that define the group are kept. */
function dimsOf(row: Dimensions, by: GroupBy): Partial<Dimensions> {
  if (by === "user") return { actorUserId: row.actorUserId };
  if (by === "warehouse")
    return row.warehouseId ? { warehouseId: row.warehouseId } : {};
  if (by === "feature") return { feature: row.feature };
  if (by === "model") return { requestedModel: row.requestedModel };
  return {
    feature: row.feature,
    actorUserId: row.actorUserId,
    ...(row.warehouseId ? { warehouseId: row.warehouseId } : {}),
    requestedModel: row.requestedModel,
    environment: row.environment,
  };
}

/** Adds `metrics` to the group of `row`; false on an invalid aggregate. */
function fold(
  groups: Map<string, Group>,
  row: Dimensions,
  metrics: unknown,
  by: GroupBy,
): boolean {
  const key = groupKeyOf(row, by);
  const existing = groups.get(key);
  const sum = addMetrics(existing?.metrics ?? EMPTY_METRICS, metrics);
  if (!sum.ok) return false;
  groups.set(key, {
    key,
    dims: existing?.dims ?? dimsOf(row, by),
    metrics: sum.value,
  });
  return true;
}

async function ownRun(ctx: TenantFunctionContext, runKey: string) {
  if (!/^[0-9a-f]{32}$/.test(runKey)) return null;
  const run = await ctx.tenantDb
    .byIndex<Run>(TABLE, "by_orgId_runKey", [
      { field: "runKey", value: runKey },
    ])
    .first();
  // Another member's run answers exactly like a missing one.
  return run && run.createdByUserId === ctx.tenant.actor._id ? run : null;
}

export const start = mutationWithOrg({
  args: {
    ...reportScopeArgs,
    ...filters,
    from: v.string(),
    to: v.string(),
    /** The answered report's timezone; required at runtime. */
    expectedTimezone: v.optional(v.string()),
    groupBy: groupByValidator,
  },
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: TABLE },
  handler: async (ctx, args) => {
    const timezone = ctx.tenant.organization.settings.timezone;
    if (args.expectedTimezone !== timezone)
      return { ok: false as const, code: "TIMEZONE_CHANGED" as const };
    const ranged = rangeOf(ctx, { from: args.from, to: args.to });
    if (
      !ranged.ok ||
      ranged.value.from !== args.from ||
      ranged.value.to !== args.to
    )
      return { ok: false as const, code: "RANGE_INVALID" as const };
    const filter = filterOf(args);
    const now = Date.now();
    const actor = ctx.tenant.actor._id;
    const criteriaKey = JSON.stringify([
      args.from,
      args.to,
      timezone,
      args.groupBy,
      filter,
    ]);
    const mine = await ctx.tenantDb
      .byIndex<Run>(TABLE, "by_orgId_createdByUserId_createdAt", [
        { field: "createdByUserId", value: actor },
      ])
      .take(100);
    let removed = 0;
    const live: Run[] = [];
    for (const run of mine)
      if (run.expiresAt <= now) {
        if (removed++ < GROUPED_RUN_LIMITS.cleanupPerStart)
          await ctx.tenantDb.delete(TABLE, run._id);
      } else live.push(run);
    const same = live.find(
      (run) =>
        run.criteriaKey === criteriaKey &&
        (run.status === "BUILDING" || run.status === "READY"),
    );
    if (same) return { ok: true as const, runKey: same.runKey, reused: true };
    // Oldest first (index order): evict beyond the per-member bound.
    for (const run of live.slice(
      0,
      Math.max(0, live.length - GROUPED_RUN_LIMITS.maxLivePerMember + 1),
    ))
      await ctx.tenantDb.delete(TABLE, run._id);
    const runKey = crypto.randomUUID().replaceAll("-", "");
    await ctx.tenantDb.insert(TABLE, {
      runKey,
      createdByUserId: actor,
      createdAt: now,
      expiresAt: now + GROUPED_RUN_LIMITS.ttlMs,
      criteriaKey,
      from: args.from,
      to: args.to,
      timezone,
      ...Object.fromEntries(
        Object.entries(filter).filter(([, value]) => value !== undefined),
      ),
      groupBy: args.groupBy,
      status: "BUILDING",
      round: 0,
      steps: 0,
      dayCount: ranged.value.utcDays.length,
      dayIndex: 0,
      dayRevisions: [],
      groups: [],
      dayGroups: [],
    });
    return { ok: true as const, runKey, reused: false };
  },
});

const progressOf = (
  run: Pick<Run, "status" | "dayIndex" | "dayCount" | "steps" | "round">,
) => ({
  status: run.status,
  dayIndex: run.dayIndex,
  dayCount: run.dayCount,
  steps: run.steps,
  round: run.round,
});

export const step = mutationWithOrg({
  args: { ...reportScopeArgs, runKey: v.string() },
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: TABLE },
  handler: async (ctx, args) => {
    const run = await ownRun(ctx, args.runKey);
    if (!run) return { ok: false as const, code: "NOT_FOUND" as const };
    if (run.expiresAt <= Date.now())
      return { ok: false as const, code: "EXPIRED" as const };
    if (run.status !== "BUILDING")
      return { ok: true as const, ...progressOf(run) };
    const end = async (status: Run["status"]) => {
      await ctx.tenantDb.patch(TABLE, run._id, {
        status,
        groups: [],
        dayGroups: [],
      });
      return { ok: true as const, ...progressOf({ ...run, status }) };
    };
    if (ctx.tenant.organization.settings.timezone !== run.timezone)
      return end("TIMEZONE_CHANGED");
    if (run.steps >= GROUPED_RUN_LIMITS.maxSteps) return end("TOO_LARGE");
    const ranged = rangeOf(ctx, { from: run.from, to: run.to });
    if (!ranged.ok || ranged.value.utcDays.length !== run.dayCount)
      return end("INCOMPLETE");
    const range = ranged.value;
    const steps = run.steps + 1;

    if (run.dayIndex >= run.dayCount) {
      // Final check: every day's revision in this one transaction.
      const revisions: number[] = [];
      for (const utcDay of range.utcDays)
        revisions.push(await dayRevision(ctx, utcDay));
      const stable = revisions.every(
        (value, index) => value === run.dayRevisions[index],
      );
      if (stable) {
        const ready = {
          status: "READY" as const,
          steps,
          verifiedAt: Date.now(),
        };
        await ctx.tenantDb.patch(TABLE, run._id, { ...ready, dayGroups: [] });
        return { ok: true as const, ...progressOf({ ...run, ...ready }) };
      }
      if (run.round + 1 >= GROUPED_RUN_LIMITS.maxRounds) return end("CHANGING");
      const restart = {
        round: run.round + 1,
        steps,
        dayIndex: 0,
        cursor: undefined,
        dayRevision: undefined,
        dayRevisions: [],
        groups: [],
        dayGroups: [],
      };
      await ctx.tenantDb.patch(TABLE, run._id, restart);
      return { ok: true as const, ...progressOf({ ...run, ...restart }) };
    }

    const utcDay = range.utcDays[run.dayIndex]!;
    const revision = await dayRevision(ctx, utcDay);
    if (run.cursor !== undefined && revision !== run.dayRevision) {
      // The day changed between its pages: read it again from the start.
      const restart = {
        steps,
        cursor: undefined,
        dayRevision: undefined,
        dayGroups: [],
      };
      await ctx.tenantDb.patch(TABLE, run._id, restart);
      return { ok: true as const, ...progressOf({ ...run, ...restart }) };
    }
    const filter = filterOf(run);
    const dayGroups = new Map(
      run.dayGroups.map((stored) => [stored.key, fromStored(stored)]),
    );
    const window = {
      limit: GROUPED_RUN_LIMITS.pageRows,
      ...(run.cursor ? { cursor: run.cursor } : {}),
    };
    const fullDay =
      utcDay * 86400000 >= range.start && (utcDay + 1) * 86400000 <= range.end;
    let page: {
      isDone: boolean;
      continueCursor: string;
      pageStatus?: "SplitRecommended" | "SplitRequired" | null;
    };
    let valid = true;
    if (fullDay) {
      const read = await ctx.tenantDb
        .byIndex<Doc<"aiUsageDailySummaries">>(
          "aiUsageDailySummaries",
          "by_orgId_utcDay",
          [{ field: "utcDay", value: utcDay }],
        )
        .page(window);
      for (const row of read.page)
        if (matches(row, filter))
          valid = fold(dayGroups, row, row, run.groupBy) && valid;
      page = read;
    } else {
      const read = await ctx.tenantDb
        .byIndex<Doc<"aiUsageOperations">>(
          "aiUsageOperations",
          "by_orgId_utcDay_startedAt",
          [{ field: "utcDay", value: utcDay }],
        )
        .page(window);
      for (const row of read.page)
        if (
          row.startedAt >= range.start &&
          row.startedAt < range.end &&
          matches(row, filter)
        ) {
          const metrics = contribution(row);
          valid =
            metrics.ok &&
            fold(dayGroups, row, metrics.value, run.groupBy) &&
            valid;
        }
      page = read;
    }
    // A cut-short page or an invalid aggregate never becomes an exact total.
    if (!valid || page.pageStatus === "SplitRequired") return end("INCOMPLETE");
    const keys = new Set([
      ...run.groups.map((group) => group.key),
      ...dayGroups.keys(),
    ]);
    if (keys.size > GROUPED_RUN_LIMITS.maxGroups) return end("TOO_LARGE");
    if (!page.isDone) {
      const next = {
        steps,
        cursor: page.continueCursor,
        dayRevision: revision,
        dayGroups: [...dayGroups.values()].map(toStored),
      };
      await ctx.tenantDb.patch(TABLE, run._id, next);
      return { ok: true as const, ...progressOf({ ...run, ...next }) };
    }
    // The day is complete at `revision`: merge it into the run's groups.
    const groups = new Map(
      run.groups.map((stored) => [stored.key, fromStored(stored)]),
    );
    for (const group of dayGroups.values()) {
      const existing = groups.get(group.key);
      if (!existing) {
        groups.set(group.key, group);
        continue;
      }
      const sum = addMetrics(existing.metrics, group.metrics);
      if (!sum.ok) return end("INCOMPLETE");
      groups.set(group.key, { ...existing, metrics: sum.value });
    }
    const next = {
      steps,
      dayIndex: run.dayIndex + 1,
      cursor: undefined,
      dayRevision: undefined,
      dayRevisions: [...run.dayRevisions, revision],
      groups: [...groups.values()].map(toStored),
      dayGroups: [],
    };
    await ctx.tenantDb.patch(TABLE, run._id, next);
    return { ok: true as const, ...progressOf({ ...run, ...next }) };
  },
});

/**
 * The run's status and progress; once READY, one page of its groups sorted
 * on the server (the shared rule, then group key), with the exact total of
 * every group. Nothing but READY returns groups.
 */
export const page = queryWithOrg({
  args: {
    ...reportScopeArgs,
    runKey: v.string(),
    sort: v.union(v.literal("usd"), v.literal("calls")),
    page: v.number(),
    pageSize: v.number(),
  },
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: TABLE },
  handler: async (ctx, args) => {
    const run = await ownRun(ctx, args.runKey);
    if (!run) return { ok: false as const, code: "NOT_FOUND" as const };
    if (run.expiresAt <= Date.now())
      return { ok: false as const, code: "EXPIRED" as const };
    const size = PAGE_SIZES.find((value) => value === args.pageSize);
    if (size === undefined || !Number.isSafeInteger(args.page) || args.page < 0)
      return { ok: false as const, code: "PAGE_INVALID" as const };
    if (run.status !== "READY")
      return { ok: true as const, ...progressOf(run), groups: null };
    const compare = compareGroupMetrics(args.sort);
    const groups = run.groups
      .map(fromStored)
      .sort(
        (a, b) =>
          compare(a.metrics, b.metrics) ||
          (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
      );
    let total: Metrics = EMPTY_METRICS;
    for (const group of groups) {
      const sum = addMetrics(total, group.metrics);
      if (!sum.ok)
        return { ok: false as const, code: "AGGREGATE_INVALID" as const };
      total = sum.value;
    }
    const first = args.page * size;
    return {
      ok: true as const,
      ...progressOf(run),
      groupBy: run.groupBy,
      verifiedAt: run.verifiedAt ?? null,
      totalGroups: groups.length,
      total,
      groups: groups.slice(first, first + size).map((group) => ({
        key: group.key,
        ...group.dims,
        metrics: group.metrics,
      })),
    };
  },
});
