/** Who may approve a pay run, give it back, open it again, and pay from it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import * as files from "../../../convex/hr/payrollFiles";
import * as payments from "../../../convex/hr/payrollPayments";
import * as reads from "../../../convex/hr/payrollReads";
import * as runs from "../../../convex/hr/payrollRuns";
import { HR_USER, hrRequestId, ready, saved } from "../../fixtures/hr-backend";
import { memberChanges } from "../../fixtures/hr-members";
import { payrollWorld } from "../../fixtures/hr-payroll";

const DECEMBER = ["2026-11-26", "2026-12-25"] as const;
const REASON = "โอทีของสมชายเกินไป 1,250 บาท";

beforeEach(() => {
  vi.stubEnv("HR_PAYSLIP_PROVIDER_FRESHNESS_ENABLED", "true");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 28, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** A calculated November of two people; the first one calculated it. */
async function calculated(options: Parameters<typeof payrollWorld>[1] = {}) {
  const f = await payrollWorld({}, options);
  const preparer = await f.employee("E001");
  const other = await f.employee("E002");
  const people = [preparer, other];
  for (const id of people) await f.pay(id, 2_000_000);
  // Nobody sets their own pay, so the account is linked afterwards.
  await f.world.t.run((ctx) =>
    ctx.db.patch(preparer, { userId: f.world.userA }),
  );
  await f.close(Object.fromEntries(people.map((id) => [id, {}])));
  const runId = await f.create();
  await f.calculate(runId);
  const act =
    (fn: typeof runs.sendBack | typeof runs.reopen) =>
    async (
      over: {
        subject?: string;
        reason?: string;
        expectedVersion?: number;
        requestId?: string;
      } = {},
    ) =>
      f.call(over.subject ?? f.approver.subject, fn, {
        requestId: over.requestId ?? hrRequestId(),
        runId,
        expectedVersion: over.expectedVersion ?? (await f.version(runId)),
        reason: over.reason ?? REASON,
      });
  const run = async (subject = HR_USER) =>
    ready(
      await f.call(subject, reads.month, {
        payMonth: "2026-11",
        fallback: "2026-11",
      }),
    ).runs[0]!;
  return {
    ...f,
    ...memberChanges(f.world),
    people,
    runId,
    run,
    sendBack: act(runs.sendBack),
    reopen: act(runs.reopen),
  };
}

describe("giving a calculated run back", () => {
  it("says why on the page, and tells whoever calculated it without the reason", async () => {
    const f = await calculated();
    const requestId = hrRequestId();
    const expectedVersion = await f.version(f.runId);
    const answer = await f.sendBack({ requestId, expectedVersion });
    expect(answer).toMatchObject({ written: true, status: "DRAFT" });
    expect(await f.run()).toMatchObject({
      status: "DRAFT",
      sentBack: { reason: REASON, by: "approver" },
    });
    // The same request again is the same answer, not a second notice.
    expect(await f.sendBack({ requestId, expectedVersion })).toMatchObject({
      written: true,
      replayed: true,
    });
    const notices = await f.all("hrNotifications");
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      employeeId: f.people[0],
      event: "PAYROLL_SENT_BACK",
      title: "2026-11",
      resourceId: "2026-11",
    });
    expect(JSON.stringify(notices)).not.toContain("1,250");
    // The reason is kept for later, with who gave it.
    expect(JSON.stringify(await f.all("auditEvents"))).toContain(REASON);

    expect(await f.confirm(f.runId)).toMatchObject({
      error: { code: "PAYROLL_STATUS_INVALID" },
    });
    await f.calculate(f.runId);
    expect(await f.run()).toMatchObject({
      status: "CALCULATED",
      sentBack: null,
    });
    // Each time it comes back is a notice of its own.
    saved(await f.sendBack());
    expect(await f.all("hrNotifications")).toHaveLength(2);
  });

  it("works when whoever calculated has no employee record", async () => {
    const f = await calculated();
    await f.world.t.run((ctx) =>
      ctx.db.patch(f.people[0]!, { userId: undefined }),
    );
    expect(await f.sendBack()).toMatchObject({ status: "DRAFT" });
    expect(await f.all("hrNotifications")).toEqual([]);
  });

  it("is refused without a reason, at another version or in another state", async () => {
    const f = await calculated();
    const before = await f.all("hrPayrollRuns");
    for (const reason of ["", "   ", "x".repeat(301)])
      expect(await f.sendBack({ reason })).toMatchObject({
        error: { code: "REASON_REQUIRED", field: "reason" },
      });
    expect(await f.sendBack({ expectedVersion: 0 })).toMatchObject({
      error: { code: "VERSION_CONFLICT" },
    });
    expect(await f.all("hrPayrollRuns")).toEqual(before);
    expect(await f.all("hrNotifications")).toEqual([]);
    expect(await f.confirm(f.runId)).toMatchObject({ status: "CONFIRMED" });
    expect(await f.sendBack()).toMatchObject({
      error: { code: "PAYROLL_STATUS_INVALID" },
    });
    await f.world.t.run((ctx) =>
      ctx.db.patch(f.runId, {
        status: "CALCULATED",
        work: { kind: "CONFIRMING", step: 1, actorUserId: f.world.userA },
      }),
    );
    expect(await f.sendBack()).toMatchObject({
      error: { code: "PAYROLL_BUSY" },
    });
  });

  it("belongs to the approver of the whole company", async () => {
    const f = await calculated();
    const officer = await f.member("payOfficer", "PAYROLL_OFFICER");
    await expect(f.sendBack({ subject: officer.subject })).rejects.toThrow(
      "AUTHORIZATION_DENIED",
    );
    const held = await f.member("oneSite", "PAYROLL_APPROVER");
    await f.onlySites(held.userId, [f.world.warehouses.alphaA]);
    expect(await f.sendBack({ subject: held.subject })).toMatchObject({
      error: { code: "PAYROLL_SCOPE_REQUIRED" },
    });
    expect((await f.run()).status).toBe("CALCULATED");
  });
});

