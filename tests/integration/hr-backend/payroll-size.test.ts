/** One month of 505 people from calculation to files, through every step. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as files from "../../../convex/hr/payrollFiles";
import * as payments from "../../../convex/hr/payrollPayments";
import * as reads from "../../../convex/hr/payrollReads";
import * as runs from "../../../convex/hr/payrollRuns";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { payrollWorld } from "../../fixtures/hr-payroll";

const PEOPLE = 505;
/** Twenty people a step, for a calculation and for an approval. */
const STEPS = Math.ceil(PEOPLE / 20);
/** ฿20,000 less ฿875 social security. */
const NET = 1_912_500;

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 10, 27, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const codeOf = (index: number) => `E${String(index).padStart(4, "0")}`;

/** Everybody earns the same, is paid by bank and worked the whole month. */
async function company() {
  const f = await payrollWorld({}, { payments: true });
  const { world } = f;
  const stamp = {
    orgId: world.orgA,
    version: 1,
    createdAt: 0,
    createdByUserId: world.userA,
    updatedAt: 0,
    updatedByUserId: world.userA,
  };
  const ids: Id<"hrEmployees">[] = [];
  for (let index = 0; index < PEOPLE; index += 1)
    ids.push(await f.employee(codeOf(index)));
  await world.t.run(async (ctx) => {
    for (const [index, employeeId] of ids.entries()) {
      await ctx.db.insert("hrSalaries", {
        ...stamp,
        employeeId,
        effectiveDate: "2026-01-01",
        payType: "MONTHLY",
        amountSatang: 2_000_000,
        reason: "Start",
      });
      await ctx.db.insert("hrPayrollProfiles", {
        ...stamp,
        employeeId,
        tax: { mode: "NONE" },
        ssoMember: true,
      });
      await ctx.db.insert("hrEmployeePayments", {
        ...stamp,
        employeeId,
        method: "BANK",
        bankName: "Bank",
        accountNumber: String(1_000_000_000 + index),
        accountName: "Holder",
      } as never);
    }
  });
  await f.close(Object.fromEntries(ids.map((id) => [id, {}])));
  /** Follow a staged command; answers how many steps it took. */
  const follow = async (subject: string, first: unknown, runId: string) => {
    let answer = first as { work?: { step: number } | null };
    let steps = 1;
    while (answer.work) {
      answer = saved(
        await f.call(subject, runs.advance, {
          requestId: hrRequestId(),
          runId,
          step: answer.work.step,
        }),
      ) as typeof answer;
      steps += 1;
    }
    return { steps, answer };
  };
  return { ...f, ids, follow };
}

/** A whole file, a part at a time as the page reads it. */
async function wholeFile(
  f: Awaited<ReturnType<typeof company>>,
  file: "BANK" | "REGISTER",
  runId: string,
) {
  const lines: string[] = [];
  let cursor: string | null | undefined;
  while (cursor !== null) {
    const part = saved(
      await f.freshCall(HR_USER, files.download, {
        requestId: hrRequestId(),
        file,
        period: runId,
        ...(cursor === undefined ? {} : { cursor }),
      }),
    ) as unknown as { csv: string; nextCursor: string | null };
    lines.push(...part.csv.trim().split("\r\n"));
    ({ nextCursor: cursor } = part);
  }
  // Only the first part has the names of the columns.
  return lines.slice(1).map((line) => line.split(","));
}

it("calculates, approves, pays and writes the files of 505 people", async () => {
  const f = await company();
  const runId = await f.create();
  const calculated = await f.follow(HR_USER, await f.calculate(runId), runId);
  expect(calculated).toMatchObject({
    steps: STEPS,
    answer: { status: "CALCULATED", employees: PEOPLE, blocked: 0 },
  });
  const { totals } = await f.look(HR_USER, reads.totals, { runId });
  expect(totals).toMatchObject({ net: PEOPLE * NET });
  const confirmed = await f.follow(
    f.approver.subject,
    await f.confirm(runId),
    runId,
  );
  expect(confirmed).toMatchObject({
    steps: STEPS,
    answer: { status: "CONFIRMED" },
  });

  const codes = f.ids.map((_, index) => codeOf(index));
  const bank = await wholeFile(f, "BANK", runId);
  expect(bank.map((cells) => cells[2])).toEqual(codes);
  expect(new Set(bank.map((cells) => cells.at(-1)))).toEqual(
    new Set(["19125.00"]),
  );
  // Six parts, and one file as the page shows it.
  const month = await f.call(HR_USER, reads.month, {
    payMonth: "2026-11",
    fallback: "2026-11",
  });
  expect(ready(month).runs[0]!.bankFiles).toMatchObject([
    { people: PEOPLE, whole: true },
  ]);
  const register = await wholeFile(f, "REGISTER", runId);
  expect(register.map((cells) => cells[2])).toEqual(codes);

  const rows = await f.all("hrPayrollRows");
  for (let at = 0; at < rows.length; at += 100)
    saved(
      await f.call(HR_USER, payments.record, {
        requestId: hrRequestId(),
        runId,
        results: rows
          .slice(at, at + 100)
          .map((row) => ({ rowId: String(row._id), status: "PAID" as const })),
      }),
    );
  expect(ready(await f.call(HR_USER, reads.run, { runId })).run).toMatchObject({
    status: "PAID",
    totals: { employees: PEOPLE, paid: PEOPLE },
  });

  // Everybody leaves with an advance to pay back: the next run pays nobody,
  // names the first of them and counts the others.
  await f.world.t.run(async (ctx) => {
    for (const employeeId of f.ids) {
      await ctx.db.patch("hrEmployees", employeeId, {
        employmentEndDate: "2026-11-25",
      });
      await ctx.db.insert("hrPayAdjustments", {
        orgId: f.world.orgA,
        employeeId,
        payMonth: "2026-12",
        direction: "DEDUCTION",
        kind: "ADVANCE_REPAYMENT",
        label: "Advance",
        amountSatang: 50_000,
        taxable: false,
        ssoWage: false,
        sourceTable: "hrClaims",
        sourceId: employeeId,
        part: 1,
        status: "READY",
        createdAt: 0,
        createdByUserId: f.world.userA,
        updatedAt: 0,
      });
    }
  });
  const next = await f.create({ payMonth: "2026-12" });
  await f.follow(HR_USER, await f.calculate(next), next);
  const [run] = ready(
    await f.call(HR_USER, reads.month, {
      payMonth: "2026-12",
      fallback: "2026-12",
    }),
  ).runs;
  expect(run!.changes!.gone).toHaveLength(200);
  expect(run!.changes!.goneMore).toBe(PEOPLE - 200);
  expect(run!.owing.people).toHaveLength(100);
  expect(run!.owing.more).toBe(PEOPLE - 100);
  expect(await f.look(HR_USER, reads.totals, { runId: next })).toMatchObject({
    noticesMore: PEOPLE - 500,
  });
}, 120_000);
