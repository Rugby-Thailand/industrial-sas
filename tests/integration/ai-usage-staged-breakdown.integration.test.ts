import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { DEFAULT_ORGANIZATION_SETTINGS } from "../../convex/lib/organizationDefaults";
import {
  EMPTY_METRICS,
  addMetrics,
  contribution,
} from "../../convex/model/aiUsage/metrics";
import {
  DAY_REVISION_SHARDS,
  applySummaryDelta,
  revisionShard,
} from "../../convex/aiUsage/projection";
import {
  readStagedBreakdown,
  type StagedBreakdownSource,
} from "../../src/features/aiUsage/stagedBreakdown";
import { groupBreakdown } from "../../src/features/aiUsage/report";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

const modules = {
  "../convex/lib/tenantFunctions.ts": () =>
    import("../../convex/lib/tenantFunctions"),
  "../convex/aiUsage/reports.ts": () => import("../../convex/aiUsage/reports"),
  "../convex/aiUsage/rebuild.ts": () => import("../../convex/aiUsage/rebuild"),
};
const DAY = 86_400_000;
const TZ = DEFAULT_ORGANIZATION_SETTINGS.timezone;
// Bangkok dates 2026-09-02 .. 2026-09-04: four UTC days, two of them partial.
const RANGE = { from: "2026-09-02", to: "2026-09-04" };
const firstFull = Date.parse("2026-09-02T00:00:00Z") / DAY;
const ACTORS = 70;
const MODELS = 15;
let world: ConvexTenantWorld;
const auth = () =>
  world.t.withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" });

/** Synthetic high-cardinality summaries: 70 actors x 15 models = 1,050 rows per day, over the report's 1,000-per-day read limit. */
async function seed() {
  const actors = await world.t.run(async (ctx) => {
    const ids = [];
    for (let n = 0; n < ACTORS; n++)
      ids.push(
        await ctx.db.insert("users", {
          clerkUserId: `user_synthetic_${n}`,
          displayName: `Synthetic ${n}`,
          status: "ACTIVE",
        }),
      );
    return ids;
  });
  const warehouses = [
    world.warehouses.alphaA,
    world.warehouses.bravoA,
    undefined,
  ];
  await world.t.run(async (ctx) => {
    for (const utcDay of [firstFull, firstFull + 1])
      for (let a = 0; a < ACTORS; a++)
        for (let m = 0; m < MODELS; m++) {
          const warehouseId = warehouses[(a + m) % 3];
          const unknown = (a * m) % 7 === 0 ? 1 : 0;
          await ctx.db.insert("aiUsageDailySummaries", {
            orgId: world.orgA,
            utcDay,
            feature: m % 2 ? "AI_SEARCH" : "JOB_TICKET_SCAN",
            environment: "fixture",
            actorUserId: actors[a]!,
            ...(warehouseId ? { warehouseId } : {}),
            requestedModel: `model-${m}`,
            summaryKey: `${utcDay}-${a}-${m}`,
            ...EMPTY_METRICS,
            operationCount: 1,
            attemptCount: 1 + unknown,
            successCount: 1,
            knownCostUsdNano: (a + 1) * (m + 1) * 1000,
            unknownAttemptCount: unknown,
            completeOperationCount: unknown ? 0 : 1,
            incompleteOperationCount: unknown,
            completeCostUsdNano: unknown ? 0 : (a + 1) * (m + 1) * 1000,
            finishedOperationCount: 1,
            totalDurationMs: 10,
          });
        }
    // Boundary days: operations inside and outside the Bangkok range.
    let n = 0;
    for (const startedAt of [
      Date.parse("2026-09-01T17:30:00Z"), // inside (09-02 00:30 Bangkok)
      Date.parse("2026-09-01T16:30:00Z"), // outside (09-01 23:30 Bangkok)
      Date.parse("2026-09-04T16:30:00Z"), // inside (09-04 23:30 Bangkok)
      Date.parse("2026-09-04T17:30:00Z"), // outside (09-05 00:30 Bangkok)
    ])
      await ctx.db.insert("aiUsageOperations", {
        orgId: world.orgA,
        actorUserId: actors[n % ACTORS]!,
        warehouseId: world.warehouses.alphaA,
        feature: "JOB_TICKET_SCAN",
        environment: "fixture",
        operationId: `boundary-${n++}`,
        requestedModel: "model-boundary",
        utcDay: Math.floor(startedAt / DAY),
        startedAt,
        durationMs: 5,
        status: "SUCCEEDED",
        attemptCount: 1,
        knownCostUsdNano: 777,
        unknownAttemptCount: 0,
      });
  });
  return { actors };
}