describe("approving a run", () => {
  it("is refused for whoever calculated it, whatever they hold", async () => {
    const f = await calculated();
    expect(await f.confirm(f.runId, HR_USER)).toMatchObject({
      error: { code: "PAYROLL_APPROVER_REQUIRED" },
    });
    expect(await f.run()).toMatchObject({ calculatedByMe: true });
    // Sending it back to oneself does not make it somebody else's.
    saved(await f.sendBack({ subject: HR_USER }));
    expect(await f.all("hrNotifications")).toEqual([]);
    await f.calculate(f.runId);
    expect(await f.confirm(f.runId, HR_USER)).toMatchObject({
      error: { code: "PAYROLL_APPROVER_REQUIRED" },
    });
    expect((await f.run()).status).toBe("CALCULATED");
  });

  it("needs the permission, the whole company and the version on screen", async () => {
    const f = await calculated();
    const officer = await f.member("payOfficer", "PAYROLL_OFFICER");
    await expect(f.confirm(f.runId, officer.subject)).rejects.toThrow(
      "AUTHORIZATION_DENIED",
    );
    const held = await f.member("oneSite", "PAYROLL_APPROVER");
    await f.onlySites(held.userId, [f.world.warehouses.alphaA]);
    expect(
      await f.call(held.subject, runs.confirm, {
        requestId: hrRequestId(),
        runId: f.runId,
        expectedVersion: await f.version(f.runId),
      }),
    ).toMatchObject({ error: { code: "PAYROLL_SCOPE_REQUIRED" } });
    expect(
      await f.call(f.approver.subject, runs.confirm, {
        requestId: hrRequestId(),
        runId: f.runId,
        expectedVersion: 0,
      }),
    ).toMatchObject({ error: { code: "VERSION_CONFLICT" } });
    expect((await f.run()).status).toBe("CALCULATED");
  });
});

describe("opening an approved run again", () => {
  it("shows the reason and tells whoever calculated it", async () => {
    const f = await calculated();
    await f.confirm(f.runId);
    expect(await f.reopen({ reason: " " })).toMatchObject({
      error: { code: "REASON_REQUIRED" },
    });
    expect(await f.reopen()).toMatchObject({ status: "DRAFT" });
    expect(await f.run()).toMatchObject({
      status: "DRAFT",
      sentBack: { reason: REASON, by: "approver" },
    });
    expect(await f.all("hrNotifications")).toMatchObject([
      { employeeId: f.people[0], event: "PAYROLL_SENT_BACK" },
    ]);
  });

  it("is refused before approval, without the permission, and once a later month is approved", async () => {
    const f = await calculated();
    expect(await f.reopen()).toMatchObject({
      error: { code: "PAYROLL_STATUS_INVALID" },
    });
    await f.confirm(f.runId);
    const officer = await f.member("payOfficer", "PAYROLL_OFFICER");
    await expect(f.reopen({ subject: officer.subject })).rejects.toThrow(
      "AUTHORIZATION_DENIED",
    );
    await f.close(
      Object.fromEntries(f.people.map((id) => [id, {}])),
      1,
      undefined,
      DECEMBER,
    );
    const december = await f.create({ payMonth: "2026-12" });
    await f.calculate(december);
    expect(await f.confirm(december)).toMatchObject({ status: "CONFIRMED" });
    expect(await f.reopen()).toMatchObject({
      error: { code: "PAYROLL_LATER_RUN_CONFIRMED" },
    });
    expect(await f.all("hrNotifications")).toEqual([]);
  });
});

