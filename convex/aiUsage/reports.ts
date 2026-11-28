import { v } from "convex/values";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import type { Doc } from "../_generated/dataModel";
import { NAVIGATION_PERMISSION } from "../model/authorization/navigationPermissions";
import {
  addMetrics,
  contribution,
  EMPTY_METRICS,
  reportRange,
  type Metrics,
  type ReportRange,
} from "../model/aiUsage/metrics";
import { FEATURES, MAX_ATTEMPTS, type Feature } from "../model/aiUsage/usage";
import { DAY_REVISION_SHARDS } from "./projection";
import {
  feature,
  reportScopeArgs,
  reportScopePreconditions,
} from "./validators";

const READ = NAVIGATION_PERMISSION.aiUsage;
const CONFIGURE = NAVIGATION_PERMISSION.aiUsageConfigure;
/** Report label lookups are bounded independently of the rows read. */
const MAX_ACTOR_LABELS = 200;
const MAX_WAREHOUSE_LABELS = 100;

const filters = {
  feature: v.optional(feature),
  actorUserId: v.optional(v.id("users")),
  warehouseId: v.optional(v.id("warehouses")),
  requestedModel: v.optional(v.string()),
  environment: v.optional(v.string()),
};
const rangeArgs = {
  period: v.optional(v.union(v.literal("month"), v.literal("today"))),
  from: v.optional(v.string()),
  to: v.optional(v.string()),
};
type Dimensions = Pick<
  Doc<"aiUsageOperations">,
  "feature" | "actorUserId" | "warehouseId" | "requestedModel" | "environment"
>;
type Filter = { [K in keyof Dimensions]?: Dimensions[K] | undefined };
function matches(row: Dimensions, filter: Filter) {
  return (Object.keys(filter) as (keyof Dimensions)[]).every(
    (key) => filter[key] === undefined || filter[key] === row[key],
  );
}
const filterOf = (args: Filter): Filter => ({
  feature: args.feature,
  actorUserId: args.actorUserId,
  warehouseId: args.warehouseId,
  requestedModel: args.requestedModel,
  environment: args.environment,
});
const rangeOf = (
  ctx: TenantFunctionContext,
  args: {
    readonly period?: "month" | "today" | undefined;
    readonly from?: string | undefined;
    readonly to?: string | undefined;
  },
) =>
  reportRange(ctx.tenant.organization.settings.timezone, Date.now(), {
    ...(args.period === undefined ? {} : { period: args.period }),
    ...(args.from === undefined ? {} : { from: args.from }),
    ...(args.to === undefined ? {} : { to: args.to }),
  });

/** Display names of the actors and warehouses that appear in usage rows only. */
async function dimensionLabels(
  ctx: TenantFunctionContext,
  actorIds: Iterable<string>,
  warehouseIds: Iterable<string>,
) {
  const users: { id: string; name: string }[] = [];
  for (const id of [...new Set(actorIds)].slice(0, MAX_ACTOR_LABELS)) {
    const member = await ctx.members.get(id);
    if (member) users.push({ id, name: member.displayName });
  }
  const warehouses: { id: string; name: string }[] = [];
  for (const id of [...new Set(warehouseIds)].slice(0, MAX_WAREHOUSE_LABELS)) {
    const warehouse = await ctx.tenantDb.get<Doc<"warehouses">>(
      "warehouses",
      id,
    );
    if (warehouse) warehouses.push({ id, name: warehouse.name });
  }
  return { users, warehouses };
}

/**
 * What the AI usage report may show this member. Organization-scoped and
 * independent of warehouse access, so a usage-only role can reach the page.
 * Display only: every report function authorizes itself.
 */
export const access = queryWithOrg({
  args: reportScopeArgs,
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: "aiCostSettings" },
  handler: async (ctx) => ({
    permissions: await grantedPermissionsAmong(ctx, [READ, CONFIGURE]),
    organizationName: ctx.tenant.organization.name,
    timezone: ctx.tenant.organization.settings.timezone,
  }),
});