/** The exact detail rows by brute force over every stored row. */
async function truth() {
  return await world.t.run(async (ctx) => {
    const start = Date.parse("2026-09-01T17:00:00Z"),
      end = Date.parse("2026-09-04T17:00:00Z");
    const rows = new Map<string, Record<string, unknown>>();
    const add = (row: Record<string, unknown>, metrics: unknown) => {
      const key = JSON.stringify([
        row.feature,
        row.actorUserId,
        row.warehouseId ?? "",
        row.requestedModel,
        row.environment,
      ]);
      const sum = addMetrics(
        (rows.get(key)?.metrics as never) ?? EMPTY_METRICS,
        metrics,
      );
      if (!sum.ok) throw new Error("SUM");
      rows.set(key, {
        feature: row.feature,
        actorUserId: row.actorUserId,
        ...(row.warehouseId ? { warehouseId: row.warehouseId } : {}),
        requestedModel: row.requestedModel,
        environment: row.environment,
        metrics: sum.value,
      });
    };
    for (const row of await ctx.db.query("aiUsageDailySummaries").collect())
      if (row.utcDay === firstFull || row.utcDay === firstFull + 1)
        add(row, row);
    for (const row of await ctx.db.query("aiUsageOperations").collect())
      if (row.startedAt >= start && row.startedAt < end) {
        const metrics = contribution(row);
        if (!metrics.ok) throw new Error("OP");
        add(row, metrics.value);
      }
    return [...rows.values()];
  });
}

