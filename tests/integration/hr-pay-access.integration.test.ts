/**
 * Pay leaves the server one way: an audited command, after a recent sign-in,
 * that records whose pay was opened. These tests try every other way.
 */
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as bonuses from "../../convex/hr/bonuses";
import * as payItems from "../../convex/hr/payItems";
import * as files from "../../convex/hr/payrollFiles";
import * as reads from "../../convex/hr/payrollReads";
import * as runs from "../../convex/hr/payrollRuns";
import * as settings from "../../convex/hr/payrollSettings";
import * as salary from "../../convex/hr/salary";
import type { TenantFunctionOutcome } from "../../convex/lib/tenantFunctions";
import { thailandDefaults } from "../../convex/model/hr/policy";
import {
  freshSignIn,
  HR_USER,
  hrRequestId,
  ORG_A,
  ready,
  saved,
} from "../fixtures/hr-backend";
import { memberChanges } from "../fixtures/hr-members";
import { payrollWorld } from "../fixtures/hr-payroll";
import { snapshotOf } from "../fixtures/public-contract";

const loaded = import.meta.glob("../../convex/hr/*.ts", {
  eager: true,
}) as Record<string, Record<string, unknown>>;
const modules = Object.fromEntries(
  Object.entries(loaded).map(([path, module]) => [
    path.replace("../../convex/", "").replace(/\.ts$/, ""),
    module,
  ]),
);

const NOW = Date.UTC(2026, 10, 27, 3);
const MINUTE = 60_000;
beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Figures nothing else in the answers could be mistaken for. */
const SALARY = 4_321_987;
const ITEM = 123_457;
const OWN_ITEM = 234_561;
const BONUS = 345_673;
const WAITING = 456_791;
const SLIP = { gross: 5_678_901, deductions: 678_911, net: 4_999_990 };
const PLAN = 789_013;
const DAILY = 91_237;

