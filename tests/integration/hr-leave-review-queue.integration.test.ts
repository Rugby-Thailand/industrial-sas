import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as leave from "../../convex/hr/leave";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { ConvexTenantWorld } from "../fixtures/convex-tenant-world";
import {
  ADMIN,
  call,
  EMPLOYEE,
  fixture,
  result,
  submit,
  today,
} from "../fixtures/hr-leave-world";

/**
 * UX-141 / UX-142: the leave review queue lists the soonest leave first
 * with site, type and search filters, and each request's review context
 * shows the balance after the decision and same-site overlap within the
 * reviewer's scope.
 */
/** A colleague (no account) whose request copies `source` with new dates. */
async function colleagueRequest(
  world: ConvexTenantWorld,
  source: Id<"hrLeaveRequests">,
  input: {
    code: string;
    warehouseId?: Id<"warehouses">;
    status?: Doc<"hrLeaveRequests">["status"];
    from: string;
    dates: string[];
    supervisorUserId?: Id<"users"> | null;
  },
) {
  return await world.t.run(async (ctx) => {
    const request = (await ctx.db.get(source))!;
    const employee = (await ctx.db.get(request.employeeId))!;
    const {
      _id: _eid,
      _creationTime: _ect,
      userId: _uid,
      supervisorUserId,
      ...employeeFields
    } = employee;
    const colleague = await ctx.db.insert("hrEmployees", {
      ...employeeFields,
      code: input.code,
      displayName: `Colleague ${input.code}`,
      ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
      ...(input.supervisorUserId === null
        ? {}
        : { supervisorUserId: input.supervisorUserId ?? supervisorUserId }),
    });
    const { _id: _rid, _creationTime: _rct, ...fields } = request;
    const id = await ctx.db.insert("hrLeaveRequests", {
      ...fields,
      employeeId: colleague,
      warehouseId: input.warehouseId ?? request.warehouseId,
      status: input.status ?? "PENDING",
      from: input.from,
      to: input.dates[input.dates.length - 1]!,
      dates: input.dates,
      days: input.dates.length,
    });
    if (
      input.status === undefined ||
      input.status === "PENDING" ||
      input.status === "APPROVED" ||
      input.status === "CANCELLATION_REQUESTED"
    )
      for (const date of input.dates)
        await ctx.db.insert("hrLeaveDayClaims", {
          orgId: request.orgId,
          employeeId: colleague,
          businessDate: date,
          leaveRequestId: id,
        });
    return { id, colleague };
  });
}

