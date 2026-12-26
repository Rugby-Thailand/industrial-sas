/**
 * What the Approvals screen shows beside a row (`convex/hr/inboxFacts.ts`),
 * who decided first (`inboxOutcome.ts`), what waits for others, and who
 * stands in (`convex/hr/ownStandIns.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as approvalFlows from "../../convex/hr/approvalFlows";
import * as inbox from "../../convex/hr/inbox";
import * as requests from "../../convex/hr/requests";
import * as ownStandIns from "../../convex/hr/ownStandIns";
import { hrRequestId, saved } from "../fixtures/hr-backend";
import { inboxClock, inboxWorld, TODAY } from "../fixtures/hr-inbox";
import { at, dec } from "../fixtures/hr-time";

beforeEach(inboxClock);
afterEach(() => vi.useRealTimers());

type World = Awaited<ReturnType<typeof inboxWorld>>;
const overtime = (date: string, startTime: string, endTime: string) => ({
  kind: "OVERTIME" as const,
  date,
  intervals: [{ startTime, endTime, endsNextDay: false }],
});
const rowsOf = async (f: World, subject: string) =>
  (await f.page(subject)).page as unknown as Record<string, unknown>[];

describe("what a row shows", () => {
  it("puts the overtime asked for beside what that week already has", async () => {
    const f = await inboxWorld();
    const approve = async (id: Id<"hrRequests">) =>
      saved(
        await f.call(f.boss.subject, requests.decide, {
          requestId: hrRequestId(),
          id,
          outcome: "APPROVED",
          expectedVersion: 1,
        }),
      );
    // Monday 28 December to Sunday 3 January is one week; the 27th is not.
    await approve(
      await f.request([f.boss.userId], {
        details: overtime(dec(29), "17:00", "19:30"),
      }),
    );
    await f.world.t.run(async (ctx) => {
      const before = await ctx.db.query("hrRequests").first();
      const { _id, _creationTime, ...fields } = before!;
      await ctx.db.insert("hrRequests", {
        ...fields,
        fromDate: dec(27),
        toDate: dec(27),
        details: overtime(dec(27), "17:00", "20:00"),
      });
    });
    await f.request([f.boss.userId], {
      details: overtime(dec(28), "17:00", "20:00"),
    });
    expect(await rowsOf(f, f.boss.subject)).toMatchObject([
      {
        kind: "OVERTIME",
        overtime: {
          weekFrom: dec(28),
          askedMinutes: 180,
          approvedMinutes: 150,
          limitMinutes: 2_160,
        },
      },
    ]);
  });

  it("tells a colleague's agreement apart from an approval", async () => {
    const f = await inboxWorld();
    const colleagueEmployeeId = await f.employee("C001", {
      userId: f.helper.userId,
    });
    const details = {
      kind: "SHIFT_SWAP" as const,
      date: dec(29),
      colleagueEmployeeId,
    };
    await f.request([f.helper.userId], { details, label: "COLLEAGUE" });
    await f.request([f.boss.userId], {
      details,
      before: [
        {
          label: "COLLEAGUE",
          lane: "USERS",
          approverUserIds: [f.helper.userId],
          outcome: "APPROVED",
          decidedByUserId: f.helper.userId,
          decidedAt: at(2, 8),
        },
      ],
    });
    expect(await rowsOf(f, f.helper.subject)).toMatchObject([
      { agrees: true, colleague: { code: "C001", agreed: false } },
    ]);
    expect(await rowsOf(f, f.boss.subject)).toMatchObject([
      {
        agrees: false,
        colleague: { displayName: "Employee C001", agreed: true },
        approvedBy: null,
      },
    ]);
  });

  it("lists what the money is for, its files and who approved before", async () => {
    const f = await inboxWorld();
    const { categoryId, fileId } = await f.world.t.run(async (ctx) => ({
      categoryId: await ctx.db.insert("hrExpenseCategories", {
        orgId: f.world.orgA,
        name: "Fuel",
        nameKey: "fuel",
        nameEn: "Petrol",
        taxable: false,
        receiptRequired: true,
        active: true,
        version: 1,
        updatedAt: 0,
        updatedByUserId: f.world.userA,
      }),
      fileId: await ctx.db.insert("hrAttachments", {
        orgId: f.world.orgA,
        objectKey: "receipt",
        fileName: "receipt.jpg",
        contentType: "image/jpeg",
        size: 1_000,
        purpose: "REQUEST",
        uploadedByUserId: f.staff.userId,
        createdAt: 0,
      }),
    }));
    await f.request("HR", {
      details: {
        kind: "EXPENSE",
        title: "Trip",
        expenseDate: dec(20),
        lines: [{ categoryId, amountSatang: 124_000, attachmentIds: [fileId] }],
        totalSatang: 124_000,
        settlement: "SEPARATE",
      },
      before: [
        {
          label: "USERS",
          lane: "USERS",
          approverUserIds: [f.boss.userId],
          outcome: "APPROVED",
          decidedByUserId: f.boss.userId,
          decidedAt: at(2, 8),
        },
      ],
    });
    expect(await rowsOf(f, "user_fixture_a")).toMatchObject([
      {
        kind: "EXPENSE",
        lines: [{ name: "Fuel", nameEn: "Petrol", amountSatang: 124_000 }],
        attachments: [{ fileName: "receipt.jpg" }],
        approvedBy: "boss",
        currentStep: 1,
        stepCount: 2,
        standsInFor: null,
      },
    ]);
  });

  it("counts the leave days left, and what the law does not let go back", async () => {
    const f = await inboxWorld();
    await f.world.t.run((ctx) =>
      ctx.db.insert("hrLeaveAccounts", {
        orgId: f.world.orgA,
        employeeId: f.staffId,
        warehouseId: f.siteA,
        type: "SICK",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        granted: 30,
        used: 3,
        // Asking has already set this request's day aside.
        reserved: 1,
        paidUsed: 3,
        paidReserved: 1,
        asOf: "2026-01-01",
        sourceReference: "TEST",
        version: 1,
        reconciledByUserId: f.world.userA,
        reconciledAt: 0,
      }),
    );
    await f.leaveRequest(f.staffId);
    await f.leaveRequest(f.staffId, { type: "UNPAID_PERSONAL" });
    expect(await rowsOf(f, f.boss.subject)).toMatchObject([
      { type: "SICK", canDecline: false, left: 26, attachments: [] },
      { type: "UNPAID_PERSONAL", canDecline: true, left: null },
    ]);
  });
});

describe("somebody else decided first", () => {
  const outcome = (f: World, subject: string, args: object) =>
    f.call(subject, inbox.outcome, args as never) as Promise<unknown>;

  it("says who decided and when", async () => {
    const f = await inboxWorld();
    const other = await f.member("other");
    const seen = { source: "REQUEST", version: 1 } as const;
    const id = await f.request([f.boss.userId, other.userId]);
    // Nobody has: it only left the reader's list, or never did.
    expect(await outcome(f, f.boss.subject, { ...seen, id })).toEqual({
      ok: true,
      result: "CHANGED",
      by: null,
      at: null,
    });
    for (const [decision, result] of [
      ["APPROVED", "APPROVED"],
      ["RETURNED", "RETURNED"],
      ["REJECTED", "REJECTED"],
    ] as const) {
      const waiting = await f.request([f.boss.userId, other.userId]);
      saved(
        await f.call(other.subject, requests.decide, {
          requestId: hrRequestId(),
          id: waiting,
          outcome: decision,
          reason: "Because",
          expectedVersion: 1,
        }),
      );
      expect(
        await outcome(f, f.boss.subject, { ...seen, id: waiting }),
      ).toEqual({ ok: true, result, by: "other", at: at(22, 10) });
      // A stranger learns nothing, not even that it exists.
      const stranger = await f.member(`stranger-${decision}`);
      expect(
        await outcome(f, stranger.subject, { ...seen, id: waiting }),
      ).toEqual({ ok: false, code: "NOT_FOUND" });
    }
  });

  it("says so for leave, a time correction and an access change", async () => {
    const f = await inboxWorld();
    const decided = (action: string) => ({
      version: 2,
      history: [{ action, at: at(22, 9), actorUserId: f.helper.userId }],
    });
    const leaveId = await f.leaveRequest(f.staffId, {
      ...decided("APPROVED"),
      status: "APPROVED",
    });
    const timeId = await f.correction(f.staffId);
    const change = await f.accessChange(f.helper.userId, at(20, 9));
    await f.world.t.run((ctx) =>
      ctx.db.patch("hrCorrectionRequests", timeId, {
        ...decided("CERTIFIED"),
        status: "CERTIFIED",
      } as never),
    );
    const by = { ok: true, result: "APPROVED", by: "helper", at: at(22, 9) };
    const boss = f.boss.subject;
    expect(
      await outcome(f, boss, { source: "LEAVE", id: leaveId, version: 1 }),
    ).toEqual(by);
    expect(
      await outcome(f, boss, { source: "CORRECTION", id: timeId, version: 1 }),
    ).toEqual(by);
    expect(await outcome(f, boss, { source: "ACCESS", id: change })).toEqual({
      ok: false,
      code: "NOT_FOUND",
    });
    // The 48 hours are over and nobody decided.
    expect(
      await outcome(f, "user_fixture_a", { source: "ACCESS", id: change }),
    ).toEqual({ ok: true, result: "EXPIRED", by: null, at: at(22, 9) });
  });
});

describe("what waits for others", () => {
  it("lists what HR may move at its own workplaces, with the names", async () => {
    const f = await inboxWorld();
    await f.onlyCodes(f.helper.userId, [
      "hr.self.access",
      "hr.requests.manage",
    ]);
    await f.onlySites(f.helper.userId, [f.siteA]);
    const helperId = await f.world.t.run(
      async (ctx) =>
        (await ctx.db
          .query("hrEmployees")
          .filter((q) => q.eq(q.field("userId"), f.helper.userId))
          .unique())!._id,
    );
    const movable = await f.request([f.boss.userId]);
    // HR's own step, their own turn, their own request, another workplace.
    await f.request("HR");
    await f.request([f.helper.userId]);
    await f.request([f.boss.userId], { employeeId: helperId });
    await f.request([f.boss.userId], {
      employeeId: await f.employee("X001", { warehouseId: f.siteB }),
      warehouseId: f.siteB,
    });
    await f.request([f.boss.userId], { label: "COLLEAGUE" });
    expect(
      await f.call(f.helper.subject, inbox.elsewhere, { today: TODAY }),
    ).toMatchObject({
      ok: true,
      complete: true,
      items: [{ id: movable, source: "REQUEST", waitsFor: ["boss"] }],
    });
    await expect(
      f.call(f.boss.subject, inbox.elsewhere, { today: TODAY }),
    ).rejects.toThrow("DENIED");
  });

  it("leaves out what the reader may not move: once their record, or a swap with them", async () => {
    const f = await inboxWorld();
    await f.onlyCodes(f.helper.userId, [
      "hr.self.access",
      "hr.requests.manage",
    ]);
    // Their account was on this record before, and no longer is.
    const earlier = await f.employee("E009", {
      reviewExcludedUserIds: [f.helper.userId],
    });
    const once = await f.request([f.boss.userId], { employeeId: earlier });
    const helperId = await f.world.t.run(
      async (ctx) =>
        (await ctx.db
          .query("hrEmployees")
          .filter((q) => q.eq(q.field("userId"), f.helper.userId))
          .unique())!._id,
    );
    const swap = await f.request([f.boss.userId], {
      details: {
        kind: "SHIFT_SWAP",
        date: dec(28),
        colleagueEmployeeId: helperId,
      },
    });
    const move = (id: Id<"hrRequests">) =>
      f.call(f.helper.subject, requests.reassign, {
        requestId: hrRequestId(),
        id,
        userId: f.world.userA,
        reason: "Away",
        expectedVersion: 1,
      });
    for (const id of [once, swap])
      expect(await move(id)).toMatchObject({ error: { code: "SELF_REVIEW" } });
    const movable = await f.request([f.boss.userId]);
    expect(
      await f.call(f.helper.subject, inbox.elsewhere, { today: TODAY }),
    ).toMatchObject({ complete: true, items: [{ id: movable }] });
    saved(await move(movable));
  });
});

describe("stand-ins", () => {
  const mine = (f: World, subject: string, today = TODAY) =>
    f.call(subject, ownStandIns.list, { today }) as Promise<unknown>;

  it("names both sides until it ends, is taken back or the person leaves", async () => {
    const f = await inboxWorld();
    const { documentId } = (await f.standIn(["LEAVE"], dec(23))) as {
      documentId: string;
    };
    const line = { fromDate: TODAY, toDate: dec(23), kinds: ["LEAVE"] };
    expect(await mine(f, f.boss.subject)).toMatchObject({
      given: [{ id: documentId, name: "helper", ...line }],
      received: [],
    });
    expect(await mine(f, f.helper.subject)).toMatchObject({
      given: [],
      received: [{ name: "boss", ...line }],
    });
    const none = { ok: true, given: [], received: [] };
    expect(await mine(f, f.staff.subject)).toEqual(none);
    vi.setSystemTime(at(24, 10));
    expect(await mine(f, f.boss.subject, dec(24))).toEqual(none);
    vi.setSystemTime(at(22, 10));
    saved(
      await f.call(f.boss.subject, approvalFlows.revokeDelegation, {
        requestId: hrRequestId(),
        delegationId: documentId as Id<"hrApprovalDelegations">,
      }),
    );
    expect(await mine(f, f.boss.subject)).toEqual(none);
    await f.standIn();
    await f.suspend(f.boss.userId);
    expect(await mine(f, f.helper.subject)).toEqual(none);
  });

  it("offers members who can open HR, by name, and never the reader", async () => {
    const f = await inboxWorld();
    await f.onlyCodes(f.staff.userId, ["inventory.read"]);
    const answer = (await f.call(f.boss.subject, ownStandIns.choices, {
      pageSize: 50,
    })) as { page: { displayName: string }[] };
    const names = answer.page.map((row) => row.displayName);
    expect(names).toContain("helper");
    expect(names).not.toContain("boss");
    expect(names).not.toContain("staff");
    expect(Object.keys(answer.page[0]!).sort()).toEqual([
      "displayName",
      "userId",
    ]);
    await expect(
      f.call(f.helper.subject, ownStandIns.choices, {}),
    ).rejects.toThrow("DENIED");
  });
});