/** One confirmed payroll and one row of everything that shows pay. */
async function seeded() {
  const f = await payrollWorld(modules, { payments: true });
  const id = await f.employee("E001");
  const second = await f.employee("E002");
  await f.pay(id, SALARY);
  await f.profile(id);
  await f.bank(id, "0012345678");
  const stamps = {
    version: 1,
    createdAt: 0,
    createdByUserId: f.world.userA,
    updatedAt: 0,
    updatedByUserId: f.world.userA,
  };
  const itemId = saved(
    await f.call(HR_USER, payItems.save, {
      requestId: hrRequestId(),
      expectedVersion: 0,
      item: {
        code: "POSITION",
        name: "Position",
        direction: "EARNING",
        amountSatang: ITEM,
        taxable: true,
        ssoWage: true,
        perfectAttendance: false,
        eligibility: "CHOSEN",
        active: true,
      },
    }),
  ).documentId;
  saved(
    await f.call(HR_USER, payItems.setEmployees, {
      requestId: hrRequestId(),
      itemId,
      set: [{ employeeId: id, amountSatang: OWN_ITEM }],
      remove: [],
    }),
  );
  const batchId = saved(
    await f.call(HR_USER, bonuses.create, {
      requestId: hrRequestId(),
      kind: "BONUS",
      direction: "EARNING",
      payMonth: "2026-12",
      label: "Year end",
      taxable: true,
      ssoWage: false,
      lines: [{ employeeId: id, amountSatang: BONUS }],
    }),
  ).documentId;
  await f.insert("hrPayAdjustments", {
    employeeId: second,
    payMonth: "2026-11",
    direction: "DEDUCTION",
    kind: "ADVANCE_REPAYMENT",
    label: "Advance",
    amountSatang: WAITING,
    taxable: false,
    ssoWage: false,
    sourceTable: "hrRequests",
    sourceId: "x",
    part: 1,
    status: "READY",
    createdAt: 0,
    createdByUserId: f.world.userA,
    updatedAt: 0,
  });
  await f.insert("hrInstallmentPlans", {
    employeeId: id,
    warehouseId: f.world.warehouses.alphaA,
    title: "Phone",
    totalSatang: PLAN,
    installments: 1,
    firstPayMonth: "2027-01",
    consentReference: "Form 12",
    status: "ACTIVE",
    ...stamps,
  });
  await f.insert("hrLeaveSettlements", {
    employeeId: second,
    warehouseId: f.world.warehouses.alphaA,
    lastWorkingDate: "2026-11-20",
    accountId: await f.insert("hrLeaveAccounts", {
      employeeId: second,
      warehouseId: f.world.warehouses.alphaA,
      type: "ANNUAL",
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
      granted: 6,
      used: 2,
      reserved: 0,
      paidUsed: 2,
      paidReserved: 0,
      asOf: "2026-01-01",
      sourceReference: "Opening",
      version: 1,
      reconciledByUserId: f.world.userA,
      reconciledAt: 0,
    }),
    days: 1,
    dailySatang: DAILY,
    amountSatang: DAILY,
    payMonth: "2026-12",
    status: "PROPOSED",
    ...stamps,
  });
  const importId = await f.insert("hrPayslipImports", {
    from: "2026-10-01",
    to: "2026-10-31",
    sourceName: "October",
    sourceCsv: `E001,${SLIP.net}`,
    sourceHash: "a".repeat(64),
    status: "PUBLISHED",
    rowCount: 1,
    policyVersionId: await f.insert("hrPolicyVersions", {
      capability: "PAYSLIPS",
      version: 1,
      effectiveDate: "2026-01-01",
      config: { ...thailandDefaults(), verificationMinutes: 10 },
      draftVersion: 1,
      preset: "THAILAND",
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
      activatedAt: 0,
      activatedByUserId: f.world.userA,
    }),
    createdAt: 0,
    createdByUserId: f.world.userA,
  });
  await f.insert("hrPayslipRows", {
    importId,
    employeeId: id,
    warehouseId: f.world.warehouses.alphaA,
    employeeCode: "E001",
    employeeName: "Employee E001",
    from: "2026-10-01",
    to: "2026-10-31",
    paymentDate: "2026-10-30",
    ...SLIP,
    sourceHash: "b".repeat(64),
    version: 1,
    publishedAt: 1,
  });
  await f.close({ [id]: {} });
  const runId = await f.create({ excludedEmployeeIds: [second] });
  expect(await f.calculate(runId)).toMatchObject({ blocked: 0, employees: 1 });
  expect(await f.confirm(runId)).toMatchObject({ status: "CONFIRMED" });
  const person = { employeeId: id };
  /** Every command that answers with somebody's pay, and one amount in it. */
  const looks: readonly (readonly [
    string,
    Record<string, unknown>,
    amount: string,
    people: readonly string[],
  ])[] = [
    ["salary:employeePay", person, `${SALARY}`, [id]],
    ["salary:list", { date: "2026-11-27" }, `${SALARY}`, [id]],
    ["payItems:list", {}, `${ITEM}`, []],
    ["payItems:employees", { itemId }, `${OWN_ITEM}`, [id]],
    ["payrollReads:totals", { runId }, `${SALARY + OWN_ITEM}`, [id]],
    ["payrollReads:rows", { runId }, `${SALARY}`, [id]],
    ["payrollReads:waiting", { payMonth: "2026-11" }, `${WAITING}`, [second]],
    [
      "payrollReads:yearSummary",
      { year: "2026" },
      `${SALARY + OWN_ITEM}`,
      [id],
    ],
    ["bonuses:list", {}, `${BONUS}`, [id]],
    ["bonuses:detail", { id: batchId }, `${BONUS}`, [id]],
    ["leaveSettlements:list", { status: "PROPOSED" }, `${DAILY}`, [second]],
    ["claims:installments", {}, `${PLAN}`, [id]],
    ["payslips:importAmounts", { importId }, `${SLIP.net}`, [id]],
    [
      "payrollFiles:download",
      { file: "REGISTER", period: runId },
      "43219.87",
      [id],
    ],
    [
      "payrollFiles:download",
      { file: "BANK", period: runId },
      "44690.48",
      [id],
    ],
    [
      "payrollFiles:download",
      { file: "SSO", period: "2026-11" },
      "875.00",
      [id],
    ],
    [
      "payrollFiles:download",
      { file: "PND1", period: "2026-11" },
      "45565.48",
      [id],
    ],
    [
      "payrollFiles:download",
      { file: "PND1KOR", period: "2026" },
      "45565.48",
      [id],
    ],
    [
      "payrollFiles:download",
      { file: "TAWI50", period: "2026" },
      "45565.48",
      [id],
    ],
  ];
  /** Call by name, as whoever signed in with these claims. */
  const named = async (
    subject: string,
    name: string,
    args: Record<string, unknown>,
    claims: Record<string, unknown> = {},
  ) => {
    const out = (await f.world.t
      .withIdentity({ subject, org_id: ORG_A, ...claims } as never)
      .mutation(
        makeFunctionReference<"mutation">(`hr/${name}`),
        args as never,
      )) as TenantFunctionOutcome<Record<string, unknown>>;
    if (!out.ok) throw new Error(`DENIED:${out.denial.code}`);
    return out.value as Record<string, unknown> & {
      written: boolean;
      replayed?: boolean;
      error?: { code: string; reason?: string };
    };
  };
  const views = () =>
    f.all("hrPayViews") as unknown as Promise<
      {
        viewerUserId: string;
        employeeId: string;
        kind: string;
        viewedAt: number;
      }[]
    >;
  return {
    ...f,
    ...memberChanges(f.world),
    id,
    second,
    itemId,
    batchId,
    importId,
    runId,
    looks,
    named,
    views,
  };
}

