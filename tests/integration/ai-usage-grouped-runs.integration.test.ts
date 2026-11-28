import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { DEFAULT_ORGANIZATION_SETTINGS } from "../../convex/lib/organizationDefaults";
import {
  EMPTY_METRICS,
  addMetrics,
  contribution,
  type Metrics,
} from "../../convex/model/aiUsage/metrics";
import {
  compareGroupMetrics,
  type GroupBy,
} from "../../convex/model/aiUsage/grouping";
import { applySummaryDelta } from "../../convex/aiUsage/projection";
import { GROUPED_RUN_LIMITS } from "../../convex/aiUsage/groupedRuns";
import { groupBreakdown } from "../../src/features/aiUsage/report";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
  type ConvexAuthorizationWorld,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

const modules = {
  "../convex/lib/tenantFunctions.ts": () =>
    import("../../convex/lib/tenantFunctions"),
  "../convex/aiUsage/reports.ts": () => import("../../convex/aiUsage/reports"),
  "../convex/aiUsage/groupedRuns.ts": () =>
    import("../../convex/aiUsage/groupedRuns"),
};
const DAY = 86_400_000;
const TZ = DEFAULT_ORGANIZATION_SETTINGS.timezone;
// Bangkok 2026-09-02 .. 2026-09-04: two full UTC days and two partial ones.
const RANGE = { from: "2026-09-02", to: "2026-09-04" };
const firstFull = Date.parse("2026-09-02T00:00:00Z") / DAY;
const ACTORS = 70;
const MODELS = 15;
let world: ConvexTenantWorld;
let authz: ConvexAuthorizationWorld;
const scopeA = { clerkOrgId: "org_fixture_a", clerkUserId: "user_fixture_a" };
const inA = () =>
  world.t.withIdentity({ subject: "user_fixture_a", org_id: "org_fixture_a" });

