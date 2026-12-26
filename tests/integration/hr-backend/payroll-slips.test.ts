/** What a member sees of their own payslips, and everything that refuses. */
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as payments from "../../../convex/hr/payrollPayments";
import * as runs from "../../../convex/hr/payrollRuns";
import * as slips from "../../../convex/hr/payrollSlips";
import {
  freshSignIn,
  HR_USER,
  hrRequestId,
  ready,
  saved,
} from "../../fixtures/hr-backend";
import { memberChanges } from "../../fixtures/hr-members";
import { payrollWorld } from "../../fixtures/hr-payroll";

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 10, 27, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** An approved November of two people with accounts, not paid yet. */
async function approved() {
  const f = await payrollWorld({}, { payments: true });
  const staff = await f.member("staff");
  const other = await f.member("other");
  const ids = [
    await f.employee("E001", { userId: staff.userId }),
    await f.employee("E002", { userId: other.userId }),
  ];
  for (const id of ids) await f.pay(id, 2_000_000);
  await f.close(Object.fromEntries(ids.map((id) => [id, {}])));
  const runId = await f.create();
  await f.calculate(runId);
  await f.confirm(runId);
  const rows = (await f.all("hrPayrollRows")) as unknown as {
    _id: string;
    employeeId: string;
  }[];
  const rowOf = (index: number) =>
    rows.find((row) => row.employeeId === ids[index])!._id;
  const record = async (status: "PAID" | "FAILED", ...rowIds: string[]) =>
    saved(
      await f.call(HR_USER, payments.record, {
        requestId: hrRequestId(),
        runId,
        results: rowIds.map((rowId) =>
          status === "PAID"
            ? { rowId, status }
            : { rowId, status, reason: "บัญชีปิดแล้ว" },
        ),
      }),
    );
  const list = async (subject: string) =>
    ready(await f.call(subject, slips.self, {})).items;
  const open = (subject: string, rowId: string, requestId = hrRequestId()) =>
    f.freshCall(subject, slips.open, { requestId, rowId });
  return { ...f, staff, other, runId, rowOf, record, list, open };
}

it("lists the member's own payslips once they are out, without a figure", async () => {
  const f = await approved();
  expect(await f.list(f.staff.subject)).toEqual([]);
  await f.record("PAID", f.rowOf(0));
  const [slip, ...rest] = await f.list(f.staff.subject);
  expect(rest).toEqual([]);
  expect(slip).toEqual({
    id: f.rowOf(0),
    kind: "REGULAR",
    payMonth: "2026-11",
    from: "2026-10-26",
    to: "2026-11-25",
    payDate: "2026-11-30",
    releasedAt: Date.now(),
    paid: true,
  });
  // The other person is not paid yet, so has none.
  expect(await f.list(f.other.subject)).toEqual([]);

  // The bank sent the money back: the payslip stays, but nobody is paid.
  await f.record("FAILED", f.rowOf(0));
  expect(await f.list(f.staff.subject)).toMatchObject([
    { id: f.rowOf(0), paid: false },
  ]);
});

it("opens only the member's own payslip, and only once it is out", async () => {
  const f = await approved();
  const notFound = { written: false, error: { code: "NOT_FOUND" } };
  // Approved, but not out yet.
  expect(await f.open(f.staff.subject, f.rowOf(0))).toMatchObject(notFound);
  await f.record("PAID", f.rowOf(0), f.rowOf(1));
  expect(await f.open(f.staff.subject, f.rowOf(0))).toMatchObject({
    written: true,
    net: 1_912_500,
    lines: [
      { code: "SALARY", amountSatang: 2_000_000 },
      { code: "SSO", amountSatang: 87_500 },
    ],
  });
  for (const [subject, rowId] of [
    [f.other.subject, f.rowOf(0)],
    // Whoever prepares payroll opens the run, not somebody's payslip.
    [HR_USER, f.rowOf(0)],
    [f.staff.subject, f.rowOf(1)],
    [f.staff.subject, f.runId],
    [f.staff.subject, "nothing"],
  ] as const)
    expect(await f.open(subject, rowId)).toEqual({
      ...notFound,
      error: expect.objectContaining({ code: "NOT_FOUND" }),
    });
});

