/**
 * What the built-in HR officer, Payroll officer and Pay approver may do, and
 * mostly what they may not: files with bank accounts or national IDs, drafts
 * of attendance periods, and other people's time.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as payrollFiles from "../../convex/hr/payrollFiles";
import * as periodClose from "../../convex/hr/periodClose";
import * as periods from "../../convex/hr/periods";
import * as search from "../../convex/hr/search";
import * as timeExport from "../../convex/hr/timeExport";
import * as timeReports from "../../convex/hr/timeReports";
import {
  DEFAULT_ROLES,
  HR_ADMIN_PERMISSION_CODES,
  PAYROLL_PERMISSION_CODES,
} from "../../convex/lib/permissions";
import { HR_USER, hrRequestId, ready, saved } from "../fixtures/hr-backend";
import { memberChanges } from "../fixtures/hr-members";
import { payrollWorld } from "../fixtures/hr-payroll";
import { at, dec, everyPage, range, timeWorld } from "../fixtures/hr-time";

const codesOf = (key: string) =>
  DEFAULT_ROLES.find((role) => role.key === key)!.permissionCodes;

describe("the new built-in roles", () => {
  it("hold exactly their own codes", () => {
    expect([...codesOf("HR_OFFICER")].sort()).toEqual([
      "access.basicRoles.assign",
      "hr.announcements.manage",
      "hr.holidays.create",
      "hr.holidays.read",
      "hr.holidays.update",
      "hr.people.manage",
      "hr.people.read",
      "hr.private.manage",
      "hr.private.read",
      "hr.requests.manage",
      "hr.schedule.manage",
      "hr.self.access",
      "hr.team.review",
    ]);
    expect([...codesOf("PAYROLL_OFFICER")].sort()).toEqual([
      "hr.payroll.manage",
      "hr.payroll.pay",
      "hr.payroll.read",
      "hr.payslips.manage",
      "hr.people.read",
      "hr.period.export",
      "hr.private.read",
      "hr.self.access",
    ]);
    expect([...codesOf("PAYROLL_APPROVER")].sort()).toEqual([
      "hr.payroll.approve",
      "hr.payroll.read",
      "hr.people.read",
      "hr.self.access",
    ]);
  });

  it("are the only ones with payroll, and none of those gives roles", () => {
    const pay = new Set<string>(PAYROLL_PERMISSION_CODES);
    const withPay = DEFAULT_ROLES.filter(({ permissionCodes }) =>
      permissionCodes.some((code) => pay.has(code)),
    );
    expect(withPay.map(({ key }) => key)).toEqual([
      "PAYROLL_OFFICER",
      "PAYROLL_APPROVER",
    ]);
    expect(
      withPay.flatMap(({ permissionCodes }) =>
        permissionCodes.filter((code) => code.startsWith("access.")),
      ),
    ).toEqual([]);
    // Nobody approves what they prepared: no one role does both.
    expect(
      withPay.filter(
        ({ permissionCodes }) =>
          permissionCodes.includes("hr.payroll.manage") &&
          permissionCodes.includes("hr.payroll.approve"),
      ),
    ).toEqual([]);
    expect(HR_ADMIN_PERMISSION_CODES.some((code) => pay.has(code))).toBe(false);
  });
});

const ACCOUNT = "0012345678";
const NATIONAL_ID = "1101700203451";
const ADDRESS = "99 Quiet Lane";
const FILES = [
  "BANK",
  "REGISTER",
  "SSO",
  "PVD",
  "PND1",
  "PND1KOR",
  "TAWI50",
] as const;
type File = (typeof FILES)[number];

/** A confirmed payroll with an account number, a national ID and an address. */
async function confirmedPayroll() {
  const f = await payrollWorld({}, { payments: true });
  const id = await f.employee("E001");
  await f.pay(id, 6_000_000);
  await f.profile(id);
  await f.bank(id, ACCOUNT);
  await f.insert("hrEmployeeProfiles", {
    employeeId: id,
    nationalId: NATIONAL_ID,
    firstName: "Somchai",
    lastName: "Jaidee",
    address: ADDRESS,
    version: 1,
    createdAt: 0,
    createdByUserId: f.world.userA,
    updatedAt: 0,
    updatedByUserId: f.world.userA,
  });
  await f.close({ [id]: {} });
  const runId = await f.create();
  await f.calculate(runId);
  await f.confirm(runId);
  const periodOf = (file: File) =>
    file === "BANK" || file === "REGISTER"
      ? runId
      : file === "PND1KOR" || file === "TAWI50"
        ? "2026"
        : "2026-11";
  const download = (subject: string, file: File, requestId = hrRequestId()) =>
    f.freshCall(subject, payrollFiles.download, {
      requestId,
      file,
      period: periodOf(file),
    });
  /** What each file answers: OK, or why not. */
  const answers = async (subject: string) => {
    const found: Record<string, string> = {};
    for (const file of FILES) {
      const answer = await download(subject, file);
      found[file] = answer.written ? "OK" : answer.error.code;
    }
    return found;
  };
  return { ...f, ...memberChanges(f.world), download, answers };
}