/** 1,050 summary rows per full day (over the 1,000-row report limit). */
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
          // Some groups are entirely unpriced, some partly.
          const unknown = m === 14 ? 2 : (a * m) % 7 === 0 ? 1 : 0;
          const known = m === 14 ? 0 : (a + 1) * (m + 1) * 1000;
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
            attemptCount: m === 14 ? 2 : 1 + unknown,
            successCount: 1,
            knownCostUsdNano: known,
            unknownAttemptCount: unknown,
            finishedOperationCount: 1,
            totalDurationMs: 10,
          });
        }
    let n = 0;
    for (const startedAt of [
      Date.parse("2026-09-01T17:30:00Z"), // inside
      Date.parse("2026-09-01T16:30:00Z"), // outside
      Date.parse("2026-09-04T16:30:00Z"), // inside
      Date.parse("2026-09-04T17:30:00Z"), // outside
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

/** Every in-range detail row, read directly (the brute-force truth). */
async function truthRows() {
  return await world.t.run(async (ctx) => {
    const start = Date.parse("2026-09-01T17:00:00Z"),
      end = Date.parse("2026-09-04T17:00:00Z");
    const rows: {
      feature: "JOB_TICKET_SCAN" | "LOCATION_LABEL_SCAN" | "AI_SEARCH";
      actorUserId: string;
      warehouseId?: string;
      requestedModel: string;
      environment: string;
      metrics: Metrics;
    }[] = [];
    const push = (row: Record<string, unknown>, metrics: Metrics) =>
      rows.push({
        feature: row.feature as never,
        actorUserId: row.actorUserId as string,
        ...(row.warehouseId ? { warehouseId: row.warehouseId as string } : {}),
        requestedModel: row.requestedModel as string,
        environment: row.environment as string,
        metrics,
      });
    for (const row of await ctx.db.query("aiUsageDailySummaries").collect())
      if (row.utcDay === firstFull || row.utcDay === firstFull + 1) {
        const metrics = addMetrics(EMPTY_METRICS, row);
        if (!metrics.ok) throw new Error("METRICS");
        push(row, metrics.value);
      }
    for (const row of await ctx.db.query("aiUsageOperations").collect())
      if (row.startedAt >= start && row.startedAt < end) {
        const metrics = contribution(row);
        if (!metrics.ok) throw new Error("OP");
        push(row, metrics.value);
      }
    return rows;
  });
}

async function startRun(groupBy: GroupBy, extra: Record<string, unknown> = {}) {
  const started = await inA().mutation(api.aiUsage.groupedRuns.start, {
    expectedClerkScope: scopeA,
    ...RANGE,
    expectedTimezone: TZ,
    groupBy,
    ...extra,
  } as never);
  if (!started.ok || !started.value.ok)
    throw new Error(JSON.stringify(started));
  return started.value.runKey;
}
async function runToEnd(
  runKey: string,
  between: (step: number) => Promise<void> = async () => {},
) {
  for (let n = 0; n < 2000; n++) {
    await between(n);
    const stepped = await inA().mutation(api.aiUsage.groupedRuns.step, {
      runKey,
    });
    if (!stepped.ok || !stepped.value.ok)
      throw new Error(JSON.stringify(stepped));
    if (stepped.value.status !== "BUILDING") return stepped.value;
  }
  throw new Error("RUN_DID_NOT_END");
}
async function allGroups(runKey: string, sort: "usd" | "calls") {
  const out: Record<string, unknown>[] = [];
  let total: unknown = null;
  for (let page = 0; ; page++) {
    const answer = await inA().query(api.aiUsage.groupedRuns.page, {
      runKey,
      sort,
      page,
      pageSize: 100,
    });
    if (!answer.ok || !answer.value.ok || !answer.value.groups)
      throw new Error(JSON.stringify(answer));
    // One page of groups at most: the browser never gets detail rows.
    expect(answer.value.groups.length).toBeLessThanOrEqual(100);
    total = answer.value.total;
    out.push(...answer.value.groups);
    if (out.length >= answer.value.totalGroups) break;
  }
  return { groups: out, total };
}
/** The client's grouping over the truth, ordered exactly as the server pages. */
function expected(
  rows: Awaited<ReturnType<typeof truthRows>>,
  by: GroupBy,
  sort: "usd" | "calls",
) {
  const compare = compareGroupMetrics(sort);
  return [...groupBreakdown(rows as never, by, sort)!]
    .sort(
      (a, b) =>
        compare(a.metrics, b.metrics) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    )
    .map((group) => ({ key: group.key, metrics: group.metrics }));
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-10T05:00:00Z"));
  world = await createConvexTenantWorld(modules);
  authz = await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("server-side grouped runs beyond the report cap", () => {
  it.each([
    ["user", "usd"],
    ["user", "calls"],
    ["warehouse", "usd"],
    ["warehouse", "calls"],
    ["feature", "usd"],
    ["feature", "calls"],
    ["model", "usd"],
    ["model", "calls"],
  ] as const)(
    "groups by %s and sorts by %s on the server exactly as the shared rule over every row",
    async (groupBy, sort) => {
      await seed();
      const report = await inA().query(api.aiUsage.reports.summary, RANGE);
      if (!report.ok || "error" in report.value) throw new Error("REPORT");
      expect(report.value.complete).toBe(false);
      const runKey = await startRun(groupBy);
      const end = await runToEnd(runKey);
      expect(end.status).toBe("READY");
      // 11 pages per full day, 1 per boundary day, plus the final check.
      expect(end.steps).toBe(11 + 11 + 1 + 1 + 1);
      const rows = await truthRows();
      const server = await allGroups(runKey, sort);
      expect(
        server.groups.map((g) => ({ key: g.key, metrics: g.metrics })),
      ).toEqual(expected(rows, groupBy, sort));
      let truth: Metrics = EMPTY_METRICS;
      for (const row of rows) {
        const sum = addMetrics(truth, row.metrics);
        if (!sum.ok) throw new Error("SUM");
        truth = sum.value;
      }
      expect(server.total).toEqual(truth);
    },
  );

  it("lists groups with no cost data after every priced group, never as $0", async () => {
    await seed();
    const runKey = await startRun("model");
    await runToEnd(runKey);
    const { groups } = await allGroups(runKey, "usd");
    expect(groups.at(-1)).toMatchObject({ requestedModel: "model-14" });
    expect((groups.at(-1)!.metrics as Metrics).knownCostUsdNano).toBe(0);
  });

  it("applies the report filters and keeps only the grouping's own dimensions", async () => {
    await seed();
    const runKey = await startRun("model", {
      warehouseId: world.warehouses.bravoA,
      feature: "AI_SEARCH",
    });
    expect((await runToEnd(runKey)).status).toBe("READY");
    const rows = (await truthRows()).filter(
      (row) =>
        row.warehouseId === world.warehouses.bravoA &&
        row.feature === "AI_SEARCH",
    );
    const { groups } = await allGroups(runKey, "usd");
    expect(groups.map((g) => ({ key: g.key, metrics: g.metrics }))).toEqual(
      expected(rows, "model", "usd"),
    );
    for (const group of groups)
      expect(Object.keys(group).sort()).toEqual([
        "key",
        "metrics",
        "requestedModel",
      ]);
  });

  it("refuses grouping by every dimension beyond the group bound instead of streaming rows", async () => {
    await seed();
    const runKey = await startRun("detail");
    const end = await runToEnd(runKey);
    expect(end.status).toBe("TOO_LARGE");
    const answer = await inA().query(api.aiUsage.groupedRuns.page, {
      runKey,
      sort: "usd",
      page: 0,
      pageSize: 25,
    });
    expect(answer).toMatchObject({
      ok: true,
      value: { status: "TOO_LARGE", groups: null },
    });
    // A terminal run keeps no partial groups.
    const stored = await world.t.run((ctx) =>
      ctx.db.query("aiUsageGroupedRuns").collect(),
    );
    expect(stored[0]!.groups).toEqual([]);
    expect(GROUPED_RUN_LIMITS.maxGroups).toBe(500);
  });

  it("rereads a day written between its pages and is exact after the write", async () => {
    const { actors } = await seed();
    const runKey = await startRun("model");
    const end = await runToEnd(runKey, async (step) => {
      if (step === 13)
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
    });
    expect(end.status).toBe("READY");
    const { groups } = await allGroups(runKey, "usd");
    expect(groups.map((g) => ({ key: g.key, metrics: g.metrics }))).toEqual(
      expected(await truthRows(), "model", "usd"),
    );
    expect(groups.some((g) => g.requestedModel === "model-late")).toBe(true);
  });

  it("ends CHANGING, never READY, when usage keeps changing before each final check", async () => {
    const { actors } = await seed();
    const runKey = await startRun("feature");
    let writes = 0;
    const end = await runToEnd(runKey, async () => {
      const run = await world.t.run(
        async (ctx) => (await ctx.db.query("aiUsageGroupedRuns").collect())[0]!,
      );
      // Just before the final check of every round.
      if (run.dayIndex === run.dayCount)
        await world.t.run((ctx) =>
          applySummaryDelta(ctx, null, {
            orgId: world.orgA,
            actorUserId: actors[1]!,
            feature: "AI_SEARCH",
            environment: "fixture",
            operationId: `busy-${writes++}`,
            requestedModel: "model-busy",
            utcDay: firstFull,
            startedAt: firstFull * DAY + 3000 + writes,
            durationMs: 1,
            status: "SUCCEEDED",
            attemptCount: 1,
            knownCostUsdNano: 1,
            unknownAttemptCount: 0,
          }),
        );
    });
    expect(end.status).toBe("CHANGING");
    expect(writes).toBe(GROUPED_RUN_LIMITS.maxRounds);
  });

  it("ends TIMEZONE_CHANGED when the organization moves timezone mid-run, and refuses a stale start", async () => {
    await seed();
    const runKey = await startRun("user");
    await inA().mutation(api.aiUsage.groupedRuns.step, { runKey });
    await world.t.run(async (ctx) => {
      const org = await ctx.db.get("organizations", world.orgA);
      await ctx.db.patch("organizations", world.orgA, {
        settings: { ...org!.settings, timezone: "UTC" },
      });
    });
    expect((await runToEnd(runKey)).status).toBe("TIMEZONE_CHANGED");
    expect(
      await inA().mutation(api.aiUsage.groupedRuns.start, {
        ...RANGE,
        expectedTimezone: TZ,
        groupBy: "user",
      }),
    ).toMatchObject({
      ok: true,
      value: { ok: false, code: "TIMEZONE_CHANGED" },
    });
    expect(
      await inA().mutation(api.aiUsage.groupedRuns.start, {
        ...RANGE,
        groupBy: "user",
      }),
    ).toMatchObject({
      ok: true,
      value: { ok: false, code: "TIMEZONE_CHANGED" },
    });
  });

  it("binds a run to its member and organization", async () => {
    await seed();
    const runKey = await startRun("model");
    await runToEnd(runKey);
    const colleague = await seedSecondActorForOrgA(world, "ORG_ADMIN");
    const other = world.t.withIdentity({
      subject: colleague.clerkUserId,
      org_id: "org_fixture_a",
    });
    const inB = world.t.withIdentity({
      subject: "user_fixture_a",
      org_id: "org_fixture_b",
    });
    for (const reader of [other, inB]) {
      for (const answer of [
        await reader.query(api.aiUsage.groupedRuns.page, {
          runKey,
          sort: "usd",
          page: 0,
          pageSize: 25,
        }),
        await reader.mutation(api.aiUsage.groupedRuns.step, { runKey }),
      ]) {
        expect(answer).toMatchObject({
          ok: true,
          value: { ok: false, code: "NOT_FOUND" },
        });
        expect(JSON.stringify(answer)).not.toContain("model-");
      }
    }
    // Revoked report access: refused before any run is read.
    await world.t.run((ctx) =>
      ctx.db.delete("membershipRoles", authz.membershipRoleA),
    );
    expect(
      (
        await inA().query(api.aiUsage.groupedRuns.page, {
          runKey,
          sort: "usd",
          page: 0,
          pageSize: 25,
        })
      ).ok,
    ).toBe(false);
  });

  it("expires runs, removes them on a later start, and keeps three live runs per member", async () => {
    await seed();
    const first = await startRun("model");
    // An identical start reuses the live run.
    expect(await startRun("model")).toBe(first);
    await startRun("user");
    await startRun("feature");
    await startRun("warehouse");
    const live = await world.t.run((ctx) =>
      ctx.db.query("aiUsageGroupedRuns").collect(),
    );
    expect(live.map((run) => run.groupBy).sort()).toEqual([
      "feature",
      "user",
      "warehouse",
    ]);
    vi.setSystemTime(Date.now() + GROUPED_RUN_LIMITS.ttlMs + 1);
    const expiredKey = live[0]!.runKey;
    expect(
      await inA().mutation(api.aiUsage.groupedRuns.step, {
        runKey: expiredKey,
      }),
    ).toMatchObject({ ok: true, value: { ok: false, code: "EXPIRED" } });
    await startRun("model");
    const after = await world.t.run((ctx) =>
      ctx.db.query("aiUsageGroupedRuns").collect(),
    );
    expect(after.map((run) => run.groupBy)).toEqual(["model"]);
  });

  it("refuses invalid ranges, page sizes and keys, and returns no groups before READY", async () => {
    await seed();
    for (const range of [
      { from: "2026-09-04", to: "2026-09-02" },
      { from: " 2026-09-02", to: "2026-09-04" },
      { from: "2026-01-01", to: "2026-12-31" },
    ])
      expect(
        await inA().mutation(api.aiUsage.groupedRuns.start, {
          ...range,
          expectedTimezone: TZ,
          groupBy: "model",
        }),
      ).toMatchObject({
        ok: true,
        value: { ok: false, code: "RANGE_INVALID" },
      });
    const runKey = await startRun("model");
    expect(
      await inA().query(api.aiUsage.groupedRuns.page, {
        runKey,
        sort: "usd",
        page: 0,
        pageSize: 25,
      }),
    ).toMatchObject({
      ok: true,
      value: { ok: true, status: "BUILDING", groups: null },
    });
    for (const args of [
      { pageSize: 30, page: 0 },
      { pageSize: 25, page: -1 },
    ])
      expect(
        await inA().query(api.aiUsage.groupedRuns.page, {
          runKey,
          sort: "usd",
          ...args,
        }),
      ).toMatchObject({ ok: true, value: { ok: false, code: "PAGE_INVALID" } });
    for (const key of ["not-a-key", "0".repeat(32)])
      expect(
        await inA().mutation(api.aiUsage.groupedRuns.step, { runKey: key }),
      ).toMatchObject({ ok: true, value: { ok: false, code: "NOT_FOUND" } });
  });
});