export const summary = queryWithOrg({
  args: {
    refreshKey: v.optional(v.number()),
    // Discriminator for a fresh subscription after a failed report.
    retryKey: v.optional(v.number()),
    ...reportScopeArgs,
    ...rangeArgs,
    ...filters,
  },
  permissionCode: READ,
  target: { table: "aiUsageDailySummaries" },
  preconditions: reportScopePreconditions,
  handler: async (ctx, args) => {
    const ranged = rangeOf(ctx, args);
    if (!ranged.ok) return { error: "DATE_RANGE_OR_TIMEZONE_INVALID" as const };
    const range = ranged.value;
    const filter = filterOf(args);
    let byFeature = Object.fromEntries(
      FEATURES.map((kind) => [kind, EMPTY_METRICS]),
    ) as Record<Feature, Metrics>;
    const breakdown = new Map<string, Dimensions & { metrics: Metrics }>();
    let complete = true,
      invalid = false,
      rowsRead = 0;
    const models = new Set<string>(),
      environments = new Set<string>(),
      actorIds = new Set<string>(),
      warehouseIds = new Set<string>();
    const accumulate = (row: Dimensions, metrics: unknown) => {
      models.add(row.requestedModel);
      environments.add(row.environment);
      actorIds.add(row.actorUserId);
      if (row.warehouseId) warehouseIds.add(row.warehouseId);
      if (!matches(row, filter)) return;
      const total = addMetrics(byFeature[row.feature], metrics);
      const key = JSON.stringify([
        row.feature,
        row.actorUserId,
        row.warehouseId ?? "",
        row.requestedModel,
        row.environment,
      ]);
      const existing = breakdown.get(key);
      const grouped = addMetrics(existing?.metrics ?? EMPTY_METRICS, metrics);
      if (!total.ok || !grouped.ok) {
        invalid = true;
        return;
      }
      byFeature = { ...byFeature, [row.feature]: total.value };
      breakdown.set(key, {
        feature: row.feature,
        actorUserId: row.actorUserId,
        ...(row.warehouseId ? { warehouseId: row.warehouseId } : {}),
        requestedModel: row.requestedModel,
        environment: row.environment,
        metrics: grouped.value,
      });
    };
    for (const utcDay of range.utcDays) {
      if (rowsRead >= 3000) {
        complete = false;
        break;
      }
      const fullDay =
        utcDay * 86400000 >= range.start &&
        (utcDay + 1) * 86400000 <= range.end;
      try {
        if (fullDay) {
          const rows = await ctx.tenantDb
            .byIndex<Doc<"aiUsageDailySummaries">>(
              "aiUsageDailySummaries",
              "by_orgId_utcDay",
              [{ field: "utcDay", value: utcDay }],
            )
            .all(Math.min(1000, 3000 - rowsRead));
          rowsRead += rows.length;
          for (const row of rows) accumulate(row, row);
        } else {
          const rows = await ctx.tenantDb
            .byIndex<Doc<"aiUsageOperations">>(
              "aiUsageOperations",
              "by_orgId_utcDay_startedAt",
              [{ field: "utcDay", value: utcDay }],
            )
            .all(Math.min(1000, 3000 - rowsRead));
          rowsRead += rows.length;
          for (const row of rows)
            if (row.startedAt >= range.start && row.startedAt < range.end) {
              const metrics = contribution(row);
              if (metrics.ok) accumulate(row, metrics.value);
              else invalid = true;
            }
        }
      } catch (error) {
        // An explicit partial report is preferable to a silently truncated total.
        if (
          !(error instanceof Error) ||
          !("code" in error) ||
          error.code !== "CAPACITY_DATA_LIMIT"
        )
          throw error;
        complete = false;
        // The refused indexed read already consumed its limit plus a probe.
        // Stop here: rejected rows must not bypass the overall read budget.
        break;
      }
    }
    // A malformed stored aggregate is refused, never shown as a smaller total.
    if (invalid) return { error: "AI_USAGE_AGGREGATE_INVALID" as const };
    const first = (
      await ctx.tenantDb
        .byIndex<Doc<"aiUsageOperations">>(
          "aiUsageOperations",
          "by_orgId_utcDay_startedAt",
        )
        .take(1)
    )[0];
    const labels = await dimensionLabels(ctx, actorIds, warehouseIds);
    return {
      range,
      complete,
      byFeature,
      models: Array.from(models),
      environments: Array.from(environments),
      breakdown: Array.from(breakdown.values()),
      trackingStartedAt: first?.startedAt ?? null,
      users: labels.users,
      warehouses: labels.warehouses,
    };
  },
});

