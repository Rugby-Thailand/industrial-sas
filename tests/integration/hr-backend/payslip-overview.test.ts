/** The payslip files at a glance: counts by file, never a name or an amount. */
import { expect, it } from "vitest";
import * as overview from "../../../convex/hr/payslipOverview";
import { thailandDefaults } from "../../../convex/model/hr/policy";
import { HR_USER, hrWorld, ready } from "../../fixtures/hr-backend";

async function filesWorld() {
  const hr = await hrWorld({ "hr/payslipOverview": overview });
  const { world } = hr;
  const insert = (
    table: string,
    fields: Record<string, unknown>,
    orgId: string = world.orgA,
  ) =>
    world.t.run((ctx) =>
      ctx.db.insert(table as never, { orgId, ...fields } as never),
    ) as Promise<string>;
  const policyVersionId = await insert("hrPolicyVersions", {
    capability: "PAYSLIPS",
    config: thailandDefaults(),
    effectiveDate: "2026-01-01",
    version: 1,
    draftVersion: 1,
    preset: "TH_TEST",
    coverageConfirmed: true,
    existingBenefitsReviewed: true,
    activatedAt: 1,
    activatedByUserId: world.userA,
  });
  let createdAt = 0;
  const file = (
    month: string,
    status: string,
    rowCount: number,
    orgId?: string,
  ) =>
    insert(
      "hrPayslipImports",
      {
        from: `${month}-01`,
        to: `${month}-28`,
        sourceName: "payroll.csv",
        sourceCsv: "code,net\nE001,18250.00",
        sourceHash: "hash",
        policyVersionId,
        status,
        rowCount,
        createdAt: (createdAt += 1),
        createdByUserId: world.userA,
      },
      orgId,
    );
  const repayment = (employeeId: string, part: number, status = "READY") =>
    insert("hrPayAdjustments", {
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
      part,
      status,
      createdAt: 0,
      createdByUserId: world.userA,
      updatedAt: 0,
    });
  return { ...hr, file, repayment };
}

it("counts files and people who pay back an advance, newest first", async () => {
  const f = await filesWorld();
  await f.file("2026-10", "PUBLISHED", 60);
  await f.file("2026-11", "DISCARDED", 61);
  await f.file("2026-11", "PUBLISHED", 64);
  await f.file("2026-12", "STAGED", 65);
  await f.file("2026-12", "STAGED", 9, f.world.orgB);
  const [one, two, paid] = [
    await f.employee("E001"),
    await f.employee("E002"),
    await f.employee("E003"),
  ];
  await f.repayment(one, 1);
  await f.repayment(one, 2);
  await f.repayment(two, 1);
  await f.repayment(paid, 1, "CONSUMED");
  const answer = ready(await f.call(HR_USER, overview.overview, {}));
  expect(answer).toEqual({
    ok: true,
    imports: [
      {
        id: expect.any(String),
        from: "2026-12-01",
        to: "2026-12-28",
        sent: false,
        people: 65,
      },
      expect.objectContaining({ to: "2026-11-28", sent: true, people: 64 }),
      expect.objectContaining({ to: "2026-10-28", sent: true, people: 60 }),
    ],
    advances: { people: 2, more: false },
  });
  expect(JSON.stringify(answer)).not.toMatch(/E001|18250|50000/);
});

it("refuses staff, and an import holder who sees one workplace only", async () => {
  const f = await filesWorld();
  const staff = await f.member("staff");
  await expect(f.call(staff.subject, overview.overview, {})).rejects.toThrow(
    "DENIED:AUTHORIZATION_DENIED",
  );
  await f.world.t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .filter((q) => q.eq(q.field("clerkUserId"), HR_USER))
      .unique();
    const mine = (await ctx.db.query("memberships").collect()).find(
      (row) => row.userId === user!._id && row.orgId === f.world.orgA,
    );
    await ctx.db.patch(mine!._id, { scopeMode: "WAREHOUSE_SCOPED" });
  });
  expect(await f.call(HR_USER, overview.overview, {})).toEqual({
    ok: false,
    code: "PAYROLL_SCOPE_REQUIRED",
  });
});
