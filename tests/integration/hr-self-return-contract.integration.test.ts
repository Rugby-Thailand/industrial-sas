import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as self from "../../convex/hr/self";
import { fromLocal } from "../../convex/model/hr/calendar";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import {
  snapshotOf,
  type ExportedValidator,
} from "../fixtures/public-contract";

const date = "2026-10-13";
const start = fromLocal(date, 9 * 60, 420);
const end = fromLocal(date, 17 * 60, 420);
const modulePath = "../convex/hr/self.ts";
const actor = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const scope = { clerkOrgId: actor.org_id, clerkUserId: actor.subject };
const homeArgs = { expectedClerkScope: scope, clockRefresh: 0 };
const range = { from: date, to: date };
const dayArgs = { businessDate: date };

const names = [
  "homeStatus",
  "today",
  "holidays",
  "requests",
  "requestDetail",
  "history",
  "dayDetail",
  "profile",
] as const;
type Name = (typeof names)[number];
const ref = (name: Name) => makeFunctionReference<"query">(`hr/self:${name}`);

async function fixture(replacement: Partial<Record<Name, unknown>> = {}) {
  const world = await createConvexTenantWorld({
    [modulePath]: async () => ({ ...self, ...replacement }),
  });
  await seedConvexAuthorization(world, {
    roleA: "HR_EMPLOYEE",
    roleB: "NO_HR",
    extraRoles: [{ key: "NO_HR", permissionCodes: [] }],
  });
  return { ...world, client: world.t.withIdentity(actor) };
}

async function seedAttendance(world: Awaited<ReturnType<typeof fixture>>) {
  return world.t.run(async (ctx) => {
    const site = { orgId: world.orgA, warehouseId: world.warehouses.alphaA };
    const employeeId = await ctx.db.insert("hrEmployees", {
      ...site,
      userId: world.userA,
      code: "OWN",
      displayName: "Own",
      employmentStartDate: date,
      status: "ACTIVE",
      version: 1,
      createdAt: 1,
      updatedAt: 1,
      createdByUserId: world.userA,
      updatedByUserId: world.userA,
    });
    const prior = {
      disposition: "ABSENT" as const,
      reason: "Earlier decision",
      decidedByUserId: world.userA,
      decidedAt: end + 1,
    };
    const dayId = await ctx.db.insert("hrAttendanceDays", {
      ...site,
      employeeId,
      businessDate: date,
      // Legacy captured plans can lack display times and the overnight flag.
      plan: { kind: "SCHEDULED", startAt: start, endAt: end, breakMinutes: 60 },
      clockInAt: start,
      clockOutAt: end,
      open: false,
      revision: 2,
      certificationHistory: [prior],
      certification: {
        ...prior,
        disposition: "WORKED",
        startAt: start,
        endAt: end,
        revision: 2,
      },
      createdAt: 1,
      updatedAt: 1,
    });
    await ctx.db.insert("hrAttendanceEvents", {
      ...site,
      dayId,
      employeeId,
      businessDate: date,
      kind: "CLOCK_IN",
      occurredAt: start,
      actorUserId: world.userA,
      requestId: "event",
      source: "ONLINE_SELF",
    });
    const correctionId = await ctx.db.insert("hrCorrectionRequests", {
      ...site,
      employeeId,
      dayId,
      businessDate: date,
      status: "RETURNED",
      proposedStartAt: start,
      proposedEndAt: end,
      reason: "Submitted change",
      baseRevision: 1,
      version: 1,
      submittedAt: end,
      submittedByUserId: world.userA,
      decidedAt: end + 1,
      decisionReason: "Please resubmit",
      history: [
        { action: "SUBMITTED", at: end, actorUserId: world.userA },
        { action: "RETURNED", at: end + 1, actorUserId: world.userA },
      ],
    });
    await ctx.db.insert("hrHolidays", {
      ...site,
      date: "2026-12-05",
      name: "Site holiday",
      createdAt: 1,
      createdByUserId: world.userA,
    });
    return { employeeId, correctionId };
  });
}

function containsAny(validator: ExportedValidator): boolean {
  switch (validator.type) {
    case "any":
      return true;
    case "union":
      return validator.value.some(containsAny);
    case "object":
      return Object.values(validator.value).some(({ fieldType }) =>
        containsAny(fieldType),
      );
    case "array":
      return containsAny(validator.value);
    default:
      return false;
  }
}

