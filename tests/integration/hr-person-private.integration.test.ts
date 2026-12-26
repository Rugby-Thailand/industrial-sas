/**
 * Private details on the person page: a query answers dots, one value leaves
 * through a command that records who looked, and dots never come back in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as employeeDocuments from "../../convex/hr/employeeDocuments";
import * as employeeProfile from "../../convex/hr/employeeProfile";
import * as memberAccess from "../../convex/hr/memberAccess";
import * as setup from "../../convex/hr/setup";
import * as warnings from "../../convex/hr/warnings";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../fixtures/hr-backend";

const NATIONAL_ID = "1101700230708";
const PROFILE = {
  firstName: "Anan",
  nickname: "An",
  gender: "MALE" as const,
  birthDate: "1990-02-03",
  nationalId: NATIONAL_ID,
  religion: "Buddhist",
  maritalStatus: "MARRIED" as const,
  email: "anan@example.com",
  phone: "081-234-5621",
  lineId: "anan.s",
  address: "12/3 Soi 5",
  province: "Bangkok",
  emergencyName: "Suda",
  emergencyRelationship: "Wife",
  emergencyPhone: "0899999912",
};
const PAYMENT = {
  method: "BANK" as const,
  bankName: "KBank",
  accountNumber: "123-4-56412-3",
  accountName: "Anan Srisuk",
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.UTC(2026, 11, 26, 3));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function fixture() {
  const hr = await hrWorld({
    "hr/employeeDocuments": employeeDocuments,
    "hr/employeeProfile": employeeProfile,
    "hr/memberAccess": memberAccess,
    "hr/setup": setup,
    "hr/warnings": warnings,
  });
  const officer = await hr.member("officer", "HR_OFFICER");
  const person = await hr.member("person");
  const employeeId = await hr.employee("YK-1004", { userId: person.userId });
  saved(
    await hr.call(HR_USER, employeeProfile.saveEmployeeProfile, {
      requestId: hrRequestId(),
      employeeId,
      expectedVersion: 0,
      ...PROFILE,
    }),
  );
  saved(
    await hr.call(HR_USER, employeeProfile.saveEmployeePayment, {
      requestId: hrRequestId(),
      employeeId,
      expectedVersion: 0,
      ...PAYMENT,
    }),
  );
  const events = (action: string) =>
    hr.world.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter(
        (event) => event.action === action,
      ),
    );
  const reveal = (
    subject: string,
    field: "nationalId" | "accountNumber" | "religion",
    requestId = hrRequestId(),
  ) =>
    hr.call(subject, employeeProfile.reveal, { requestId, employeeId, field });
  return { ...hr, officer, person, employeeId, events, reveal };
}

describe("what a query answers", () => {
  it("shows names, and only dots for what identifies or reaches the person", async () => {
    const f = await fixture();
    const read = ready(
      await f.call(f.officer.subject, employeeProfile.employeeProfile, {
        employeeId: f.employeeId,
      }),
    );
    expect(read.profile).toEqual({
      firstName: "Anan",
      nickname: "An",
      gender: "MALE",
      province: "Bangkok",
      emergencyRelationship: "Wife",
      birthDate: "••••",
      nationalId: "•-••••-•••••-••-8",
      religion: "••••",
      maritalStatus: "••••",
      email: "••••",
      phone: "08•-•••-••21",
      lineId: "••••",
      address: "••••",
      emergencyName: "••••",
      emergencyPhone: "08•-•••-••12",
    });
    expect(read.masked).toEqual([
      "birthDate",
      "nationalId",
      "religion",
      "maritalStatus",
      "email",
      "phone",
      "lineId",
      "address",
      "emergencyName",
      "emergencyPhone",
    ]);
    const pay = ready(
      await f.call(f.officer.subject, employeeProfile.employeePayment, {
        employeeId: f.employeeId,
      }),
    );
    expect(pay.payment).toEqual({
      method: "BANK",
      bankName: "KBank",
      accountNumber: "•••• 4123",
      accountName: "••••",
    });
    expect(pay.masked).toEqual(["accountNumber", "accountName"]);
  });

  it("says nothing is masked for somebody without details", async () => {
    const f = await fixture();
    const employeeId = await f.employee("YK-1005");
    expect(
      ready(
        await f.call(HR_USER, employeeProfile.employeeProfile, { employeeId }),
      ),
    ).toEqual({ ok: true, profile: {}, masked: [], version: 0 });
    expect(
      ready(
        await f.call(HR_USER, employeeProfile.employeePayment, { employeeId }),
      ),
    ).toEqual({ ok: true, payment: null, masked: [], version: 0 });
  });
});

describe("showing one value", () => {
  it("records who looked, at which field and whose, and never the value", async () => {
    const f = await fixture();
    expect(
      saved(await f.reveal(f.officer.subject, "nationalId")),
    ).toMatchObject({
      field: "nationalId",
      value: NATIONAL_ID,
      replayed: false,
    });
    expect(
      saved(await f.reveal(f.officer.subject, "accountNumber")),
    ).toMatchObject({ field: "accountNumber", value: "1234564123" });
    const looked = await f.events("hr.employee.private.reveal");
    expect(looked).toMatchObject([
      {
        actorUserId: f.officer.userId,
        outcome: "ALLOWED",
        permissionCode: "hr.private.read",
        entityTable: "hrEmployeeProfiles",
        changes: [
          { field: "nationalId" },
          { field: "employeeId", to: f.employeeId },
        ],
      },
      {
        entityTable: "hrEmployeePayments",
        changes: [
          { field: "accountNumber" },
          { field: "employeeId", to: f.employeeId },
        ],
      },
    ]);
    const kept = JSON.stringify(
      await f.world.t.run(async (ctx) => [
        await ctx.db.query("auditEvents").collect(),
        await ctx.db.query("idempotencyRecords").collect(),
      ]),
    );
    expect(kept).not.toContain(NATIONAL_ID);
    expect(kept).not.toContain("1234564123");
  });

  it("records a repeated request again", async () => {
    const f = await fixture();
    const requestId = hrRequestId();
    saved(await f.reveal(f.officer.subject, "nationalId", requestId));
    expect(
      saved(await f.reveal(f.officer.subject, "nationalId", requestId)),
    ).toMatchObject({ replayed: true, value: NATIONAL_ID });
    const looked = await f.events("hr.employee.private.reveal");
    expect(looked).toHaveLength(2);
    expect(looked[1]!.changes).toEqual(looked[0]!.changes);
    expect(looked[1]).toMatchObject({
      actorUserId: f.officer.userId,
      outcome: "ALLOWED",
      requestId,
    });
  });

  it("refuses a field that is empty and an employee out of reach", async () => {
    const f = await fixture();
    const empty = await f.employee("YK-1005");
    const ask = (employeeId: string) =>
      f.call(f.officer.subject, employeeProfile.reveal, {
        requestId: hrRequestId(),
        employeeId,
        field: "nationalId",
      });
    expect(await ask(empty)).toMatchObject({
      written: false,
      error: { code: "NOT_FOUND" },
    });
    const elsewhere = await f.employee("YK-1006", {
      warehouseId: f.world.warehouses.alphaB,
    });
    await f.world.t.run(async (ctx) => {
      const membership = (await ctx.db
        .query("memberships")
        .filter((q) => q.eq(q.field("userId"), f.officer.userId))
        .unique())!;
      await ctx.db.patch(membership._id, { scopeMode: "WAREHOUSE_SCOPED" });
      await ctx.db.insert("membershipWarehouses", {
        orgId: f.world.orgA,
        membershipId: membership._id,
        warehouseId: f.world.warehouses.alphaA,
      } as never);
    });
    expect(await ask(elsewhere)).toMatchObject({
      written: false,
      error: { code: "NOT_FOUND" },
    });
    expect(
      (await f.events("hr.employee.private.reveal")).map(
        ({ outcome }) => outcome,
      ),
    ).toEqual(["DENIED", "DENIED"]);
  });

  it.each(["HR_EMPLOYEE", "HR_SUPERVISOR", "PAYROLL_APPROVER"])(
    "is refused to %s, who may not read private details",
    async (role) => {
      const f = await fixture();
      const reader = await f.member("reader", role);
      await expect(f.reveal(reader.subject, "nationalId")).rejects.toThrow(
        "DENIED",
      );
      for (const read of [
        employeeProfile.employeeProfile,
        employeeProfile.employeePayment,
      ])
        await expect(
          f.call(reader.subject, read, { employeeId: f.employeeId }),
        ).rejects.toThrow("DENIED");
    },
  );
});

describe("saving", () => {
  it("refuses dots, and keeps what was not sent", async () => {
    const f = await fixture();
    const save = (fields: object) =>
      f.call(HR_USER, employeeProfile.saveEmployeeProfile, {
        requestId: hrRequestId(),
        employeeId: f.employeeId,
        expectedVersion: 1,
        ...fields,
      });
    for (const [field, value] of [
      ["nationalId", "•-••••-•••••-••-8"],
      ["address", "••••"],
      ["religion", "••••"],
      ["phone", "08•-•••-••21"],
    ])
      expect(await save({ [field!]: value })).toMatchObject({
        written: false,
        error: { code: "MASKED_VALUE", field },
      });
    saved(await save({ nickname: "Nan" }));
    const stored = await f.world.t.run((ctx) =>
      ctx.db.query("hrEmployeeProfiles").first(),
    );
    expect(stored).toMatchObject({
      ...PROFILE,
      nickname: "Nan",
      version: 2,
    });

    const pay = (fields: object) =>
      f.call(HR_USER, employeeProfile.saveEmployeePayment, {
        requestId: hrRequestId(),
        employeeId: f.employeeId,
        expectedVersion: 1,
        method: "BANK",
        ...fields,
      });
    expect(await pay({ accountNumber: "•••• 4123" })).toMatchObject({
      written: false,
      error: { code: "MASKED_VALUE", field: "accountNumber" },
    });
    saved(await pay({ bankName: "SCB" }));
    expect(
      await f.world.t.run((ctx) => ctx.db.query("hrEmployeePayments").first()),
    ).toMatchObject({
      bankName: "SCB",
      accountNumber: "1234564123",
      accountName: "Anan Srisuk",
    });
  });
});

describe("opening a paper", () => {
  const storage = () => {
    vi.stubEnv("R2_BUCKET", "files-test");
    vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
    vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  };
  const attachment = (
    f: Awaited<ReturnType<typeof fixture>>,
    purpose: "EMPLOYEE_DOCUMENT" | "WARNING",
  ) =>
    f.world.t.run((ctx) =>
      ctx.db.insert("hrAttachments", {
        orgId: f.world.orgA,
        objectKey: `org/${f.world.orgA}/hr/${purpose}`,
        fileName: "paper.pdf",
        contentType: "application/pdf",
        size: 10,
        purpose,
        uploadedByUserId: f.world.userA,
        createdAt: 0,
      }),
    );

  it("records the document and the employee, also when a request repeats", async () => {
    storage();
    const f = await fixture();
    const attachmentId = await attachment(f, "EMPLOYEE_DOCUMENT");
    const { documentId } = saved(
      await f.call(HR_USER, employeeDocuments.save, {
        requestId: hrRequestId(),
        employeeId: f.employeeId,
        expectedVersion: 0,
        type: "EMPLOYMENT_CONTRACT",
        title: "Contract",
        attachmentIds: [attachmentId],
        visibleToEmployee: false,
      }),
    );
    const requestId = hrRequestId();
    const open = () =>
      f.call(f.officer.subject, employeeDocuments.openFile, {
        requestId,
        documentId: documentId as Id<"hrEmployeeDocuments">,
        attachmentId,
      });
    expect(saved(await open())).toMatchObject({ fileName: "paper.pdf" });
    expect(saved(await open())).toMatchObject({ replayed: true });
    const opened = await f.events("hr.employeeDocument.open");
    expect(opened).toHaveLength(2);
    for (const event of opened)
      expect(event).toMatchObject({
        actorUserId: f.officer.userId,
        entityTable: "hrEmployeeDocuments",
        entityId: documentId,
        changes: [{ field: "employeeId", to: f.employeeId }],
      });
  });

  it("records a warning's file the same way, and refuses an HR officer", async () => {
    storage();
    const f = await fixture();
    const attachmentId = await attachment(f, "WARNING");
    const { documentId } = saved(
      await f.call(HR_USER, warnings.issue, {
        requestId: hrRequestId(),
        employeeId: f.employeeId,
        level: "VERBAL",
        incidentDate: "2026-12-24",
        subject: "Late",
        details: "Late on Thursday.",
        attachmentIds: [attachmentId],
      }),
    );
    const open = (subject: string) =>
      f.call(subject, warnings.openFile, {
        requestId: hrRequestId(),
        warningId: documentId as Id<"hrWarningLetters">,
        attachmentId,
      });
    expect(saved(await open(HR_USER))).toMatchObject({ fileName: "paper.pdf" });
    expect(await f.events("hr.warning.openFile")).toMatchObject([
      {
        entityId: documentId,
        changes: [{ field: "employeeId", to: f.employeeId }],
      },
    ]);
    await expect(open(f.officer.subject)).rejects.toThrow("DENIED");
    await expect(
      f.call(f.officer.subject, warnings.list, { employeeId: f.employeeId }),
    ).rejects.toThrow("DENIED");
  });
});

describe("the two switches", () => {
  const read = (
    f: Awaited<ReturnType<typeof fixture>>,
    subject: string,
    employeeId: string = f.employeeId,
  ) => f.call(subject, memberAccess.employeeAccess, { employeeId });

  it("follow what was given, never the employee record", async () => {
    const f = await fixture();
    await f.employee("YK-1031", { supervisorUserId: f.person.userId });
    expect(ready(await read(f, f.officer.subject))).toEqual({
      ok: true,
      provisioned: true,
      account: {
        userId: f.person.userId,
        isSelf: false,
        roles: ["HR_EMPLOYEE"],
      },
    });
    saved(
      await f.call(f.officer.subject, memberAccess.setMemberAccess, {
        requestId: hrRequestId(),
        userId: f.person.userId,
        role: "HR_SUPERVISOR",
        granted: true,
      }),
    );
    expect(ready(await read(f, f.officer.subject)).account!.roles).toEqual([
      "HR_EMPLOYEE",
      "HR_SUPERVISOR",
    ]);
  });

  it("say when there is no account, and are refused without the right to give roles", async () => {
    const f = await fixture();
    const alone = await f.employee("YK-1005");
    expect(ready(await read(f, HR_USER, alone)).account).toBeNull();
    expect(await read(f, HR_USER, "nobody")).toMatchObject({
      ok: false,
      code: "NOT_FOUND",
    });
    const payroll = await f.member("payroll", "PAYROLL_OFFICER");
    await expect(read(f, payroll.subject)).rejects.toThrow("DENIED");
  });
});

it("tells how many people report to somebody and where their supervisor's page is", async () => {
  const f = await fixture();
  const report = await f.employee("YK-1031", {
    supervisorUserId: f.person.userId,
  });
  await f.employee("YK-1032", {
    supervisorUserId: f.person.userId,
    status: "INACTIVE",
    separation: {
      type: "RESIGNATION",
      lastWorkingDate: "2026-11-30",
      reason: "Moved",
    },
  });
  const read = async (employeeId: string) =>
    ready(await f.call(f.officer.subject, setup.employee, { employeeId }))
      .employee;
  expect(await read(f.employeeId)).toMatchObject({
    reports: { count: 1, more: false },
  });
  expect(await read(report)).toMatchObject({
    reports: { count: 0, more: false },
    supervisorEmployeeId: f.employeeId,
  });
});