describe("paying from here", () => {
  const paying = async () => {
    const f = await calculated();
    await f.confirm(f.runId);
    const rows = (await f.rowsOf(f.runId)).map((row) => row._id as string);
    const pay = (requestId = hrRequestId(), rowId = rows[0]!) =>
      f.call(HR_USER, payments.record, {
        requestId,
        runId: f.runId,
        results: [{ rowId, status: "PAID" }],
      });
    const download = (
      file: "BANK" | "REGISTER" | "SSO" | "PND1",
      requestId = hrRequestId(),
    ) =>
      f.freshCall(HR_USER, files.download, {
        requestId,
        file,
        period: file === "BANK" || file === "REGISTER" ? f.runId : "2026-11",
      });
    const on = async () =>
      ready(await f.call(HR_USER, reads.month, { fallback: "2026-11" }))
        .paymentsOn;
    return { ...f, rows, pay, download, on };
  };
  const OFF = { error: { code: "PAYROLL_PAYMENTS_OFF" } };

  it("is off for every company until an operator turns it on", async () => {
    const f = await paying();
    expect(await f.on()).toBe(false);
    expect(await f.pay()).toMatchObject(OFF);
    const refused = await f.download("BANK");
    expect(refused).toMatchObject(OFF);
    expect(refused).not.toHaveProperty("csv");
    expect(await f.run()).toMatchObject({
      status: "CONFIRMED",
      totals: { paid: 0 },
    });
    // What the comparison and the accountant need stays open.
    for (const file of ["REGISTER", "SSO", "PND1"] as const)
      expect(await f.download(file)).toMatchObject({ written: true });
    // A stranger's switch is not this company's.
    await f.world.t.mutation(internal.hr.payrollProvision.setPayments, {
      orgId: f.world.orgB as Id<"organizations">,
      enabled: true,
    });
    expect(await f.pay()).toMatchObject(OFF);
  });

  it("works once it is on, and stops for repeated requests once it is off", async () => {
    const f = await paying();
    expect(await f.payFromHere(true)).toEqual({ enabled: true, changed: true });
    expect(await f.payFromHere(true)).toEqual({
      enabled: true,
      changed: false,
    });
    expect(await f.on()).toBe(true);
    const [paid, file] = [hrRequestId(), hrRequestId()];
    expect(await f.pay(paid)).toMatchObject({ status: "CONFIRMED", paid: 1 });
    expect(await f.pay(paid)).toMatchObject({ replayed: true, paid: 1 });
    saved(await f.download("BANK", file));
    expect(await f.download("BANK", file)).toMatchObject({ replayed: true });

    expect(await f.payFromHere(false)).toMatchObject({ changed: true });
    expect(await f.pay(paid)).toMatchObject(OFF);
    expect(await f.download("BANK", file)).toMatchObject(OFF);
    expect(await f.pay(hrRequestId(), f.rows[1]!)).toMatchObject(OFF);
    // What was recorded stays, and so does who turned it on and off.
    expect((await f.run()).totals.paid).toBe(1);
    expect(
      (await f.all("auditEvents"))
        .map((event) => event.action)
        .filter((action) => String(action).startsWith("hr.payroll.payments.")),
    ).toEqual(["hr.payroll.payments.on", "hr.payroll.payments.off"]);
  });

  it("still needs the payment permission", async () => {
    const f = await paying();
    await f.payFromHere(true);
    const record = (subject: string) =>
      f.call(subject, payments.record, {
        requestId: hrRequestId(),
        runId: f.runId,
        results: [{ rowId: f.rows[0]!, status: "PAID" }],
      });
    const payApprover = await f.member("payApprover", "PAYROLL_APPROVER");
    await expect(record(payApprover.subject)).rejects.toThrow(
      "AUTHORIZATION_DENIED",
    );
    const held = await f.member("oneSite", "PAYROLL_OFFICER");
    await f.onlySites(held.userId, [f.world.warehouses.alphaA]);
    expect(await record(held.subject)).toMatchObject({
      error: { code: "PAYROLL_SCOPE_REQUIRED" },
    });
  });
});