describe("payroll files", () => {
  beforeEach(() => {
    vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("give a Pay approver the register and the fund only, never an account or a national ID", async () => {
    const f = await confirmedPayroll();
    const { subject } = await f.member("payApprover", "PAYROLL_APPROVER");
    expect(await f.answers(subject)).toEqual({
      BANK: "PAYROLL_FILE_ACCESS_REQUIRED",
      REGISTER: "OK",
      SSO: "PAYROLL_FILE_ACCESS_REQUIRED",
      PVD: "OK",
      PND1: "PAYROLL_FILE_ACCESS_REQUIRED",
      PND1KOR: "PAYROLL_FILE_ACCESS_REQUIRED",
      TAWI50: "PAYROLL_FILE_ACCESS_REQUIRED",
    });
    for (const file of FILES) {
      const told = JSON.stringify(await f.download(subject, file));
      for (const secret of [ACCOUNT, NATIONAL_ID, ADDRESS])
        expect(told).not.toContain(secret);
    }
  });

  it("give a Payroll officer every file, with what the bank and the state need", async () => {
    const f = await confirmedPayroll();
    const { subject } = await f.member("payOfficer", "PAYROLL_OFFICER");
    expect(new Set(Object.values(await f.answers(subject)))).toEqual(
      new Set(["OK"]),
    );
    expect(saved(await f.download(subject, "BANK")).csv).toContain(ACCOUNT);
    for (const file of ["SSO", "PND1", "PND1KOR", "TAWI50"] as const)
      expect(saved(await f.download(subject, file)).csv).toContain(NATIONAL_ID);
  });

  it("are closed to the HR roles", async () => {
    const f = await confirmedPayroll();
    for (const role of ["HR_ADMIN", "HR_OFFICER", "HR_SUPERVISOR"]) {
      const { subject } = await f.member(`closed-${role}`, role);
      for (const file of FILES)
        await expect(f.download(subject, file)).rejects.toThrow("DENIED");
    }
  });

  it("need each code on its own", async () => {
    const f = await confirmedPayroll();
    const { subject, userId } = await f.member("custom");
    const need = (codes: readonly string[]) =>
      f
        .onlyCodes(userId, ["hr.payroll.read", ...codes])
        .then(() => f.answers(subject));
    const open = { REGISTER: "OK", PVD: "OK" };
    const tax = (answer: string) => ({
      SSO: answer,
      PND1: answer,
      PND1KOR: answer,
      TAWI50: answer,
    });
    const refused = "PAYROLL_FILE_ACCESS_REQUIRED";
    expect(await need(["hr.payroll.pay"])).toEqual({
      ...open,
      ...tax(refused),
      BANK: "OK",
    });
    expect(await need(["hr.payroll.manage"])).toEqual({
      ...open,
      ...tax("PRIVATE_ACCESS_REQUIRED"),
      BANK: refused,
    });
    expect(await need(["hr.private.read"])).toEqual({
      ...open,
      ...tax(refused),
      BANK: refused,
    });
    expect(await need(["hr.payroll.manage", "hr.private.read"])).toEqual({
      ...open,
      ...tax("OK"),
      BANK: refused,
    });
  });

  it("check again when a request is repeated, after the role or a workplace is taken away", async () => {
    const f = await confirmedPayroll();
    const { subject, userId } = await f.member("repeated", "PAYROLL_OFFICER");
    const requests = new Map<File, string>();
    for (const file of FILES) {
      requests.set(file, hrRequestId());
      saved(await f.download(subject, file, requests.get(file)));
    }
    // Still theirs: the same request answers with the file again.
    expect(
      saved(await f.download(subject, "BANK", requests.get("BANK"))),
    ).toMatchObject({ replayed: true, csv: expect.stringContaining(ACCOUNT) });
    await f.onlyCodes(userId, ["hr.payroll.read"]);
    for (const file of FILES) {
      const again = await f.download(subject, file, requests.get(file));
      expect([file, again.written]).toEqual([
        file,
        file === "REGISTER" || file === "PVD",
      ]);
      expect(JSON.stringify(again)).not.toMatch(
        new RegExp([ACCOUNT, NATIONAL_ID, ADDRESS].join("|"), "u"),
      );
    }
    // Payroll spans every workplace, also for a repeated request.
    await f.onlySites(userId, [f.world.warehouses.alphaA as Id<"warehouses">]);
    for (const file of FILES)
      expect(await f.download(subject, file, requests.get(file))).toMatchObject(
        { error: { code: "PAYROLL_SCOPE_REQUIRED" } },
      );
  });
});

/* Attendance periods and time files --------------------------------------- */

describe("somebody who may export attendance but not close it", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at(20, 10));
  });
  afterEach(() => vi.useRealTimers());

  /**
   * One period that is closed, one that was closed and is being corrected,
   * and one that was never closed.
   */
  async function threePeriods() {
    const f = await timeWorld({
      "hr/search": search,
      "hr/timeExport": timeExport,
      "hr/timeReports": timeReports,
    });
    // Everybody works on Sundays, so the weeks below close as they are.
    for (const code of ["E001", "E002", "E003"])
      await f.world.t.run(async (ctx) => {
        const { schedule } = (await ctx.db.get(
          "hrEmployees",
          f.person(code).id,
        ))!;
        await ctx.db.patch("hrEmployees", f.person(code).id, {
          schedule: { ...schedule!, workDays: [7] },
        });
      });
    const draft = saved(
      await f.call(HR_USER, periods.create, {
        requestId: hrRequestId(),
        warehouseId: f.siteId,
        startDate: dec(15),
        endDate: dec(18),
      }),
    ).documentId as Id<"hrPeriods">;
    const closed = await f.close(1, 5);
    const revised = await f.close(7, 11);
    saved(
      await f.call(HR_USER, periods.startRevision, {
        requestId: hrRequestId(),
        periodId: revised,
        reason: "A missing punch",
      }),
    );
    const { subject, userId } = await f.member("reader", "PAYROLL_OFFICER");
    const view = async (periodId: string, version?: number, reader = subject) =>
      (await f.call(reader, periods.preview, {
        periodId,
        clockFree: true,
        ...(version === undefined ? {} : { version }),
      })) as {
        ok: boolean;
        code?: string;
        period: Record<string, unknown>;
        view: { kind: string; version: number; versionId: string };
      };
    return {
      ...f,
      ...memberChanges(f.world),
      draft,
      closed,
      revised,
      subject,
      userId,
      view,
    };
  }

  it("lists published versions only, and a period under correction as its last version", async () => {
    const f = await threePeriods();
    const shown = [
      {
        id: f.revised,
        status: "CLOSED",
        draftVersion: 1,
        latestClosedVersion: 1,
      },
      {
        id: f.closed,
        status: "CLOSED",
        draftVersion: 1,
        latestClosedVersion: 1,
      },
    ];
    const page = (subject: string, args = {}) =>
      everyPage<{ id: string; status: string }>(
        f.call,
        subject,
        periods.listPage as never,
        args,
      );
    expect(await page(f.subject)).toMatchObject(shown);
    expect((await page(f.subject)).length).toBe(2);
    expect(await page(f.subject, { status: "CLOSED" })).toMatchObject(shown);
    expect(await page(f.subject, { status: "DRAFT" })).toEqual([]);
    expect(await page(f.subject, { warehouseId: f.siteId })).toMatchObject(
      shown,
    );
    const { items } = await f.call(f.subject, periods.list, {});
    expect(items).toMatchObject(shown);
    expect(items).toHaveLength(2);
    // Whoever closes still sees all three as they are.
    expect((await page(HR_USER)).map(({ status }) => status)).toEqual([
      "DRAFT",
      "DRAFT",
      "CLOSED",
    ]);
  });

  it("opens a published version, never the draft or the reason it is being corrected", async () => {
    const f = await threePeriods();
    expect(await f.view(f.draft)).toEqual({ ok: false, code: "NOT_FOUND" });
    const open = await f.view(f.revised);
    expect(open).toMatchObject({
      period: { status: "CLOSED", draftVersion: 1 },
      view: { kind: "CLOSED", version: 1 },
    });
    expect(open.period.revisionReason).toBeUndefined();
    expect(open.period.revisionKey).toBeUndefined();
    expect(JSON.stringify(open)).not.toContain("A missing punch");
    // The draft has a number too, which opens nothing.
    expect(await f.view(f.revised, 2)).toEqual({
      ok: false,
      code: "VERSION_NOT_FOUND",
    });
    expect((await f.view(f.revised, undefined, HR_USER)).view.kind).toBe(
      "DRAFT",
    );
    expect(
      ready(
        await f.call(f.subject, periods.versionsPage, { periodId: f.revised }),
      ),
    ).toMatchObject({ page: [{ version: 1 }] });
    expect(
      await f.call(f.subject, periods.versionsPage, { periodId: f.draft }),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(
      ready(
        await f.call(f.subject, periods.versionRowsPage, {
          versionId: open.view.versionId,
        }),
      ),
    ).toMatchObject({ status: "ready" });
    expect(
      saved(
        await f.call(f.subject, periods.exportCsv, {
          requestId: hrRequestId(),
          versionId: open.view.versionId as Id<"hrPeriodVersions">,
        }),
      ),
    ).toMatchObject({ content: expect.stringContaining("E001") });
  });

  it("finds a period by its dates only when it was published", async () => {
    const f = await threePeriods();
    const found = async (from: number, to: number, subject = f.subject) =>
      (await f.call(subject, search.periodsByRange, range(from, to))).items;
    expect(await found(7, 11)).toMatchObject([
      { id: f.revised, status: "CLOSED" },
    ]);
    expect(await found(15, 18)).toEqual([]);
    expect(await found(15, 18, HR_USER)).toHaveLength(1);
  });

  it("reads nothing while a period closes for the first time", async () => {
    const f = await threePeriods();
    vi.setSystemTime(at(19, 10));
    saved(
      await f.call(HR_USER, periodClose.begin, {
        requestId: hrRequestId(),
        periodId: f.draft,
      }),
    );
    expect(await f.view(f.draft)).toEqual({ ok: false, code: "NOT_FOUND" });
    // Closing the correction leaves the version before it in place.
    saved(
      await f.call(HR_USER, periodClose.begin, {
        requestId: hrRequestId(),
        periodId: f.revised,
      }),
    );
    expect((await f.view(f.revised)).view).toMatchObject({
      kind: "CLOSED",
      version: 1,
    });
    const building = await f.rows<{ _id: string; build?: object }>(
      "hrPeriodVersions",
    );
    for (const version of building.filter(({ build }) => build !== undefined))
      expect(
        await f.call(f.subject, periods.versionRowsPage, {
          versionId: version._id,
        }),
      ).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("changes nothing", async () => {
    const f = await threePeriods();
    const refusals = [
      f.call(f.subject, periods.draftEmployeesPage, { periodId: f.draft }),
      f.call(f.subject, periods.create, {
        requestId: hrRequestId(),
        warehouseId: f.siteId,
        startDate: dec(12),
        endDate: dec(13),
      }),
      f.call(f.subject, periods.startRevision, {
        requestId: hrRequestId(),
        periodId: f.closed,
        reason: "Because I can",
      }),
      f.call(f.subject, periodClose.begin, {
        requestId: hrRequestId(),
        periodId: f.draft,
      }),
    ];
    for (const refusal of refusals)
      await expect(refusal).rejects.toThrow("DENIED");
  });

  it("sees no period of a workplace that is not theirs", async () => {
    const f = await threePeriods();
    await f.onlyCodes(f.userId, ["hr.self.access", "hr.period.export"]);
    expect((await f.call(f.subject, periods.list, {})).items).toHaveLength(2);
    await f.onlySites(f.userId, []);
    expect((await f.call(f.subject, periods.list, {})).items).toEqual([]);
    expect(await f.view(f.closed)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("downloads everybody's time only with requests or payroll, inside their own workplaces", async () => {
    const f = await threePeriods();
    vi.setSystemTime(at(20, 10));
    const peopleIn = async (report: string, requestId = hrRequestId()) => {
      let csv = "";
      let cursor: string | null | undefined;
      for (let part = 1; cursor !== null; part += 1) {
        const answer = saved(
          await f.call(f.subject, timeExport.download, {
            requestId: `${requestId}-${part}`,
            report: report as never,
            unit: "MINUTES",
            // Includes a Sunday nobody clocked in on.
            ...range(13, 18),
            ...(cursor === undefined ? {} : { cursor }),
          }),
        );
        csv += answer.csv;
        cursor = answer.nextCursor as string | null;
      }
      return ["E001", "E002", "E003", "E901"].filter((code) =>
        csv.includes(code),
      );
    };
    await f.employee("E901", {
      warehouseId: f.world.warehouses.bravoA,
      supervisorUserId: f.userId,
    });
    const everybody = ["E001", "E002", "E003", "E901"];
    // The built-in role reads payroll.
    const first = hrRequestId();
    expect(await peopleIn("TIME", first)).toEqual(everybody);
    expect(await peopleIn("PROBLEMS_BY_EMPLOYEE")).toEqual(everybody);
    // The screens of the same reports stay with who reviews a team.
    expect(
      await f.call(f.subject, timeReports.departments, range(14, 18)),
    ).toMatchObject({ ok: false, code: "REVIEW_REACH_REQUIRED" });

    const own = ["hr.self.access", "hr.period.export"];
    await f.onlyCodes(f.userId, own);
    expect(await peopleIn("TIME")).toEqual(["E901"]);
    expect(await peopleIn("PROBLEMS_BY_EMPLOYEE")).toEqual(["E901"]);
    // A repeated request covers what they reach now, not what they did.
    expect(await peopleIn("TIME", first)).toEqual(["E901"]);
    await f.onlyCodes(f.userId, [...own, "hr.requests.manage"]);
    expect(await peopleIn("TIME")).toEqual(everybody);
    await f.onlyCodes(f.userId, [...own, "hr.payroll.read"]);
    await f.onlySites(f.userId, [f.siteId]);
    expect(await peopleIn("TIME")).toEqual(["E001", "E002", "E003"]);
  });

  it("does not see more on the screens of a team they do review", async () => {
    const f = await threePeriods();
    await f.onlyCodes(f.userId, [
      "hr.self.access",
      "hr.team.review",
      "hr.period.export",
      "hr.payroll.read",
    ]);
    const { items } = ready(
      await f.call(f.subject, timeReports.departments, range(14, 18)),
    ) as unknown as { items: { employees: number }[] };
    expect(items.reduce((sum, row) => sum + row.employees, 0)).toBe(0);
  });
});