/** Rows one staged breakdown request reads from one UTC day. */
export const BREAKDOWN_PAGE_ROWS = 100;

/** The day's revision: the sum of its shards, read in this transaction. */
async function dayRevision(ctx: TenantFunctionContext, utcDay: number) {
  const rows = await ctx.tenantDb
    .byIndex<Doc<"aiUsageDayRevisions">>(
      "aiUsageDayRevisions",
      "by_orgId_utcDay_shard",
      [{ field: "utcDay", value: utcDay }],
    )
    .take(DAY_REVISION_SHARDS);
  return rows.reduce((sum, row) => sum + row.revision, 0);
}

/**
 * One bounded page of the breakdown's detail rows for one UTC day of the
 * range, with that day's revision read in the same transaction. Full days
 * read their daily summaries; boundary days read operations inside the
 * range, exactly as `summary` does. A client staging several requests can
 * only call the result exact after `breakdownRevisions` confirms every
 * day's revision is unchanged since its pages were read.
 */
export const breakdownPage = queryWithOrg({
  args: {
    ...reportScopeArgs,
    ...rangeArgs,
    ...filters,
    expectedTimezone: v.optional(v.string()),
    dayIndex: v.number(),
    cursor: v.optional(v.string()),
  },
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: "aiUsageDailySummaries" },
  handler: async (ctx, args) => {
    if (args.expectedTimezone !== ctx.tenant.organization.settings.timezone)
      return { error: "TIMEZONE_CHANGED" as const };
    const ranged = rangeOf(ctx, args);
    if (!ranged.ok) return { error: "DATE_RANGE_OR_TIMEZONE_INVALID" as const };
    const range = ranged.value;
    const utcDay = range.utcDays[args.dayIndex];
    if (!Number.isSafeInteger(args.dayIndex) || utcDay === undefined)
      return { error: "DAY_INVALID" as const };
    const revision = await dayRevision(ctx, utcDay);
    const filter = filterOf(args);
    const fullDay =
      utcDay * 86400000 >= range.start && (utcDay + 1) * 86400000 <= range.end;
    const rows = new Map<string, Dimensions & { metrics: Metrics }>();
    const add = (row: Dimensions, metrics: unknown) => {
      if (!matches(row, filter)) return true;
      const key = JSON.stringify([
        row.feature,
        row.actorUserId,
        row.warehouseId ?? "",
        row.requestedModel,
        row.environment,
      ]);
      const sum = addMetrics(rows.get(key)?.metrics ?? EMPTY_METRICS, metrics);
      if (!sum.ok) return false;
      rows.set(key, {
        feature: row.feature,
        actorUserId: row.actorUserId,
        ...(row.warehouseId ? { warehouseId: row.warehouseId } : {}),
        requestedModel: row.requestedModel,
        environment: row.environment,
        metrics: sum.value,
      });
      return true;
    };
    const window = {
      limit: BREAKDOWN_PAGE_ROWS,
      ...(args.cursor ? { cursor: args.cursor } : {}),
    };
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
      for (const row of read.page) valid = add(row, row) && valid;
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
        if (row.startedAt >= range.start && row.startedAt < range.end) {
          const metrics = contribution(row);
          valid = metrics.ok && add(row, metrics.value) && valid;
        }
      page = read;
    }
    // A malformed stored aggregate is refused, never shown as a smaller total.
    if (!valid) return { error: "AI_USAGE_AGGREGATE_INVALID" as const };
    // A page Convex had to cut short is not a complete page of the day: the
    // read stops as incomplete rather than follow or skip part of it.
    if (page.pageStatus === "SplitRequired")
      return { error: "PAGE_INCOMPLETE" as const };
    return {
      timezone: range.timezone,
      utcDay,
      revision,
      rows: Array.from(rows.values()),
      continueCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

/** Every range day's revision, read together in one transaction. */
export const breakdownRevisions = queryWithOrg({
  args: {
    ...reportScopeArgs,
    ...rangeArgs,
    expectedTimezone: v.optional(v.string()),
  },
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: "aiUsageDailySummaries" },
  handler: async (ctx, args) => {
    if (args.expectedTimezone !== ctx.tenant.organization.settings.timezone)
      return { error: "TIMEZONE_CHANGED" as const };
    const ranged = rangeOf(ctx, args);
    if (!ranged.ok) return { error: "DATE_RANGE_OR_TIMEZONE_INVALID" as const };
    const revisions: number[] = [];
    for (const utcDay of ranged.value.utcDays)
      revisions.push(await dayRevision(ctx, utcDay));
    // The query's own transaction time: the snapshot is exact as of it.
    return { revisions, verifiedAt: Date.now() };
  },
});

/** Operations shown per request, and index rows one request may read. */
export const RECENT_PAGE_SIZE = 25;
export const RECENT_SCAN_LIMIT = 99;

type RecentCursor = { readonly day: number; readonly cursor: string | null };
function readRecentCursor(
  raw: string | undefined,
  range: ReportRange,
): RecentCursor | null | undefined {
  const lastDay = range.utcDays[range.utcDays.length - 1]!;
  if (raw === undefined) return { day: lastDay, cursor: null };
  if (raw.length > 4200) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    !range.utcDays.includes(value[0]) ||
    (value[1] !== null && (typeof value[1] !== "string" || !value[1]))
  )
    return undefined;
  return { day: value[0] as number, cursor: value[1] as string | null };
}

