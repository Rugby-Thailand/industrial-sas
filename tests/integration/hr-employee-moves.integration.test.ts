/**
 * An employee who moves to another workplace takes along the requests that
 * wait (`convex/hr/requestMoves.ts`): HR there decides them, and the list
 * of what waits goes by the workplace on the request.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as inbox from "../../convex/hr/inbox";
import * as requests from "../../convex/hr/requests";
import * as setup from "../../convex/hr/setup";
import { HR_USER, hrRequestId, saved } from "../fixtures/hr-backend";
import { ids, inboxClock, inboxWorld, TODAY } from "../fixtures/hr-inbox";
import { dec } from "../fixtures/hr-time";

beforeEach(inboxClock);
afterEach(() => vi.useRealTimers());

/** Helper is HR at site A, and Officer at site B. */
async function fixture() {
  const f = await inboxWorld({
    "hr/setup": setup,
  });
  // The second workplace of the same company.
  const siteB = f.world.warehouses.bravoA as Id<"warehouses">;
  const officer = await f.member("officer");
  for (const [person, site] of [
    [f.helper, f.siteA],
    [officer, siteB],
  ] as const) {
    await f.onlyCodes(person.userId, ["hr.self.access", "hr.requests.manage"]);
    await f.onlySites(person.userId, [site]);
  }
  const employee = (id: Id<"hrEmployees"> = f.staffId) =>
    f.world.t.run(async (ctx) => (await ctx.db.get(id))!);
  return {
    ...f,
    siteB,
    officer,
    newEmployee: f.employee,
    employee,
    /** What waits for HR here, and what HR may hand over. */
    lists: async (subject: string) => {
      const elsewhere = (await f.call(subject, inbox.elsewhere, {
        today: TODAY,
      })) as unknown as { items: { id: string }[] };
      return {
        waiting: ids((await f.page(subject)).page),
        movable: elsewhere.items.map((row) => row.id),
      };
    },
    move: async (warehouseId: Id<"warehouses">) => {
      const row = await employee();
      return await f.call(HR_USER, setup.saveEmployee, {
        requestId: hrRequestId(),
        employeeId: row._id,
        expectedVersion: row.version,
        warehouseId,
        code: row.code,
        displayName: row.displayName,
        userId: row.userId!,
        supervisorUserId: row.supervisorUserId!,
        employmentStartDate: row.employmentStartDate,
        status: row.status,
      });
    },
    row: (id: Id<"hrRequests">) =>
      f.world.t.run(async (ctx) => (await ctx.db.get(id))!),
    patch: (id: Id<"hrRequests">, fields: object) =>
      f.world.t.run((ctx) => ctx.db.patch(id, fields)),
  };
}
it("moves what waits with the employee, and leaves the rest as it was", async () => {
  const f = await fixture();
  const waiting = await f.request("HR");
  const withBoss = await f.request([f.boss.userId]);
  const cancelling = await f.request("HR");
  await f.patch(cancelling, { status: "CANCELLATION_REQUESTED" });
  const finished = await f.request("HR");
  await f.patch(finished, { status: "APPROVED" });
  const colleague = await f.request("HR", {
    employeeId: await f.newEmployee("E002"),
  });
  const before = await f.row(waiting);

  saved(await f.move(f.siteB));

  expect(await f.lists(f.officer.subject)).toEqual({
    waiting: [waiting, cancelling],
    movable: [withBoss],
  });
  expect(await f.lists(f.helper.subject)).toEqual({
    waiting: [colleague],
    movable: [],
  });
  expect(await f.row(finished)).toMatchObject({ warehouseId: f.siteA });
  // Nobody's open decision goes stale because of the move.
  expect(await f.row(waiting)).toEqual({ ...before, warehouseId: f.siteB });
  saved(
    await f.call(f.officer.subject, requests.decide, {
      requestId: hrRequestId(),
      id: waiting,
      outcome: "RETURNED",
      reason: "Which day?",
      expectedVersion: 1,
    }),
  );
});

it("sends what comes after the move to HR at the new workplace too", async () => {
  const f = await fixture();
  const returned = await f.request("HR");
  await f.patch(returned, { status: "RETURNED" });
  const finished = await f.request("HR");
  await f.patch(finished, { status: "APPROVED" });
  await f.world.t.run(async (ctx) => {
    for (const row of await ctx.db.query("hrRequestAssignments").collect())
      await ctx.db.delete(row._id);
  });
  saved(await f.move(f.siteB));

  saved(
    await f.call(f.staff.subject, requests.resubmit, {
      requestId: hrRequestId(),
      id: returned,
      expectedVersion: 1,
      details: { kind: "OFFSITE", place: "HOME", from: dec(29), to: dec(29) },
      reason: "Another day",
    }),
  );
  saved(
    await f.call(f.staff.subject, requests.cancel, {
      requestId: hrRequestId(),
      id: finished,
      expectedVersion: 1,
      reason: "No longer needed",
    }),
  );

  // Sent again it starts with the supervisor, so there HR may hand it over.
  expect(await f.lists(f.officer.subject)).toEqual({
    waiting: [finished],
    movable: [returned],
  });
  expect(await f.lists(f.helper.subject)).toEqual({ waiting: [], movable: [] });
});

it("refuses a move that would leave part of what waits behind", async () => {
  const f = await fixture();
  const all = [];
  for (let index = 0; index < 51; index += 1) all.push(await f.request("HR"));
  expect(await f.move(f.siteB)).toMatchObject({
    written: false,
    error: { code: "LIMIT_EXCEEDED", field: "warehouseId" },
  });
  expect((await f.employee()).warehouseId).toBe(f.siteA);
  await f.patch(all[0]!, { status: "WITHDRAWN" });
  saved(await f.move(f.siteB));
  expect(await f.waiting(f.officer.subject)).toBe(50);
});