describe("registered HR self-service return contracts", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(end + 60_000);
  });
  afterEach(() => vi.useRealTimers());

  it("registers exact return validators for all eight queries", () => {
    const contracts = snapshotOf({ "hr/self": self });
    const queries = Object.entries(contracts).filter(
      ([, contract]) =>
        contract.kind === "query" && contract.visibility === "public",
    );
    expect(queries.map(([name]) => name)).toEqual(
      names.map((name) => `hr/self:${name}`).sort(),
    );
    for (const [, contract] of queries) {
      expect(containsAny(contract.returns)).toBe(false);
    }
  });

  it("accepts the eight handler results, including legacy and nested projections", async () => {
    const world = await fixture();
    const { employeeId, correctionId } = await seedAttendance(world);
    const { client } = world;
    const accepted = (value: unknown) => ({ ok: true, value });
    await expect(
      client.query(ref("homeStatus"), homeArgs),
    ).resolves.toMatchObject(
      accepted({
        kind: "CLOCKED_OUT",
        occurredAt: end,
        employeeId,
        clerkScope: scope,
      }),
    );
    await expect(client.query(ref("today"), {})).resolves.toMatchObject(
      accepted({
        state: "CLOCKED_OUT",
        nextAction: "NONE",
        corrections: [{ id: correctionId, status: "RETURNED" }],
      }),
    );
    await expect(
      client.query(ref("holidays"), { year: 2026 }),
    ).resolves.toMatchObject(
      accepted({
        ok: true,
        complete: true,
        nextHoliday: { name: "Site holiday" },
      }),
    );
    await expect(client.query(ref("requests"), {})).resolves.toMatchObject(
      accepted({
        ok: true,
        items: [{ id: correctionId, decisionReason: "Please resubmit" }],
      }),
    );
    await expect(
      client.query(ref("requestDetail"), { correctionId }),
    ).resolves.toMatchObject(
      accepted({
        ok: true,
        detail: {
          stale: true,
          decidedByName: null,
          history: [{ action: "SUBMITTED" }, { action: "RETURNED" }],
        },
      }),
    );
    await expect(client.query(ref("history"), range)).resolves.toMatchObject(
      accepted({
        ok: true,
        rows: [
          {
            businessDate: date,
            plan: {
              kind: "SCHEDULED",
              startTime: "",
              endTime: "",
              endsNextDay: false,
            },
          },
        ],
      }),
    );
    await expect(
      client.query(ref("dayDetail"), dayArgs),
    ).resolves.toMatchObject(
      accepted({
        ok: true,
        detail: {
          events: [{ kind: "CLOCK_IN", source: "ONLINE_SELF" }],
          certification: { current: true },
          priorCertifications: [{ disposition: "ABSENT" }],
        },
      }),
    );
    await expect(client.query(ref("profile"), {})).resolves.toMatchObject(
      accepted({
        linked: true,
        employee: { id: employeeId, supervisorName: null },
      }),
    );
  });

  it("accepts authorization denials, absence and endpoint-specific refusals", async () => {
    const world = await fixture();
    const inputs = [
      homeArgs,
      {},
      { year: 2026 },
      {},
      { correctionId: "missing" },
      range,
      dayArgs,
      {},
    ];
    const absent = [
      null,
      { state: "NOT_LINKED" },
      { ok: false, code: "HR_NOT_LINKED" },
      { ok: false, code: "HR_NOT_LINKED" },
      { ok: false, code: "HR_NOT_LINKED" },
      { ok: false, code: "HR_NOT_LINKED" },
      { ok: false, code: "HR_NOT_LINKED" },
      { linked: false },
    ];
    for (const [index, name] of names.entries()) {
      await expect(
        world.t.withIdentity({ ...actor, org_id: "org_fixture_b" }).query(
          ref(name),
          name === "homeStatus"
            ? {
                ...homeArgs,
                expectedClerkScope: { ...scope, clerkOrgId: "org_fixture_b" },
              }
            : inputs[index],
        ),
      ).resolves.toMatchObject({
        ok: false,
        denial: { kind: "AUTHORIZATION_DENIED" },
      });
      await expect(
        world.client.query(ref(name), inputs[index]),
      ).resolves.toMatchObject({
        ok: true,
        value: absent[index],
      });
    }

    await seedAttendance(world);
    const refusals = [
      ["holidays", { year: 1899 }, "YEAR_INVALID"],
      ["requests", { limit: 0 }, "PAGE_SIZE_INVALID"],
      ["requests", { text: "a".repeat(101) }, "REQUEST_FILTER_INVALID"],
      ["requests", { from: "invalid" }, "DATE_RANGE_INVALID"],
      ["requestDetail", { correctionId: "missing" }, "NOT_FOUND"],
      ["history", { ...range, from: "invalid" }, "RANGE_INVALID"],
      ["history", { ...range, from: "2026-01-01" }, "RANGE_TOO_LARGE"],
      ["dayDetail", { businessDate: "invalid" }, "DATE_INVALID"],
      ["dayDetail", { businessDate: "2026-01-01" }, "HR_OUTSIDE_EMPLOYMENT"],
    ] as const;
    for (const [name, args, code] of refusals) {
      await expect(world.client.query(ref(name), args)).resolves.toMatchObject({
        ok: true,
        value: { ok: false, code },
      });
    }
  });

  it("preserves unsupported timezone and inactive employee branches", async () => {
    const world = await fixture();
    const { employeeId } = await seedAttendance(world);
    await world.t.run((ctx) =>
      ctx.db.patch("hrEmployees", employeeId, { status: "INACTIVE" }),
    );
    await expect(world.client.query(ref("today"), {})).resolves.toMatchObject({
      ok: true,
      value: { state: "INACTIVE", employee: { status: "INACTIVE" } },
    });
    await world.t.run(async (ctx) => {
      const org = await ctx.db.get("organizations", world.orgA);
      if (!org) throw new Error("Missing fixture organization");
      await ctx.db.patch("organizations", world.orgA, {
        settings: { ...org.settings, timezone: "Mars/Olympus" },
      });
    });
    await expect(
      world.client.query(ref("homeStatus"), homeArgs),
    ).resolves.toMatchObject({
      ok: true,
      value: null,
    });
    await expect(world.client.query(ref("today"), {})).resolves.toMatchObject({
      ok: true,
      value: { state: "TIMEZONE_UNSUPPORTED" },
    });
    await expect(world.client.query(ref("profile"), {})).resolves.toMatchObject(
      {
        ok: true,
        value: { linked: true, timezone: "Mars/Olympus", employed: false },
      },
    );
    const inputs = [
      ["holidays", { year: 2026 }],
      ["requests", {}],
      ["requestDetail", { correctionId: "missing" }],
      ["history", range],
      ["dayDetail", dayArgs],
    ] as const;
    for (const [name, args] of inputs) {
      await expect(world.client.query(ref(name), args)).resolves.toMatchObject({
        ok: true,
        value: { ok: false, code: "TIMEZONE_UNSUPPORTED" },
      });
    }
  });

  it.each([
    [
      "envelope surplus",
      (result: DetailOutcome) => ({ ...result, extra: true }),
    ],
    [
      "nested surplus",
      (result: DetailOutcome) => {
        for (const entry of result.value.detail.history)
          entry.actorUserId = "internal";
        return result;
      },
    ],
    [
      "nested malformed value",
      (result: DetailOutcome) => {
        for (const entry of result.value.detail.history)
          entry.at = "not a timestamp";
        return result;
      },
    ],
  ] as const)(
    "rejects %s through the registered query",
    async (_label, corrupt) => {
      const registered = self.requestDetail;
      // Leave the actual registration and exportReturns intact. Vary only the
      // handler result that convex-test validates at this public module path.
      const world = await fixture({
        requestDetail: {
          ...registered,
          _handler: async (...args: unknown[]) => {
            if (
              !("_handler" in registered) ||
              typeof registered._handler !== "function"
            ) {
              throw new Error("Expected the Convex registered handler");
            }
            const result: DetailOutcome = await registered._handler(...args);
            return corrupt(result);
          },
        },
      });
      const { correctionId } = await seedAttendance(world);
      await expect(
        world.client.query(ref("requestDetail"), { correctionId }),
      ).rejects.toThrow(
        'Return value validation failed for query "hr/self:requestDetail"',
      );
    },
  );
});

type DetailOutcome = {
  value: { detail: { history: Record<string, unknown>[] } };
};