/**
 * Recent operations of the selected range and filters, newest first. Each
 * request walks the UTC-day index backwards from its cursor and reads at most
 * RECENT_SCAN_LIMIT rows (plus one probe row), so a sparse filter may answer
 * a short page with a cursor to continue; it never scans the lifetime ledger.
 */
export const recent = queryWithOrg({
  args: {
    refreshKey: v.optional(v.number()),
    ...reportScopeArgs,
    ...rangeArgs,
    ...filters,
    cursor: v.optional(v.string()),
  },
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: "aiUsageOperations" },
  handler: async (ctx, args) => {
    const ranged = rangeOf(ctx, args);
    if (!ranged.ok) return { error: "DATE_RANGE_OR_TIMEZONE_INVALID" as const };
    const range = ranged.value;
    const position = readRecentCursor(args.cursor, range);
    if (!position) return { error: "CURSOR_INVALID" as const };
    const filter = filterOf(args);
    const rows: Doc<"aiUsageOperations">[] = [];
    const collect = (page: readonly Doc<"aiUsageOperations">[]) => {
      for (const row of page)
        if (
          row.startedAt >= range.start &&
          row.startedAt < range.end &&
          matches(row, filter)
        )
          rows.push(row);
    };
    const dayReader = (day: number) =>
      ctx.tenantDb.byIndex<Doc<"aiUsageOperations">>(
        "aiUsageOperations",
        "by_orgId_utcDay_startedAt",
        [{ field: "utcDay", value: day }],
      );
    const previous = (day: number): RecentCursor | null => {
      const index = range.utcDays.indexOf(day);
      return index > 0
        ? { day: range.utcDays[index - 1]!, cursor: null }
        : null;
    };
    // Convex allows one paginated read per query. The first day of a request
    // is paginated from its cursor; later days are read whole with a bounded
    // `take` only when they fit the remaining scan budget, else the next
    // request starts there.
    let next: RecentCursor | null = position,
      scanned = 0,
      paginated = false;
    // Unfiltered, every row matches: read only what the page still needs.
    const filtered = Object.values(filter).some((value) => value !== undefined);
    while (
      next &&
      rows.length < RECENT_PAGE_SIZE &&
      scanned < RECENT_SCAN_LIMIT
    ) {
      const room = Math.min(
        RECENT_SCAN_LIMIT - scanned,
        filtered ? RECENT_SCAN_LIMIT : RECENT_PAGE_SIZE - rows.length,
      );
      const { day, cursor }: RecentCursor = next;
      if (!paginated) {
        paginated = true;
        const page = await dayReader(day).page({
          limit: room,
          order: "desc",
          ...(cursor ? { cursor } : {}),
        });
        scanned += page.page.length;
        collect(page.page);
        if (!page.isDone && page.continueCursor) {
          next = { day, cursor: page.continueCursor };
          break;
        }
      } else {
        const whole = await dayReader(day).take(room + 1, "desc");
        if (whole.length > room) break;
        scanned += whole.length;
        collect(whole);
      }
      next = previous(day);
    }
    const labels = await dimensionLabels(
      ctx,
      rows.map((row) => row.actorUserId),
      rows.flatMap((row) => (row.warehouseId ? [row.warehouseId] : [])),
    );
    const items = [];
    for (const row of rows) {
      const attempts = await ctx.tenantDb
        .byIndex<Doc<"aiUsageEvents">>(
          "aiUsageEvents",
          "by_orgId_operationId_attemptNo",
          [{ field: "operationId", value: row.operationId }],
        )
        .all(MAX_ATTEMPTS);
      items.push({
        operationId: row.operationId,
        startedAt: row.startedAt,
        feature: row.feature,
        environment: row.environment,
        actorUserId: row.actorUserId,
        actorName:
          labels.users.find((user) => user.id === row.actorUserId)?.name ??
          null,
        warehouseId: row.warehouseId ?? null,
        warehouseName:
          labels.warehouses.find((w) => w.id === row.warehouseId)?.name ?? null,
        requestedModel: row.requestedModel,
        actualModels: [
          ...new Set(attempts.flatMap((a) => a.actualModel ?? [])),
        ],
        status: row.status,
        attemptCount: row.attemptCount,
        knownCostUsdNano: row.knownCostUsdNano,
        hasEstimatedCost: attempts.some((a) => a.billingStatus === "ESTIMATED"),
        unknownAttemptCount: row.unknownAttemptCount,
        durationMs: row.durationMs,
      });
    }
    return {
      timezone: range.timezone,
      items,
      continueCursor: next ? JSON.stringify([next.day, next.cursor]) : null,
    };
  },
});