/** No figure of anybody's pay, in satang or in baht. */
async function amountsOf(f: Awaited<ReturnType<typeof seeded>>) {
  const found = new Set<number>();
  const collect = (value: unknown, money: boolean) => {
    if (typeof value === "number") {
      if (money && value >= 1000) found.add(value);
    } else if (Array.isArray(value))
      value.forEach((one) => collect(one, money));
    else if (value !== null && typeof value === "object")
      for (const [key, one] of Object.entries(value))
        collect(
          one,
          /satang|^(gross|deductions|net|earnings|tax|taxableIncome|sso|pvd)/iu.test(
            key,
          ),
        );
  };
  for (const table of [
    "hrSalaries",
    "hrPayrollRows",
    "hrPayrollRuns",
    "hrPayItems",
    "hrPayItemEmployees",
    "hrPayBatches",
    "hrPayBatchLines",
    "hrPayAdjustments",
    "hrInstallmentPlans",
    "hrLeaveSettlements",
    "hrPayslipRows",
  ])
    collect(await f.all(table), false);
  for (const amount of [
    SALARY,
    ITEM,
    OWN_ITEM,
    BONUS,
    WAITING,
    SLIP.net,
    DAILY,
  ])
    expect(found).toContain(amount);
  const forms = [...found].flatMap((satang) => [
    String(satang),
    (satang / 100).toFixed(2),
    String(satang / 100),
  ]);
  return new RegExp(
    // Not digits inside an ID, such as a random request ID.
    `(?<![\\w.-])(?:${forms.map((form) => form.replace(".", "\\.")).join("|")})(?![\\w;-])`,
    "u",
  );
}