const source = (
  beforePage?: (args: { dayIndex: number; cursor?: string }) => Promise<void>,
): StagedBreakdownSource & { pages: number } => {
  const counter = {
    pages: 0,
    page: async (args: Parameters<StagedBreakdownSource["page"]>[0]) => {
      counter.pages++;
      await beforePage?.(args);
      // The client adapter passes validated-by-server ID strings.
      return auth().query(api.aiUsage.reports.breakdownPage, args as never);
    },
    revisions: (args: Parameters<StagedBreakdownSource["revisions"]>[0]) =>
      auth().query(api.aiUsage.reports.breakdownRevisions, args),
  };
  return counter;
};
const scope = { ...RANGE, expectedTimezone: TZ };
const byKey = (rows: readonly Record<string, unknown>[]) =>
  [...rows]
    .map((row) => JSON.stringify(row))
    .sort()
    .map((row) => JSON.parse(row));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-10T05:00:00Z"));
  world = await createConvexTenantWorld(modules);
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("staged exact breakdown beyond the report cap", () => {
  it("reads every row across bounded pages and matches a brute-force total, grouped exactly", async () => {
    await seed();
    const report = await auth().query(api.aiUsage.reports.summary, RANGE);
    if (!report.ok || "error" in report.value) throw new Error("REPORT");
    // The ordinary report stops at its read limit.
    expect(report.value.complete).toBe(false);
    const dayCount = report.value.range.utcDays.length;
    expect(dayCount).toBe(4);
    const read = source();
    const result = await readStagedBreakdown(read, scope, dayCount, () => true);
    expect(result.kind).toBe("EXACT");
    if (result.kind !== "EXACT") return;
    const expected = await truth();
    // 2 x 1,050 summary rows plus the two in-range boundary operations.
    expect(expected).toHaveLength(ACTORS * MODELS + 2);
    expect(byKey(result.rows)).toEqual(byKey(expected));
    // Bounded requests: 100 rows a page, so 11 pages for each full day.
    expect(read.pages).toBe(11 + 11 + 1 + 1);
    // Grouping uses the existing semantics and sums to the exact total.
    for (const by of ["warehouse", "model", "user", "feature"] as const) {
      const groups = groupBreakdown(result.rows as never, by, "usd")!;
      const total = groups.reduce(
        (sum, g) => sum + g.metrics.knownCostUsdNano,
        0,
      );
      const exact = expected.reduce(
        (sum, row) =>
          sum + (row.metrics as { knownCostUsdNano: number }).knownCostUsdNano,
        0,
      );
      expect(total).toBe(exact);
    }
  });

  it("applies the report filters on the server", async () => {
    await seed();
    const read = source();
    const result = await readStagedBreakdown(
      read,
      { ...scope, warehouseId: world.warehouses.bravoA, feature: "AI_SEARCH" },
      4,
      () => true,
    );
    if (result.kind !== "EXACT") throw new Error(result.kind);
    const expected = (await truth()).filter(
      (row) =>
        row.warehouseId === world.warehouses.bravoA &&
        row.feature === "AI_SEARCH",
    );
    expect(expected.length).toBeGreaterThan(0);
    expect(byKey(result.rows)).toEqual(byKey(expected));
  });

  it("rereads a day written between its pages and returns the state after the write", async () => {
    const { actors } = await seed();
    let wrote = false;
    const read = source(async ({ dayIndex, cursor }) => {
      // Mid-day: a new operation lands through the real projection path.
      if (!wrote && dayIndex === 1 && cursor) {
        wrote = true;
        await world.t.run((ctx) =>
          applySummaryDelta(ctx, null, {
            orgId: world.orgA,
            actorUserId: actors[0]!,
            feature: "AI_SEARCH",
            environment: "fixture",
            operationId: "late",
            requestedModel: "model-late",
            utcDay: firstFull,
            startedAt: firstFull * DAY + 1000,
            durationMs: 1,
            status: "SUCCEEDED",
            attemptCount: 1,
            knownCostUsdNano: 5,
            unknownAttemptCount: 0,
          }),
        );
      }
    });
    const result = await readStagedBreakdown(read, scope, 4, () => true);
    expect(wrote).toBe(true);
    if (result.kind !== "EXACT") throw new Error(result.kind);
    expect(byKey(result.rows)).toEqual(byKey(await truth()));
    expect(result.rows.some((row) => row.requestedModel === "model-late")).toBe(
      true,
    );
  });

  it("rereads a day written after it finished, detected by the final revision check", async () => {
    const { actors } = await seed();
    let wrote = false;
    const read = source(async ({ dayIndex }) => {
      // Day 1 is complete; the write lands while day 2 is being read.
      if (!wrote && dayIndex === 2) {
        wrote = true;
        await world.t.run((ctx) =>
          applySummaryDelta(ctx, null, {
            orgId: world.orgA,
            actorUserId: actors[1]!,
            feature: "JOB_TICKET_SCAN",
            environment: "fixture",
            operationId: "after-day",
            requestedModel: "model-0",
            utcDay: firstFull,
            startedAt: firstFull * DAY + 2000,
            durationMs: 1,
            status: "SUCCEEDED",
            attemptCount: 1,
            knownCostUsdNano: 9,
            unknownAttemptCount: 0,
          }),
        );
      }
    });
    const result = await readStagedBreakdown(read, scope, 4, () => true);
    if (result.kind !== "EXACT") throw new Error(result.kind);
    expect(byKey(result.rows)).toEqual(byKey(await truth()));
    // Only the changed day was read again: 24 pages, then day 1's 1,051 rows.
    expect(read.pages).toBe(24 + 11);
  });

  it("reports CHANGING, never exact, when usage keeps changing", async () => {
    const { actors } = await seed();
    let n = 0;
    const read = source();
    // A write lands on day 1 just before every final revision check.
    const busy: StagedBreakdownSource = {
      page: read.page,
      revisions: async (args) => {
        await world.t.run((ctx) =>
          applySummaryDelta(ctx, null, {
            orgId: world.orgA,
            actorUserId: actors[2]!,
            feature: "AI_SEARCH",
            environment: "fixture",
            operationId: `busy-${n++}`,
            requestedModel: "model-busy",
            utcDay: firstFull,
            startedAt: firstFull * DAY + 3000 + n,
            durationMs: 1,
            status: "SUCCEEDED",
            attemptCount: 1,
            knownCostUsdNano: 1,
            unknownAttemptCount: 0,
          }),
        );
        return read.revisions(args);
      },
    };
    const result = await readStagedBreakdown(busy, scope, 4, () => true);
    expect(result).toEqual({ kind: "CHANGING" });
    expect(n).toBe(3);
  });

  it("stops as TOO_LARGE at the request bound and as TIMEZONE_CHANGED on a moved timezone", async () => {
    await seed();
    const { MAX_BREAKDOWN_PAGES } =
      await import("../../src/features/aiUsage/stagedBreakdown");
    const read = source();
    const limited = await readStagedBreakdown(
      {
        ...read,
        page: async (args) => {
          const page = await read.page(args);
          // Never finish a day: the client must stop at its bound.
          return page.ok && !("error" in page.value)
            ? {
                ...page,
                value: { ...page.value, continueCursor: args.cursor ?? "" },
              }
            : page;
        },
      } as StagedBreakdownSource,
      scope,
      4,
      () => true,
    );
    expect(limited).toEqual({ kind: "TOO_LARGE" });
    expect(read.pages).toBe(MAX_BREAKDOWN_PAGES);
    expect(
      await readStagedBreakdown(
        source(),
        { ...scope, expectedTimezone: "UTC" },
        4,
        () => true,
      ),
    ).toEqual({ kind: "TIMEZONE_CHANGED" });
  });

  it("advances a day's revision on the ingest projection path and on an applied rebuild only", async () => {
    // The day's revision is the sum of its shards.
    const revision = (utcDay: number) =>
      world.t.run(async (ctx) =>
        (
          await ctx.db
            .query("aiUsageDayRevisions")
            .withIndex("by_orgId_utcDay_shard", (q) =>
              q.eq("orgId", world.orgA).eq("utcDay", utcDay),
            )
            .collect()
        ).reduce((sum, row) => sum + row.revision, 0),
      );
    expect(await revision(firstFull)).toBe(0);
    await world.t.run((ctx) =>
      applySummaryDelta(ctx, null, {
        orgId: world.orgA,
        actorUserId: world.userA,
        feature: "AI_SEARCH",
        environment: "fixture",
        operationId: "one",
        requestedModel: "m",
        utcDay: firstFull,
        startedAt: firstFull * DAY,
        durationMs: 1,
        status: "SUCCEEDED",
        attemptCount: 1,
        knownCostUsdNano: 1,
        unknownAttemptCount: 0,
      }),
    );
    expect(await revision(firstFull)).toBe(1);
    const utcDate = new Date(firstFull * DAY).toISOString().slice(0, 10);
    await world.t.mutation(internal.aiUsage.rebuild.day, {
      orgId: world.orgA,
      utcDate,
    });
    expect(await revision(firstFull)).toBe(1);
    await world.t.mutation(internal.aiUsage.rebuild.day, {
      orgId: world.orgA,
      utcDate,
      apply: true,
    });
    // An applied rebuild advances all 16 shards of the day.
    expect(await revision(firstFull)).toBe(1 + DAY_REVISION_SHARDS);
    // Only organization A's day has revision rows.
    const rows = await world.t.run((ctx) =>
      ctx.db.query("aiUsageDayRevisions").collect(),
    );
    expect(new Set(rows.map((row) => row.orgId))).toEqual(
      new Set([world.orgA]),
    );
    expect(rows).toHaveLength(DAY_REVISION_SHARDS);
  });

  it("spreads revision writes across shards by summary key instead of one row per day", async () => {
    // 64 distinct summary keys on one day, as concurrent provider writes for
    // different users and models would produce.
    await world.t.run(async (ctx) => {
      for (let n = 0; n < 64; n++)
        await applySummaryDelta(ctx, null, {
          orgId: world.orgA,
          actorUserId: world.userA,
          feature: "AI_SEARCH",
          environment: "fixture",
          operationId: `spread-${n}`,
          requestedModel: `model-${n}`,
          utcDay: firstFull,
          startedAt: firstFull * DAY + n,
          durationMs: 1,
          status: "SUCCEEDED",
          attemptCount: 1,
          knownCostUsdNano: 1,
          unknownAttemptCount: 0,
        });
    });
    const rows = await world.t.run((ctx) =>
      ctx.db.query("aiUsageDayRevisions").collect(),
    );
    // Every write advanced exactly one shard, and they are spread out.
    expect(rows.reduce((sum, row) => sum + row.revision, 0)).toBe(64);
    expect(rows.length).toBeGreaterThanOrEqual(12);
    expect(Math.max(...rows.map((row) => row.revision))).toBeLessThanOrEqual(
      10,
    );
    // The shard is a pure function of the summary key.
    for (let n = 0; n < 50; n++) {
      const shard = revisionShard(`["k",${n}]`);
      expect(shard).toBe(revisionShard(`["k",${n}]`));
      expect(shard).toBeGreaterThanOrEqual(0);
      expect(shard).toBeLessThan(DAY_REVISION_SHARDS);
    }
  });

  it("reports the verification time from the server transaction", async () => {
    await seed();
    const result = await readStagedBreakdown(source(), scope, 4, () => true);
    if (result.kind !== "EXACT") throw new Error(result.kind);
    expect(result.verifiedAt).toBe(Date.parse("2026-09-10T05:00:00Z"));
  });

  it("is refused without report permission and isolated by organization", async () => {
    await seed();
    const other = world.t.withIdentity({
      subject: "user_fixture_a",
      org_id: "org_fixture_b",
    });
    // Organization B sees none of A's rows.
    const page = await other.query(api.aiUsage.reports.breakdownPage, {
      ...scope,
      dayIndex: 1,
    });
    expect(page).toMatchObject({ ok: true, value: { rows: [] } });
    const denied = await createConvexTenantWorld(modules);
    await seedConvexAuthorization(denied, { roleA: "WAREHOUSE_MANAGER" });
    expect(
      (
        await denied.t
          .withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" })
          .query(api.aiUsage.reports.breakdownPage, { ...scope, dayIndex: 0 })
      ).ok,
    ).toBe(false);
    expect(
      await auth().query(api.aiUsage.reports.breakdownPage, {
        ...scope,
        dayIndex: 9,
      }),
    ).toMatchObject({ ok: true, value: { error: "DAY_INVALID" } });
  });
});