/** One indexed UTC day per cursor: the export never scans the lifetime ledger. */
export const operations = queryWithOrg({
  args: {
    utcDay: v.number(),
    from: v.string(),
    to: v.string(),
    cursor: v.optional(v.string()),
    /**
     * The timezone the export froze its dates in. Current clients send it on
     * every page; a different organization timezone would read other rows
     * under the same dates, so that page answers TIMEZONE_CHANGED instead.
     */
    expectedTimezone: v.optional(v.string()),
    ...reportScopeArgs,
    ...filters,
  },
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: "aiUsageOperations" },
  handler: async (ctx, args) => {
    if (
      args.expectedTimezone !== undefined &&
      args.expectedTimezone !== ctx.tenant.organization.settings.timezone
    )
      return { error: "TIMEZONE_CHANGED" as const };
    const ranged = rangeOf(ctx, args);
    if (!ranged.ok || !ranged.value.utcDays.includes(args.utcDay))
      throw new Error("DATE_RANGE_INVALID");
    const range = ranged.value;
    const page = await ctx.tenantDb
      .byIndex<Doc<"aiUsageOperations">>(
        "aiUsageOperations",
        "by_orgId_utcDay_startedAt",
        [{ field: "utcDay", value: args.utcDay }],
      )
      .page({ limit: 100, ...(args.cursor ? { cursor: args.cursor } : {}) });
    const filter = filterOf(args);
    return {
      ...page,
      page: page.page.filter(
        (row) =>
          row.startedAt >= range.start &&
          row.startedAt < range.end &&
          matches(row, filter),
      ),
    };
  },
});
export const attempts = queryWithOrg({
  args: { operationId: v.string(), ...reportScopeArgs },
  preconditions: reportScopePreconditions,
  permissionCode: READ,
  target: { table: "aiUsageEvents" },
  handler: (ctx, args) =>
    ctx.tenantDb
      .byIndex<Doc<"aiUsageEvents">>(
        "aiUsageEvents",
        "by_orgId_operationId_attemptNo",
        [{ field: "operationId", value: args.operationId }],
      )
      .all(MAX_ATTEMPTS),
});
/**
 * Retired. Baht estimates now use the automatic daily USD/THB rate and
 * OpenRouter's published card funding policy, loaded by the web server. The
 * mutation stays registered so a tab still running the previous frontend
 * gets an explicit refusal instead of a missing function; it writes nothing.
 * Saved `aiCostSettings` rows are history only and are never read as
 * automatic data.
 */
export const configure = mutationWithOrg({
  args: { usdThbRate: v.number(), feePercent: v.number(), source: v.string() },
  permissionCode: CONFIGURE,
  target: { table: "aiCostSettings" },
  handler: async () => ({ ok: false as const, code: "SETTINGS_RETIRED" }),
});