describe("opening pay", () => {
  it("asks for a recent sign-in everywhere, also when a request is repeated", async () => {
    const f = await seeded();
    const amounts = await amountsOf(f);
    for (const [name, args] of f.looks) {
      const requestId = hrRequestId();
      const ask = (claims: Record<string, unknown>) =>
        f.named(HR_USER, name, { requestId, ...args }, claims);
      const refused = {
        error: { code: "REVERIFICATION_REQUIRED", reason: "10" },
      };
      // Never signed in again, and signed in too long ago.
      const stale = await ask({});
      expect([name, stale]).toMatchObject([name, refused]);
      expect(
        await ask({ ...freshSignIn(HR_USER), fva: [9, -1] }),
      ).toMatchObject(refused);
      expect(await f.views()).toEqual([]);
      expect(await ask(freshSignIn(HR_USER))).toMatchObject({
        written: true,
        replayed: false,
        expiresAt: NOW + 9 * MINUTE,
      });
      // The answer of the same request is built again, so it asks again.
      const again = await ask({});
      expect([name, again]).toMatchObject([name, refused]);
      expect(JSON.stringify([stale, again])).not.toMatch(amounts);
      await f.world.t.run(async (ctx) => {
        for (const row of await ctx.db.query("hrPayViews").collect())
          await ctx.db.delete("hrPayViews", row._id);
      });
    }
  });

  it("stays shut while the sign-in check is not switched on", async () => {
    const f = await seeded();
    vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "");
    for (const [name, args] of f.looks)
      expect([
        name,
        await f.named(
          HR_USER,
          name,
          { requestId: hrRequestId(), ...args },
          freshSignIn(HR_USER),
        ),
      ]).toMatchObject([
        name,
        { error: { code: "PAYSLIP_CAPABILITY_UNAVAILABLE" } },
      ]);
    expect(await f.views()).toEqual([]);
  });

  it("answers the amount and records whose pay it was, never the amount", async () => {
    const f = await seeded();
    const amounts = await amountsOf(f);
    for (const [name, args, amount, people] of f.looks) {
      const answer = await f.named(
        HR_USER,
        name,
        { requestId: hrRequestId(), ...args },
        freshSignIn(HR_USER),
      );
      expect([name, JSON.stringify(answer)]).toEqual([
        name,
        expect.stringContaining(amount),
      ]);
      const views = await f.views();
      expect([name, views.map((view) => view.employeeId)]).toEqual([
        name,
        people,
      ]);
      for (const view of views)
        expect(Object.keys(view).sort()).toEqual([
          "_creationTime",
          "_id",
          "employeeId",
          "kind",
          "orgId",
          "viewedAt",
          "viewerUserId",
        ]);
      await f.world.t.run(async (ctx) => {
        for (const row of await ctx.db.query("hrPayViews").collect())
          await ctx.db.delete("hrPayViews", row._id);
      });
    }
    expect(JSON.stringify(await f.all("auditEvents"))).not.toMatch(amounts);
  });

  it("records one person once in ten minutes for each viewer and kind", async () => {
    const f = await seeded();
    const look = (subject = HR_USER) =>
      f.look(subject, salary.employeePay, { employeeId: f.id });
    const count = async () => (await f.views()).length;
    await look();
    await look();
    vi.setSystemTime(NOW + 9 * MINUTE);
    await look();
    expect(await count()).toBe(1);
    // Another kind of figure, and another viewer, are looks of their own.
    await f.look(HR_USER, reads.rows, { runId: f.runId });
    await f.look(HR_USER, reads.totals, { runId: f.runId });
    expect(await count()).toBe(2);
    await f.onlyCodes(f.approver.userId, ["hr.payroll.read"]);
    await look(f.approver.subject);
    expect(await count()).toBe(3);
    vi.setSystemTime(NOW + 10 * MINUTE);
    await look();
    expect(await count()).toBe(4);
    // A repeated request is a look too.
    const requestId = hrRequestId();
    vi.setSystemTime(NOW + 30 * MINUTE);
    const args = { requestId, employeeId: f.id };
    saved(await f.freshCall(HR_USER, salary.employeePay, args));
    vi.setSystemTime(NOW + 50 * MINUTE);
    expect(
      saved(await f.freshCall(HR_USER, salary.employeePay, args)).replayed,
    ).toBe(true);
    expect(await count()).toBe(6);
  });

  it("is for members of the whole company and of this company only", async () => {
    const f = await seeded();
    await f.onlySites(f.world.userA, [
      f.world.warehouses.alphaA as Id<"warehouses">,
    ]);
    for (const [name, args] of f.looks) {
      const answer = await f.named(
        HR_USER,
        name,
        { requestId: hrRequestId(), ...args },
        freshSignIn(HR_USER),
      );
      // Instalments belong to a workplace; everything else spans them all.
      if (name === "claims:installments")
        expect(answer).toMatchObject({ items: [{ totalSatang: PLAN }] });
      else
        expect([name, answer]).toMatchObject([
          name,
          { error: { code: "PAYROLL_SCOPE_REQUIRED" } },
        ]);
    }
    await f.onlySites(f.world.userA, []);
    expect(
      await f.named(
        HR_USER,
        "claims:installments",
        { requestId: hrRequestId() },
        freshSignIn(HR_USER),
      ),
    ).toMatchObject({ items: [] });
  });

  it("checks the permission again when a request is repeated", async () => {
    const f = await seeded();
    const { subject, userId } = await f.member("reader");
    await f.onlyCodes(userId, ["hr.payroll.read"]);
    const args = { requestId: hrRequestId(), employeeId: f.id };
    saved(await f.freshCall(subject, salary.employeePay, args));
    await f.onlyCodes(userId, ["hr.people.read", "hr.private.read"]);
    await expect(
      f.freshCall(subject, salary.employeePay, args),
    ).rejects.toThrow("DENIED");
  });
});

