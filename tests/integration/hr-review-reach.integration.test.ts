/**
 * Who may review whose time (`convex/hr/reach.ts`): the own team, the own
 * departments, and the team of somebody away. And what stays closed to a
 * stand-in and a department manager: leave reasons, files and leave reports.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as approvalFlows from "../../convex/hr/approvalFlows";
import * as clockPlaces from "../../convex/hr/clockPlaces";
import * as inbox from "../../convex/hr/inbox";
import * as leave from "../../convex/hr/leave";
import * as leaveFlow from "../../convex/hr/leaveFlow";
import * as recovery from "../../convex/hr/recovery";
import * as review from "../../convex/hr/review";
import * as search from "../../convex/hr/search";
import * as timeExport from "../../convex/hr/timeExport";
import * as timeReports from "../../convex/hr/timeReports";
import * as timeResults from "../../convex/hr/timeResults";
import { hrFilePrefix } from "../../convex/lib/ticketPhotoStorage";
import { csvRecords } from "../../convex/model/hr/employeeCsv";
import { thailandDefaults } from "../../convex/model/hr/policy";
import { HR_USER, hrRequestId, hrWorld, saved } from "../fixtures/hr-backend";
import { memberChanges } from "../fixtures/hr-members";
import { at, dec, everyPage, range } from "../fixtures/hr-time";

const NO_REACH = { ok: false, code: "REVIEW_REACH_REQUIRED" };
const REFUSED = { written: false, error: { code: "REVIEW_REACH_REQUIRED" } };
const NOT_FOUND = { ok: false, code: "NOT_FOUND" };
type Kinds = readonly ("TIME" | "LEAVE" | "OVERTIME")[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Tuesday. Nobody clocked on Monday the 21st, so that day needs a decision.
  vi.setSystemTime(at(22, 10));
});
afterEach(() => vi.useRealTimers());

/** Boss has two people; Helper is ordinary staff who may stand in. */
async function fixture() {
  const hr = await hrWorld({
    "hr/approvalFlows": approvalFlows,
    "hr/clockPlaces": clockPlaces,
    "hr/inbox": inbox,
    "hr/leave": leave,
    "hr/leaveFlow": leaveFlow,
    "hr/recovery": recovery,
    "hr/review": review,
    "hr/search": search,
    "hr/timeExport": timeExport,
    "hr/timeReports": timeReports,
    "hr/timeResults": timeResults,
  });
  const { world } = hr;
  const boss = await hr.member("boss", "HR_SUPERVISOR");
  const helper = await hr.member("helper");
  const staff = await hr.member("staff");
  const bossId = await hr.employee("B001", { userId: boss.userId });
  const helperId = await hr.employee("H001", {
    userId: helper.userId,
    supervisorUserId: boss.userId,
  });
  const staffId = await hr.employee("E001", {
    userId: staff.userId,
    supervisorUserId: boss.userId,
  });
  const otherId = await hr.employee("X001");

  return {
    ...hr,
    ...memberChanges(world),
    boss,
    helper,
    staff,
    bossId,
    helperId,
    staffId,
    otherId,
    siteA: world.warehouses.alphaA as Id<"warehouses">,
    siteB: world.warehouses.alphaB as Id<"warehouses">,
    department: (managerEmployeeId: Id<"hrEmployees">, name = "Packing") =>
      world.t.run((ctx) =>
        ctx.db.insert("hrDepartments", {
          orgId: world.orgA,
          name,
          nameKey: name.toLowerCase(),
          status: "ACTIVE",
          managerEmployeeId,
          version: 1,
          createdAt: 0,
          createdByUserId: world.userA,
          updatedAt: 0,
          updatedByUserId: world.userA,
        } as never),
      ) as Promise<Id<"hrDepartments">>,
    patchEmployee: (id: Id<"hrEmployees">, fields: object) =>
      world.t.run((ctx) => ctx.db.patch("hrEmployees", id, fields)),
    /** Boss is away on the 22nd and 23rd unless told otherwise. */
    standIn: async (fields: { kinds?: Kinds; from?: number; to?: number }) =>
      saved(
        await hr.call(boss.subject, approvalFlows.createDelegation, {
          requestId: hrRequestId(),
          delegateUserId: helper.userId,
          fromDate: dec(fields.from ?? 22),
          toDate: dec(fields.to ?? 23),
          reason: "Away",
          ...(fields.kinds ? { kinds: [...fields.kinds] } : {}),
        }),
      ).documentId as Id<"hrApprovalDelegations">,
    /** Codes on the board, the review list and the search, which must agree. */
    sees: async (subject: string) => {
      const board = await hr.call(subject, timeResults.board, range(21, 22));
      // Helper has no review of their own: the menu tells them apart by this.
      if (subject === helper.subject) {
        const count = await hr.call(subject, inbox.count, {
          today: new Date(Date.now() + 7 * 3_600_000)
            .toISOString()
            .slice(0, 10),
        });
        expect(count.ok && count.standsInForTime === true).toBe(board.ok);
      }
      const found = (await hr.call(subject, search.reviewEmployees, {
        text: "Employee",
      })) as unknown as { items: { code: string }[] };
      const codes = found.items.map((row) => row.code).sort();
      if (!board.ok) {
        expect(board).toEqual(NO_REACH);
        expect(codes).toEqual([]);
        return null;
      }
      const listed = async (fn: unknown, key: string) =>
        (
          await everyPage<Record<string, string>>(
            hr.call,
            subject,
            fn as never,
            range(21, 22),
          )
        )
          .map((row) => row[key]!)
          .sort();
      const days = await listed(timeResults.board, "code");
      expect(await listed(review.queuePage, "employeeCode")).toEqual(
        // The review list holds no row of HR's own.
        days,
      );
      expect(codes).toEqual(days);
      const summary = await hr.call(
        subject,
        timeResults.summary,
        range(21, 22),
      );
      expect(summary).toMatchObject({ ok: true, employees: days.length });
      return days;
    },
    /** The rows of a whole file, and how many people the window counts. */
    file: async (subject: string, report: string, days = range(21, 22)) => {
      const parts: string[] = [];
      let cursor: string | null | undefined;
      while (cursor !== null) {
        const part = saved(
          await hr.call(subject, timeExport.download, {
            requestId: hrRequestId(),
            report: report as never,
            unit: "HOURS",
            ...days,
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        parts.push(part.csv as string);
        cursor = part.nextCursor as string | null;
      }
      const [columns, ...rows] = csvRecords(parts.join(""))!;
      return rows.map((row) =>
        Object.fromEntries(row.map((cell, index) => [columns![index]!, cell])),
      );
    },
    covers: (subject: string) =>
      hr.call(subject, timeExport.covers, range(21, 22)),
    day: (subject: string, employeeId: Id<"hrEmployees">) =>
      hr.call(subject, review.dayDetail, {
        employeeId,
        businessDate: dec(21),
      }),
    markAbsent: (subject: string, employeeId: Id<"hrEmployees">) =>
      hr.call(subject, review.disposeDay, {
        requestId: hrRequestId(),
        employeeId,
        businessDate: dec(21),
        expectedRevision: 0,
        disposition: "ABSENT",
        reason: "Did not come",
      }),
  };
}

describe("a stand-in for time", () => {
  it("sees the team from the first day to the last, and not a day longer", async () => {
    const f = await fixture();
    await f.standIn({ kinds: ["TIME"] });
    const { subject } = f.helper;
    vi.setSystemTime(at(21, 10));
    expect(await f.sees(subject)).toBeNull();
    vi.setSystemTime(at(22, 0, 1));
    expect(await f.sees(subject)).toEqual(["E001"]);
    vi.setSystemTime(at(23, 23, 59));
    expect(await f.sees(subject)).toEqual(["E001"]);
    // Still the 23rd in UTC: the organization's own date decides.
    vi.setSystemTime(at(24, 0, 1));
    expect(await f.sees(subject)).toBeNull();
    expect(await f.day(subject, f.staffId)).toEqual(NO_REACH);
  });

  it("decides a day with nothing but the Staff role, and can ask what became of it", async () => {
    const f = await fixture();
    expect(await f.markAbsent(f.helper.subject, f.staffId)).toMatchObject(
      REFUSED,
    );
    await f.standIn({});
    saved(await f.markAbsent(f.helper.subject, f.staffId));
    expect(
      await f.call(f.helper.subject, recovery.reconcileRequest, {
        operation: "hr.attendance.dispose",
        requestId: hrRequestId(),
      }),
    ).toMatchObject({ resolved: true });
    // Somebody who is in no team of the person away stays out of reach.
    expect(await f.markAbsent(f.helper.subject, f.otherId)).toMatchObject({
      written: false,
      error: { code: "NOT_FOUND" },
    });
  });

  it("never reviews their own record", async () => {
    const f = await fixture();
    await f.standIn({ kinds: ["TIME"] });
    expect(await f.day(f.helper.subject, f.helperId)).toEqual(NOT_FOUND);
    expect(await f.markAbsent(f.helper.subject, f.helperId)).toMatchObject({
      written: false,
      error: { code: "SELF_REVIEW" },
    });
    // Nor a record that was theirs under an account they had before.
    await f.patchEmployee(f.otherId, {
      supervisorUserId: f.boss.userId,
      reviewExcludedUserIds: [f.helper.userId],
    });
    expect(await f.markAbsent(f.helper.subject, f.otherId)).toMatchObject({
      error: { code: "SELF_REVIEW" },
    });
  });

  it("does not count for the employee who set it up", async () => {
    const f = await fixture();
    const admin = await f.member("admin", "HR_ADMIN");
    const adminId = await f.employee("A001", {
      userId: admin.userId,
      supervisorUserId: f.boss.userId,
    });
    saved(
      await f.call(admin.subject, approvalFlows.createDelegation, {
        requestId: hrRequestId(),
        delegatorUserId: f.boss.userId,
        delegateUserId: f.helper.userId,
        fromDate: dec(22),
        toDate: dec(23),
        kinds: ["TIME"],
        reason: "Boss is ill",
      }),
    );
    expect(await f.sees(f.helper.subject)).toEqual(["E001"]);
    expect(await f.day(f.helper.subject, adminId)).toEqual(NOT_FOUND);
    // Boss's own stand-in for the same days covers that person as well.
    await f.standIn({ kinds: ["TIME"] });
    expect(await f.sees(f.helper.subject)).toEqual(["A001", "E001"]);
  });

  it("ends when it is taken back, or when the person away is suspended", async () => {
    const f = await fixture();
    const delegationId = await f.standIn({ kinds: ["TIME"] });
    saved(
      await f.call(f.boss.subject, approvalFlows.revokeDelegation, {
        requestId: hrRequestId(),
        delegationId,
      }),
    );
    expect(await f.sees(f.helper.subject)).toBeNull();
    await f.standIn({ kinds: ["TIME"] });
    expect(await f.sees(f.helper.subject)).toEqual(["E001"]);
    await f.suspend(f.boss.userId);
    expect(await f.sees(f.helper.subject)).toBeNull();
  });

  it("gets nothing from somebody who is not a Team lead", async () => {
    const f = await fixture();
    await f.standIn({ kinds: ["TIME"] });
    await f.onlyCodes(f.boss.userId, ["hr.self.access"]);
    expect(await f.sees(f.helper.subject)).toBeNull();
    // Named as a supervisor without the role: still nothing for themselves.
    expect(await f.sees(f.boss.subject)).toBeNull();
    expect(await f.markAbsent(f.boss.subject, f.staffId)).toMatchObject(
      REFUSED,
    );
  });

  it("covers only what the stand-in was set up for", async () => {
    const f = await fixture();
    await f.standIn({ kinds: ["LEAVE", "OVERTIME"] });
    expect(await f.sees(f.helper.subject)).toBeNull();
    await f.standIn({});
    expect(await f.sees(f.helper.subject)).toEqual(["E001"]);
  });

  it("stays inside both people's workplaces", async () => {
    const f = await fixture();
    await f.standIn({ kinds: ["TIME"] });
    await f.patchEmployee(f.otherId, {
      supervisorUserId: f.boss.userId,
      warehouseId: f.siteB,
    });
    expect(await f.sees(f.helper.subject)).toEqual(["E001", "X001"]);
    await f.onlySites(f.helper.userId, [f.siteA]);
    expect(await f.sees(f.helper.subject)).toEqual(["E001"]);
    expect(await f.markAbsent(f.helper.subject, f.otherId)).toMatchObject({
      error: { code: "NOT_FOUND" },
    });
    // The person away cannot hand over a workplace they do not have.
    await f.onlySites(f.boss.userId, [f.siteB]);
    expect(await f.sees(f.helper.subject)).toEqual([]);
  });

  it("is not a kind of approval flow", async () => {
    const f = await fixture();
    await expect(
      f.call(HR_USER, approvalFlows.saveFlow, {
        requestId: hrRequestId(),
        kind: "TIME" as never,
        nodes: [{ type: "HR" }],
        active: true,
        expectedVersion: 0,
      }),
    ).rejects.toThrow(/Validator/);
  });
});

describe("a department manager", () => {
  it("reviews the department's time while they hold Team lead", async () => {
    const f = await fixture();
    const departmentId = await f.department(f.bossId);
    await f.patchEmployee(f.otherId, { departmentId });
    expect(await f.sees(f.boss.subject)).toEqual(["E001", "H001", "X001"]);
    saved(await f.markAbsent(f.boss.subject, f.otherId));
    await f.onlyCodes(f.boss.userId, ["hr.self.access"]);
    expect(await f.sees(f.boss.subject)).toBeNull();
  });

  it("does not hand the department over with a stand-in, nor see it at another workplace", async () => {
    const f = await fixture();
    const departmentId = await f.department(f.bossId);
    await f.patchEmployee(f.otherId, { departmentId, warehouseId: f.siteB });
    await f.standIn({ kinds: ["TIME"] });
    expect(await f.sees(f.helper.subject)).toEqual(["E001"]);
    await f.onlySites(f.boss.userId, [f.siteA]);
    expect(await f.sees(f.boss.subject)).toEqual(["E001", "H001"]);
  });

  it("does not review themselves in their own department", async () => {
    const f = await fixture();
    const departmentId = await f.department(f.bossId);
    await f.patchEmployee(f.bossId, { departmentId });
    expect(await f.sees(f.boss.subject)).toEqual(["E001", "H001"]);
    expect(await f.markAbsent(f.boss.subject, f.bossId)).toMatchObject({
      error: { code: "SELF_REVIEW" },
    });
  });

  it("lists somebody in the team and the department once, across pages", async () => {
    const f = await fixture();
    const departmentId = await f.department(f.bossId);
    const second = await f.department(f.bossId, "Loading");
    // 25 in the team, 12 of them in a department too, and 15 only there.
    for (let index = 0; index < 23; index += 1)
      await f.employee(`T${String(index).padStart(3, "0")}`, {
        supervisorUserId: f.boss.userId,
        ...(index < 12 ? { departmentId } : {}),
      });
    for (let index = 0; index < 15; index += 1)
      await f.employee(`D${String(index).padStart(3, "0")}`, {
        departmentId: index % 2 === 0 ? departmentId : second,
      });
    for (const [fn, key] of [
      [timeResults.board, "code"],
      [review.queuePage, "employeeCode"],
    ] as const) {
      const rows = await everyPage<Record<string, string>>(
        f.call,
        f.boss.subject,
        fn as never,
        { ...range(21, 22), pageSize: 20 },
      );
      const codes = rows.map((row) => row[key]!);
      expect(codes).toHaveLength(40);
      expect(new Set(codes).size).toBe(40);
    }
    const whole = await f.call(
      f.boss.subject,
      timeReports.departments,
      range(21, 22),
    );
    expect(whole).toMatchObject({ ok: true, employees: 40 });
    expect(
      await f.call(f.boss.subject, review.queue, range(21, 22)),
    ).toMatchObject({ ok: true });
  });

  it("starts a list again when a stand-in ends between two pages", async () => {
    const f = await fixture();
    for (let index = 0; index < 25; index += 1)
      await f.employee(`T${String(index).padStart(3, "0")}`, {
        supervisorUserId: f.boss.userId,
      });
    await f.onlyCodes(f.helper.userId, ["hr.self.access", "hr.team.review"]);
    const delegationId = await f.standIn({ kinds: ["TIME"] });
    const page = async (from: { cursor?: string; scanCursor?: string } = {}) =>
      (await f.call(f.helper.subject, timeResults.board, {
        ...range(21, 22),
        ...from,
      })) as { status: string; continueCursor: string; scanCursor?: string };
    // The helper's own team is empty, so it is read first and found empty.
    let first = await page();
    while (first.status === "scanning")
      first = await page({ scanCursor: first.scanCursor! });
    expect(first).toMatchObject({ status: "ready", isDone: false });
    await f.world.t.run((ctx) =>
      ctx.db.patch("hrApprovalDelegations", delegationId, { revokedAt: 1 }),
    );
    expect(await page({ cursor: first.continueCursor })).toMatchObject({
      status: "reset",
      page: [],
    });
  });
});

it("shows nothing to somebody with everyone's requests but without Team review", async () => {
  const f = await fixture();
  await f.onlyCodes(f.helper.userId, ["hr.self.access", "hr.requests.manage"]);
  expect(await f.sees(f.helper.subject)).toBeNull();
  // Standing in for one team does not open everybody.
  await f.standIn({ kinds: ["TIME"] });
  expect(await f.sees(f.helper.subject)).toEqual(["E001"]);
  await f.onlyCodes(f.helper.userId, [
    "hr.self.access",
    "hr.team.review",
    "hr.requests.manage",
  ]);
  const everyone = await everyPage<{ code: string }>(
    f.call,
    f.helper.subject,
    timeResults.board as never,
    range(21, 22),
  );
  expect(everyone.map((row) => row.code)).toEqual([
    "B001",
    "E001",
    "H001",
    "X001",
  ]);
});

it("keeps Team review without self access working as before", async () => {
  const f = await fixture();
  await f.onlyCodes(f.boss.userId, ["hr.team.review"]);
  expect(await f.sees(f.boss.subject)).toEqual(["E001", "H001"]);
});

describe("a file of time", () => {
  const codes = (rows: readonly Record<string, string>[]) =>
    [...new Set(rows.map((row) => row.employee_code))].sort();
  const EXPORT = ["hr.self.access", "hr.team.review", "hr.period.export"];

  it("holds everybody of the page for a stand-in and a department manager", async () => {
    const f = await fixture();
    const { subject, userId } = f.helper;
    await f.onlyCodes(userId, EXPORT);
    await f.standIn({ kinds: ["TIME"] });
    const departmentId = await f.department(f.helperId);
    await f.patchEmployee(f.otherId, { departmentId });
    await f.employee("N001");
    const page = await f.sees(subject);
    expect(page).toEqual(["E001", "X001"]);
    for (const report of ["TIME", "SUMMARY", "PROBLEMS_BY_EMPLOYEE"])
      expect(codes(await f.file(subject, report))).toEqual(page);
    expect(await f.covers(subject)).toEqual({
      ok: true,
      people: 2,
      wider: false,
    });
    // The page forgets them with the stand-in, and so does a file.
    vi.setSystemTime(at(24, 10));
    expect(codes(await f.file(subject, "TIME"))).toEqual(["X001"]);
  });

  it("holds everybody at the own workplaces with payroll, and says that it is wider", async () => {
    const f = await fixture();
    const { subject, userId } = f.boss;
    await f.onlyCodes(userId, [...EXPORT, "hr.payroll.read"]);
    const closed = f.world.warehouses.bravoA as Id<"warehouses">;
    await f.patchEmployee(f.staffId, { warehouseId: closed });
    // Nobody works there any more, but the page of the team still lists them.
    await f.world.t.run((ctx) =>
      ctx.db.patch("warehouses", closed, { status: "INACTIVE" }),
    );
    expect(await f.sees(subject)).toEqual(["E001", "H001"]);
    const everybody = ["B001", "E001", "H001", "X001"];
    for (const report of ["TIME", "PROBLEMS_BY_EMPLOYEE"])
      expect(codes(await f.file(subject, report))).toEqual(everybody);
    expect(await f.covers(subject)).toEqual({
      ok: true,
      people: 4,
      wider: true,
    });
    await f.onlySites(userId, [f.siteA]);
    expect(codes(await f.file(subject, "TIME"))).toEqual([
      "B001",
      "H001",
      "X001",
    ]);
  });

  it("is refused without the right to export", async () => {
    const f = await fixture();
    await expect(f.covers(f.boss.subject)).rejects.toThrow("DENIED");
    await expect(f.file(f.boss.subject, "TIME")).rejects.toThrow("DENIED");
  });
});

describe("leave", () => {
  async function withLeave() {
    const f = await fixture();
    const attachmentId = await f.world.t.run((ctx) =>
      ctx.db.insert("hrAttachments", {
        orgId: f.world.orgA,
        objectKey: `${hrFilePrefix(f.world.orgA)}certificate`,
        fileName: "certificate.pdf",
        contentType: "application/pdf",
        size: 10,
        purpose: "REQUEST",
        uploadedByUserId: f.staff.userId,
        createdAt: 0,
      }),
    );
    const policyVersionId = await f.world.t.run((ctx) =>
      ctx.db.insert("hrPolicyVersions", {
        orgId: f.world.orgA,
        capability: "LEAVE",
        config: thailandDefaults(),
        effectiveDate: "2026-01-01",
        version: 1,
        draftVersion: 1,
        preset: "TEST",
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
        activatedAt: 0,
        activatedByUserId: f.world.userA,
      }),
    );
    const request = (employeeId: Id<"hrEmployees">, fields: object = {}) =>
      f.world.t.run((ctx) =>
        ctx.db.insert("hrLeaveRequests", {
          orgId: f.world.orgA,
          employeeId,
          warehouseId: f.siteA,
          type: "SICK",
          from: dec(28),
          to: dec(28),
          dates: [dec(28)],
          days: 1,
          paidDays: 1,
          payPercent: 100,
          policyVersionId,
          policyConfig: thailandDefaults(),
          reason: "Operation",
          status: "PENDING",
          version: 1,
          history: [],
          daySnapshots: [],
          attachmentIds: [attachmentId],
          submittedAt: 1,
          updatedAt: 1,
          ...fields,
        }),
      );
    const leaveId = await request(f.staffId);
    await f.world.t.run((ctx) =>
      ctx.db.patch("hrAttachments", attachmentId, { ownerId: leaveId }),
    );
    return {
      ...f,
      leaveId,
      request,
      /** What the caller learns or may do about the request. */
      open: async (subject: string, id = leaveId) => {
        const decided = await f.call(subject, leave.decide, {
          requestId: hrRequestId(),
          leaveRequestId: id,
          // Stale on purpose: whoever may decide is told so, nobody decides.
          expectedVersion: 9,
          decision: "APPROVE",
        });
        const file = await f.call(subject, leaveFlow.openAttachment, {
          leaveRequestId: id,
          attachmentId,
        });
        return {
          decide: decided.written ? "OK" : decided.error.code,
          file:
            "written" in file && file.written === false
              ? // Anything later than the first check: they may open it.
                file.error.code === "NOT_FOUND"
                ? "NOT_FOUND"
                : "OPEN"
              : "OPEN",
        };
      },
    };
  }
  it("without steps, takes the supervisor's stand-in for leave", async () => {
    const f = await withLeave();
    expect(await f.open(f.helper.subject)).toEqual({
      decide: "REVIEW_REACH_REQUIRED",
      file: "NOT_FOUND",
    });
    await f.standIn({ kinds: ["LEAVE"] });
    expect(await f.open(f.helper.subject)).toEqual({
      decide: "LEAVE_STALE",
      file: "OPEN",
    });
    // Not on their own request, and not on one outside that team.
    expect(
      (await f.open(f.helper.subject, await f.request(f.helperId))).decide,
    ).toBe("SELF_REVIEW");
    expect(await f.open(f.helper.subject, await f.request(f.otherId))).toEqual({
      decide: "NOT_FOUND",
      file: "NOT_FOUND",
    });
    vi.setSystemTime(at(24, 0, 1));
    expect((await f.open(f.helper.subject)).decide).toBe(
      "REVIEW_REACH_REQUIRED",
    );
  });

  it("repeats the receipt of a saved decision after the stand-in has ended", async () => {
    const f = await withLeave();
    const decision = {
      requestId: hrRequestId(),
      leaveRequestId: await f.request(f.staffId, { type: "ANNUAL" }),
      expectedVersion: 1,
      decision: "RETURN" as const,
      reason: "Busy week",
    };
    const decide = (args: typeof decision) =>
      f.call(f.helper.subject, leave.decide, args);
    // Nobody's stand-in yet: refused, and the same request may be sent again.
    expect(await decide(decision)).toMatchObject(REFUSED);
    await f.standIn({ kinds: ["LEAVE"] });
    const first = saved(await decide(decision));
    expect(first).toMatchObject({ replayed: false, status: "RETURNED" });
    vi.setSystemTime(at(24, 0, 1));
    expect(await decide(decision)).toEqual({ ...first, replayed: true });
    // Anything new is refused, also under the same request.
    expect(
      await decide({ ...decision, requestId: hrRequestId() }),
    ).toMatchObject(REFUSED);
    expect(await decide({ ...decision, reason: "Other" })).toMatchObject({
      written: false,
    });
  });

  it("does not let a supervisor without Team lead decide it, or open its files", async () => {
    const f = await withLeave();
    expect(await f.open(f.boss.subject)).toEqual({
      decide: "LEAVE_STALE",
      file: "OPEN",
    });
    await f.onlyCodes(f.boss.userId, ["hr.self.access"]);
    expect(await f.open(f.boss.subject)).toEqual({
      decide: "REVIEW_REACH_REQUIRED",
      file: "NOT_FOUND",
    });
    // HR for everyone's requests opens them without leading a team.
    await f.onlyCodes(f.boss.userId, ["hr.self.access", "hr.requests.manage"]);
    expect((await f.open(f.boss.subject)).file).toBe("OPEN");
    // Named on a step they approve, so they may read what they decide.
    await f.onlyCodes(f.boss.userId, ["hr.self.access"]);
    await f.world.t.run((ctx) =>
      ctx.db.patch("hrLeaveRequests", f.leaveId, {
        steps: [
          {
            label: "SUPERVISOR",
            lane: "USERS",
            approverUserIds: [f.boss.userId],
          },
        ],
        currentStep: 0,
      }),
    );
    expect((await f.open(f.boss.subject)).file).toBe("OPEN");
  });

  it("keeps what leave pays from a stand-in for time and a department manager", async () => {
    const f = await withLeave();
    const unpaid = await f.request(f.staffId, {
      type: "PERSONAL",
      status: "APPROVED",
      from: dec(21),
      to: dec(21),
      dates: [dec(21)],
      paidDays: 0,
      payPercent: 0,
    });
    await f.world.t.run((ctx) =>
      ctx.db.insert("hrLeaveDayClaims", {
        orgId: f.world.orgA,
        employeeId: f.staffId,
        leaveRequestId: unpaid,
        businessDate: dec(21),
      }),
    );
    /** Whether leave shows, its pay, and who is listed for unpaid leave. */
    const reads = async (subject: string) => {
      const [row] = await everyPage<{
        code: string;
        days: { leaveMinutes: number; leavePayPercent?: number }[];
      }>(f.call, subject, timeResults.board as never, {
        ...range(21),
        employeeId: f.staffId,
      });
      const { rankings } = (await f.call(
        subject,
        timeResults.summary,
        range(21),
      )) as unknown as { rankings: { issue: string; people: number }[] };
      const { issues } = (await f.call(
        subject,
        timeReports.problems,
        range(21),
      )) as unknown as { issues: { issue: string; people: number }[] };
      const people = (list: typeof issues, issue: string) =>
        list.find((item) => item.issue === issue)!.people;
      expect(row!.days[0]!.leaveMinutes).toBeGreaterThan(0);
      expect(people(rankings, "LEAVE")).toBe(1);
      expect(people(issues, "LEAVE")).toBe(1);
      expect(people(issues, "UNPAID_LEAVE")).toBe(
        people(rankings, "UNPAID_LEAVE"),
      );
      return {
        pay: row!.days[0]!.leavePayPercent,
        unpaid: people(rankings, "UNPAID_LEAVE"),
      };
    };
    const told = { pay: 0, unpaid: 1 };
    const kept = { pay: undefined, unpaid: 0 };
    expect(await reads(f.boss.subject)).toEqual(told);
    await f.standIn({ kinds: ["TIME"] });
    expect(await reads(f.helper.subject)).toEqual(kept);
    // Who may decide the leave reads it here too.
    await f.standIn({ kinds: ["LEAVE"] });
    expect(await reads(f.helper.subject)).toEqual(told);

    const manager = await f.member("manager", "HR_SUPERVISOR");
    const managerId = await f.employee("M001", { userId: manager.userId });
    const departmentId = await f.department(managerId);
    await f.patchEmployee(f.staffId, { departmentId });
    expect(await reads(manager.subject)).toEqual(kept);
    expect(
      await f.call(f.staff.subject, timeResults.mine, range(21)),
    ).toMatchObject({ days: [{ leavePayPercent: 0 }] });
  });

  it("shows no reason, file or report to a stand-in for time or a department manager", async () => {
    const f = await withLeave();
    const refusedReason = async (subject: string) => {
      expect(await f.open(subject)).toMatchObject({ file: "NOT_FOUND" });
      expect(["NOT_FOUND", "REVIEW_REACH_REQUIRED"]).toContain(
        (await f.open(subject)).decide,
      );
    };
    await f.standIn({ kinds: ["TIME"] });
    expect(await f.sees(f.helper.subject)).toEqual(["E001"]);
    await refusedReason(f.helper.subject);
    await expect(
      f.call(f.helper.subject, leave.detail, { leaveRequestId: f.leaveId }),
    ).rejects.toThrow("DENIED");
    await expect(
      f.call(f.helper.subject, timeReports.leave, range(21, 22)),
    ).rejects.toThrow("DENIED");

    // The manager is a Team lead, so the gates open; the department does not.
    const manager = await f.member("manager", "HR_SUPERVISOR");
    const managerId = await f.employee("M001", { userId: manager.userId });
    const departmentId = await f.department(managerId);
    await f.patchEmployee(f.staffId, { departmentId });
    expect(await f.sees(manager.subject)).toEqual(["E001"]);
    await refusedReason(manager.subject);
    expect(
      await f.call(manager.subject, leave.detail, {
        leaveRequestId: f.leaveId,
      }),
    ).toEqual(NOT_FOUND);
    expect(
      await everyPage(
        f.call,
        manager.subject,
        timeReports.leave as never,
        range(21, 22),
      ),
    ).toEqual([]);
  });

  it("is in the file of a stand-in for time as days, without its kind", async () => {
    const f = await withLeave();
    const approved = await f.request(f.staffId, {
      status: "APPROVED",
      from: dec(21),
      to: dec(21),
      dates: [dec(21)],
    });
    await f.world.t.run((ctx) =>
      ctx.db.insert("hrLeaveDayClaims", {
        orgId: f.world.orgA,
        employeeId: f.staffId,
        leaveRequestId: approved,
        businessDate: dec(21),
      }),
    );
    await f.onlyCodes(f.helper.userId, ["hr.self.access", "hr.period.export"]);
    await f.standIn({ kinds: ["TIME"] });
    const file = async (subject: string) =>
      (await f.file(subject, "LEAVE")).filter(
        (row) => row.employee_code === "E001",
      );
    expect(await file(f.helper.subject)).toMatchObject([
      { leave_type: "", used_days: "", leave_whole_days: "1" },
    ]);
    // Who decides the leave knows its kind anyway.
    await f.onlyCodes(f.boss.userId, [
      "hr.self.access",
      "hr.team.review",
      "hr.period.export",
    ]);
    expect(
      (await file(f.boss.subject)).filter(
        (row) => row.leave_whole_days !== "0",
      ),
    ).toMatchObject([{ leave_type: "SICK", leave_whole_days: "1" }]);
  });
});