it("asks for a recent sign-in, also when the same request comes again", async () => {
  const f = await approved();
  await f.record("PAID", f.rowOf(0));
  const args = { requestId: hrRequestId(), rowId: f.rowOf(0) };
  const old = () => f.call(f.staff.subject, slips.open, args);
  const refused = {
    written: false,
    error: { code: "REVERIFICATION_REQUIRED", reason: "10" },
  };
  expect(await old()).toMatchObject(refused);
  expect(await f.freshCall(f.staff.subject, slips.open, args)).toMatchObject({
    written: true,
    replayed: false,
    net: 1_912_500,
  });
  const again = await old();
  expect(again).toMatchObject(refused);
  expect(JSON.stringify(again)).not.toContain("1912500");
  // Ten minutes later the sign-in of before is too old by itself.
  const claims = freshSignIn(f.staff.subject);
  vi.setSystemTime(Date.now() + 10 * 60_000 + 1000);
  const client = f.world.t.withIdentity({
    subject: f.staff.subject,
    ...claims,
    org_id: "org_fixture_a",
  } as never);
  expect(
    await client.mutation(
      makeFunctionReference<"mutation">("hr/payrollSlips:open"),
      args,
    ),
  ).toMatchObject({ ok: true, value: refused });

  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "");
  expect(await f.open(f.staff.subject, f.rowOf(0))).toMatchObject({
    error: { code: "PAYSLIP_CAPABILITY_UNAVAILABLE" },
  });
});

it("needs the member's own access, and stops with it", async () => {
  const f = await approved();
  await f.record("PAID", f.rowOf(0));
  const requestId = hrRequestId();
  saved(await f.open(f.staff.subject, f.rowOf(0), requestId));
  await memberChanges(f.world).onlyCodes(f.staff.userId, ["hr.people.read"]);
  await expect(f.list(f.staff.subject)).rejects.toThrow("DENIED:");
  await expect(f.open(f.staff.subject, f.rowOf(0), requestId)).rejects.toThrow(
    "DENIED:",
  );
});

it("takes a payslip back while its run is open again", async () => {
  const f = await approved();
  // Out at approval, as a company may choose before it pays from here.
  await f.world.t.run(async (ctx) => {
    const settings = await ctx.db.query("hrPayrollSettings").unique();
    await ctx.db.patch("hrPayrollSettings", settings!._id, {
      payslipRelease: "CONFIRMED",
    });
    for (const row of await ctx.db.query("hrPayrollRows").collect())
      await ctx.db.patch("hrPayrollRows", row._id, { releasedAt: Date.now() });
  });
  const requestId = hrRequestId();
  saved(await f.open(f.staff.subject, f.rowOf(0), requestId));
  expect(await f.list(f.staff.subject)).toMatchObject([{ paid: false }]);
  saved(
    await f.call(f.approver.subject, runs.reopen, {
      requestId: hrRequestId(),
      runId: f.runId,
      expectedVersion: await f.version(f.runId),
      reason: "Overtime was missing",
    }),
  );
  expect(await f.list(f.staff.subject)).toEqual([]);
  // The answer from before is not kept either.
  expect(await f.open(f.staff.subject, f.rowOf(0), requestId)).toMatchObject({
    written: false,
    error: { code: "NOT_FOUND" },
  });
});

it("records that a payslip was opened, never what it says", async () => {
  const f = await approved();
  await f.record("PAID", f.rowOf(0));
  await f.open(f.staff.subject, f.rowOf(0));
  const log = (await f.all("auditEvents")).filter((row) =>
    JSON.stringify(row).includes("hr.payroll.payslip.open"),
  );
  expect(log).toHaveLength(1);
  expect(JSON.stringify(log)).not.toMatch(/1912500|2000000|87500|19125|20000/);
});