it("lets somebody who may only read payroll change nothing", async () => {
  const f = await seeded();
  const { subject, userId } = await f.member("reader");
  await f.onlyCodes(userId, ["hr.payroll.read"]);
  saved(await f.look(subject, salary.employeePay, { employeeId: f.id }));
  const requestId = hrRequestId();
  const profile = { tax: { mode: "NONE" as const }, ssoMember: true };
  for (const change of [
    () =>
      f.freshCall(subject, salary.saveMany, {
        requestId,
        rows: [
          {
            employeeId: f.id,
            effectiveDate: "2026-12-01",
            payType: "MONTHLY",
            amountSatang: 1,
            reason: "Raise",
            expectedVersion: 0,
          },
        ],
      }),
    () =>
      f.freshCall(subject, salary.saveProfile, {
        requestId,
        employeeId: f.id,
        expectedVersion: 1,
        profile,
      }),
    () =>
      f.freshCall(subject, payItems.setEmployees, {
        requestId,
        itemId: f.itemId,
        set: [],
        remove: [f.id],
      }),
    () => f.freshCall(subject, runs.calculate, { requestId, runId: f.runId }),
    () =>
      f.freshCall(subject, runs.confirm, {
        requestId,
        runId: f.runId,
        expectedVersion: 1,
      }),
    () =>
      f
        .freshCall(subject, settings.save, {
          requestId,
          expectedVersion: 0,
          settings: {} as never,
        })
        .catch((error: Error) => {
          throw error;
        }),
  ])
    await expect(change()).rejects.toThrow();
  expect(await f.all("hrSalaries")).toHaveLength(1);
});