async function readAll(world: ConvexTenantWorld, args: object = {}) {
  const seen: any[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 20; guard += 1) {
    let scanCursor: string | undefined;
    let page: any;
    do {
      page = result(
        await call(world, leave.queuePage, {
          ...args,
          ...(cursor ? { cursor } : {}),
          ...(scanCursor ? { scanCursor } : {}),
        }),
      );
      if (page.ok === false) return page;
      scanCursor = page.scanCursor;
    } while (page.status === "scanning");
    seen.push(...page.page);
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  return seen;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-12T03:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("leave review queue order and filters", () => {
  it("lists the soonest leave first regardless of submission time", async () => {
    const { world } = await fixture();
    // Submitted first, but starts next month.
    const later = await submit(world, "ANNUAL", "2026-11-16");
    // Submitted later, but starts tomorrow.
    const sooner = await submit(world, "SICK", "2026-10-13");
    const between = await submit(world, "PERSONAL", "2026-10-20");
    const cancellation = await colleagueRequest(world, sooner, {
      code: "CAN",
      status: "CANCELLATION_REQUESTED",
      from: "2026-10-14",
      dates: ["2026-10-14"],
    });
    const rows = await readAll(world);
    expect(rows.map((row: any) => row._id)).toEqual([
      sooner,
      between,
      later,
      // Cancellation requests follow the pending requests.
      cancellation.id,
    ]);
  });

  it("filters by site, leave type and employee search on the whole set", async () => {
    const { world } = await fixture();
    const annual = await submit(world, "ANNUAL", "2026-10-13");
    const sick = await submit(world, "SICK", "2026-10-20");
    const bravo = await colleagueRequest(world, annual, {
      code: "BRV",
      warehouseId: world.warehouses.bravoA,
      from: "2026-10-15",
      dates: ["2026-10-15"],
    });
    const ids = (rows: any) => rows.map((row: any) => row._id);
    expect(ids(await readAll(world, { type: "SICK" }))).toEqual([sick]);
    expect(
      ids(await readAll(world, { warehouseId: world.warehouses.bravoA })),
    ).toEqual([bravo.id]);
    expect(
      ids(
        await readAll(world, {
          warehouseId: world.warehouses.alphaA,
          type: "ANNUAL",
        }),
      ),
    ).toEqual([annual]);
    expect(ids(await readAll(world, { search: "brv" }))).toEqual([bravo.id]);
    expect(await readAll(world, { type: "HOLIDAY" })).toEqual({
      ok: false,
      code: "LEAVE_TYPE_INVALID",
    });
    expect(
      await readAll(world, { warehouseId: world.warehouses.deltaA }),
    ).toEqual({ ok: false, code: "SITE_UNAVAILABLE" });
  });
});

describe("leave review context", () => {
  it.each(["PENDING", "CANCELLATION_REQUESTED"] as const)(
    "loads %s decision context from the registered clock-refresh query",
    async (status) => {
      const { world } = await fixture();
      const request = await submit(world, "ANNUAL", "2026-10-13");
      await world.t.run((ctx) => ctx.db.patch(request, { status }));
      const args = { leaveRequestId: request, clockRefresh: -1 };
      const context = await world.t
        .withIdentity(ADMIN)
        .query(api.hr.leave.reviewContext, args);
      expect(result(context)).toMatchObject({
        ok: true,
        today,
        balance: { type: "ANNUAL", granted: 6 },
        overlap: { approved: 0, pending: 0, complete: true },
      });
    },
  );

  it("shows the account balance and same-site overlap within scope", async () => {
    const { world } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13", "2026-10-14");
    // Same site, approved, overlapping one date.
    await colleagueRequest(world, request, {
      code: "APP",
      status: "APPROVED",
      from: "2026-10-14",
      dates: ["2026-10-14"],
    });
    // Same site, pending, overlapping.
    await colleagueRequest(world, request, {
      code: "PEN",
      from: "2026-10-13",
      dates: ["2026-10-13"],
    });
    // Another site: never counted.
    await colleagueRequest(world, request, {
      code: "OTH",
      warehouseId: world.warehouses.bravoA,
      from: "2026-10-13",
      dates: ["2026-10-13"],
    });
    // Returned leave releases its claims: not off.
    await colleagueRequest(world, request, {
      code: "RET",
      status: "RETURNED",
      from: "2026-10-13",
      dates: ["2026-10-13"],
    });
    // Same site, no overlap.
    await colleagueRequest(world, request, {
      code: "LTR",
      from: "2026-10-20",
      dates: ["2026-10-20"],
    });
    const context = result(
      await call(world, leave.reviewContext, { leaveRequestId: request }),
    );
    expect(context).toMatchObject({
      ok: true,
      today,
      balance: { type: "ANNUAL", granted: 6, used: 0, reserved: 2 },
      overlap: { approved: 1, pending: 1, complete: true },
    });
    expect(context.overlap).not.toHaveProperty("self");
  });

  it("counts only employees the supervisor may review", async () => {
    const { world, membershipA } = await fixture();
    const request = await submit(world, "SICK", "2026-10-13");
    // A colleague reporting to someone else at the same site.
    await colleagueRequest(world, request, {
      code: "OTR",
      from: "2026-10-13",
      dates: ["2026-10-13"],
      supervisorUserId: null,
    });
    await colleagueRequest(world, request, {
      code: "MINE",
      status: "APPROVED",
      from: "2026-10-13",
      dates: ["2026-10-13"],
    });
    // The reviewer becomes a supervisor without HR administration.
    await world.t.run(async (ctx) => {
      const grants = await ctx.db
        .query("membershipRoles")
        .withIndex("by_orgId_membershipId_roleId", (q) =>
          q.eq("orgId", world.orgA).eq("membershipId", membershipA),
        )
        .collect();
      for (const grant of grants) await ctx.db.delete(grant._id);
      const supervisor = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "HR_SUPERVISOR"),
        )
        .unique();
      await ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId: membershipA,
        roleId: supervisor!._id,
        grantedAt: 0,
      });
    });
    expect(
      result(
        await call(world, leave.reviewContext, { leaveRequestId: request }),
      ),
    ).toMatchObject({
      ok: true,
      overlap: { approved: 1, pending: 0, complete: true },
    });
  });

  it("answers NOT_FOUND for a request the actor may not review", async () => {
    const { world } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13");
    // Without review permission the call itself is denied.
    expect(
      await call(
        world,
        leave.reviewContext,
        { leaveRequestId: request },
        EMPLOYEE,
      ),
    ).toMatchObject({ ok: false, denial: { code: "AUTHORIZATION_DENIED" } });
    expect(
      result(
        await call(world, leave.reviewContext, { leaveRequestId: "bogus" }),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("never counts a record that once belonged to the reviewer, and states the reviewer's own apart", async () => {
    const { world } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13");
    const former = await colleagueRequest(world, request, {
      code: "FORMER",
      status: "APPROVED",
      from: "2026-10-13",
      dates: ["2026-10-13"],
    });
    const own = await colleagueRequest(world, request, {
      code: "OWN",
      status: "APPROVED",
      from: "2026-10-13",
      dates: ["2026-10-13"],
      supervisorUserId: null,
    });
    await world.t.run(async (ctx) => {
      // The reviewer was once linked to FORMER; OWN is their current record.
      await ctx.db.patch("hrEmployees", former.colleague, {
        reviewExcludedUserIds: [world.userA],
      });
      await ctx.db.patch("hrEmployees", own.colleague, {
        userId: world.userA,
      });
    });
    expect(
      result(
        await call(world, leave.reviewContext, { leaveRequestId: request }),
      ),
    ).toMatchObject({
      ok: true,
      // FORMER stays hidden; OWN is the reviewer's, not someone they review.
      overlap: { approved: 0, pending: 0, complete: true, self: "APPROVED" },
    });
  });
});

describe("leave review queue transitions", () => {
  it("answers reset for a cursor minted under other criteria, as an older tab's would", async () => {
    const { world } = await fixture();
    for (let day = 13; day <= 16; day += 1)
      await submit(world, "ANNUAL", `2026-10-${day}`);
    // A continuation from the unfiltered queue (before filters existed the
    // queue had no criteria at all)...
    let first: any;
    let scanCursor: string | undefined;
    do {
      first = result(
        await call(world, leave.queuePage, {
          pageSize: 20,
          ...(scanCursor ? { scanCursor } : {}),
        }),
      );
      scanCursor = first.scanCursor;
    } while (first.status === "scanning");
    expect(first.page).toHaveLength(4);
    // ...never pages a different filter: it is reset to the first page.
    for (const cursor of [
      first.continueCursor,
      JSON.stringify({ v: 2, scope: "old-criteria", lane: "" }),
      "{}",
    ].filter((value) => value !== "")) {
      expect(
        result(
          await call(world, leave.queuePage, {
            pageSize: 20,
            type: "SICK",
            cursor,
          }),
        ),
      ).toMatchObject({ status: "reset", page: [] });
    }
  });

  it("refuses a site filter once its grant is revoked, and stops listing that site's requests", async () => {
    const { world, membershipA } = await fixture();
    const request = await submit(world, "ANNUAL", "2026-10-13");
    const grant = await world.t.run(async (ctx) => {
      await ctx.db.patch("memberships", membershipA, {
        scopeMode: "WAREHOUSE_SCOPED",
      });
      return await ctx.db.insert("membershipWarehouses", {
        orgId: world.orgA,
        membershipId: membershipA,
        warehouseId: world.warehouses.alphaA,
      });
    });
    expect(
      (await readAll(world, { warehouseId: world.warehouses.alphaA })).map(
        (row: any) => row._id,
      ),
    ).toEqual([request]);
    // Revoke every grant of that site (the seed may hold one too).
    await world.t.run(async (ctx) => {
      const grants = await ctx.db
        .query("membershipWarehouses")
        .withIndex("by_orgId_membershipId_warehouseId", (q) =>
          q.eq("orgId", world.orgA).eq("membershipId", membershipA),
        )
        .collect();
      for (const row of grants)
        if (row._id === grant || row.warehouseId === world.warehouses.alphaA)
          await ctx.db.delete(row._id);
    });
    expect(
      await readAll(world, { warehouseId: world.warehouses.alphaA }),
    ).toEqual({ ok: false, code: "SITE_UNAVAILABLE" });
    expect(await readAll(world)).toEqual([]);
  });
});