describe("queries", () => {
  it("answer no amount, whichever public HR query is asked and by whom", async () => {
    const f = await seeded();
    const amounts = await amountsOf(f);
    const [row] = await f.all("hrPayrollRows");
    const [period] = await f.all("hrPeriods");
    const [version] = await f.all("hrPeriodVersions");
    const values: Record<string, readonly unknown[]> = {
      employeeId: [f.id, f.second],
      runId: [f.runId],
      id: [f.runId, f.batchId, f.itemId, f.id],
      itemId: [f.itemId],
      importId: [f.importId],
      rowId: [row!._id],
      periodId: [period!._id],
      versionId: [version!._id],
      warehouseId: [f.world.warehouses.alphaA],
      payMonth: ["2026-11", "2026-12"],
      fallback: ["2026-11"],
      year: ["2026"],
      month: ["2026-11"],
      date: ["2026-11-25"],
      from: ["2026-11-01"],
      to: ["2026-11-25"],
      fromDate: ["2026-11-01"],
      toDate: ["2026-11-25"],
      startDate: ["2026-11-01"],
      endDate: ["2026-11-25"],
      employeeIds: [[f.id, f.second]],
      dates: [["2026-11-25"]],
      text: ["E001"],
      query: ["E001"],
      report: ["ADVANCES", "EXPENSES", "WARNINGS"],
      status: ["PENDING", "APPROVED", "PROPOSED", "CONFIRMED", "ACTIVE"],
    };
    const answered: string[] = [];
    for (const [name, contract] of Object.entries(snapshotOf(modules))) {
      if (contract.kind !== "query" || contract.visibility !== "public")
        continue;
      const fields = contract.args.type === "object" ? contract.args.value : {};
      let calls: Record<string, unknown>[] = [{}];
      for (const [field, { optional, fieldType }] of Object.entries(fields)) {
        if (optional) continue;
        const known =
          values[field] ??
          (fieldType.type === "union"
            ? fieldType.value.flatMap((one) =>
                one.type === "literal" ? [one.value] : [],
              )
            : fieldType.type === "number"
              ? [1]
              : fieldType.type === "boolean"
                ? [true]
                : fieldType.type === "array"
                  ? [[]]
                  : ["x"]);
        calls = calls.flatMap((args) =>
          known.map((value) => ({ ...args, [field]: value })),
        );
      }
      for (const args of calls) {
        const answer = await f.world.t
          .withIdentity({
            subject: HR_USER,
            org_id: ORG_A,
            ...freshSignIn(HR_USER),
          } as never)
          .query(makeFunctionReference<"query">(name), args as never)
          .catch(() => null);
        if (answer === null) continue;
        answered.push(name);
        expect([name, JSON.stringify(answer).match(amounts)?.[0]]).toEqual([
          name,
          undefined,
        ]);
      }
    }
    // The scan reached what it is about, and most of the module with it.
    expect(answered).toEqual(
      expect.arrayContaining([
        "hr/payrollBankFiles:accounts",
        "hr/payrollReads:month",
        "hr/payrollReads:run",
        "hr/payrollReads:runs",
        "hr/payrollSettings:get",
        "hr/payrollSettings:proposal",
        "hr/payrollUnpaid:list",
        "hr/payslips:imports",
        "hr/peopleReports:report",
        "hr/payViews:list",
      ]),
    );
    expect(new Set(answered).size).toBeGreaterThan(80);
  });

  it("say where a run stands with people only", async () => {
    const f = await seeded();
    const { run } = ready(await f.call(HR_USER, reads.run, { runId: f.runId }));
    expect(run.totals).toEqual({
      employees: 1,
      blocked: 0,
      warned: 1,
      paid: 0,
    });
    const [listed] = ready(await f.call(HR_USER, reads.runs, {})).items;
    expect(listed!.totals).toEqual(run.totals);
    expect(run.work).toBeNull();
  });
});

describe("who looked", () => {
  it("is read by access administrators, by name and without amounts", async () => {
    const f = await seeded();
    const amounts = await amountsOf(f);
    await f.look(HR_USER, salary.employeePay, { employeeId: f.id });
    vi.setSystemTime(NOW + MINUTE);
    await f.look(HR_USER, files.download, {
      file: "REGISTER",
      period: f.runId,
    });
    const list = modules["hr/payViews"]!.list as never as Parameters<
      typeof f.call<{ employeeId?: string }, { ok: boolean; items: object[] }>
    >[1];
    const { subject, userId } = await f.member("auditor");
    await f.onlyCodes(userId, ["access.roles.read"]);
    const all = await f.call(subject, list, {});
    expect(all.items).toMatchObject([
      { employeeCode: "E001", kind: "FILE", at: NOW + MINUTE },
      { employeeCode: "E001", kind: "SALARY", at: NOW },
    ]);
    expect((all.items[0] as { viewer: string }).viewer).toBeTruthy();
    expect(JSON.stringify(all)).not.toMatch(amounts);
    expect(
      (await f.call(subject, list, { employeeId: f.second })).items,
    ).toEqual([]);
    // Reading payroll, or running HR, does not open the list.
    for (const codes of [["hr.payroll.read"], ["hr.people.read"]]) {
      await f.onlyCodes(userId, codes);
      await expect(f.call(subject, list, {})).rejects.toThrow("DENIED");
    }
  });
});
