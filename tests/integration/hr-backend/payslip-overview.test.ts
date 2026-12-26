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
  /** One upload of up to 20 people; the import takes no more at a time. */
  const file = async (
    month: string,
    status: "STAGED" | "PUBLISHED" | "DISCARDED",
    people: readonly string[],
    orgId?: string,
  ) => {
    const range = { from: `${month}-01`, to: `${month}-28` };
    const importId = await insert(
      "hrPayslipImports",
      {
        ...range,
        sourceName: "payroll.csv",
        sourceCsv: "code,net\nE001,18250.00",
        sourceHash: "hash",
        policyVersionId,
        status,
        rowCount: people.length,
        createdAt: (createdAt += 1),
        createdByUserId: world.userA,
      },
      orgId,
    );
    const rows = [];
    for (const employeeId of people)
      rows.push(
        await insert(
          "hrPayslipRows",
          {
            ...range,
            importId,
            employeeId,
            warehouseId: world.warehouses.alphaA,
            employeeCode: "E001",
            employeeName: "Name",
            paymentDate: `${month}-28`,
            gross: 1_825_000,
            deductions: 0,
            net: 1_825_000,
            sourceHash: "hash",
            version: status === "PUBLISHED" ? 1 : 0,
            ...(status === "PUBLISHED" ? { publishedAt: createdAt } : {}),
          },
          orgId,
        ),
      );
    return rows;
  };
  const people = async (count: number, from = 0) => {
    const ids = [];
    for (let index = from; index < from + count; index += 1)
      ids.push(await hr.employee(`E${String(index).padStart(3, "0")}`));
    return ids;
  };
  const look = async (args: { before?: string } = {}) =>
    ready(await hr.call(HR_USER, overview.overview, args));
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
  return { ...hr, file, people, look, repayment };
}

it("adds up the files of a month and keeps an unsent one in sight", async () => {
  const f = await filesWorld();
  const all = await f.people(45);
  // 45 people fit in three files, and one of them is still to be sent.
  await f.file("2026-11", "PUBLISHED", all.slice(0, 20));
  const [old] = await f.file("2026-11", "PUBLISHED", all.slice(20, 40));
  await f.file("2026-11", "STAGED", all.slice(40));
  // One payslip was corrected: the same person, once. A dropped file is not one.
  const [corrected] = await f.file("2026-11", "PUBLISHED", all.slice(20, 21));
  await f.world.t.run((ctx) =>
    ctx.db.patch(old as never, { supersededById: corrected } as never),
  );
  await f.file("2026-11", "DISCARDED", all.slice(0, 20));
  await f.file("2026-12", "STAGED", all.slice(0, 9), f.world.orgB);
  const answer = await f.look();
  expect(answer).toMatchObject({
    ok: true,
    months: [{ payMonth: "2026-11", sent: 40, waiting: 5, more: false }],
    before: null,
  });
  expect(JSON.stringify(answer)).not.toMatch(/E001|18250|1825000/);
});

it("counts people who pay back an advance once each", async () => {
  const f = await filesWorld();
  const [one, two, paid] = await f.people(3);
  await f.repayment(one!, 1);
  await f.repayment(one!, 2);
  await f.repayment(two!, 1);
  await f.repayment(paid!, 1, "CONSUMED");
  const answer = await f.look();
  expect(answer).toMatchObject({
    months: [],
    advances: { people: 2, more: false },
  });
  expect(JSON.stringify(answer)).not.toContain("50000");
});

it("goes through every month, whole months at a time", async () => {
  const f = await filesWorld();
  const [one, two] = await f.people(2);
  const months = Array.from({ length: 14 }, (_, index) => {
    const at = 2025 * 12 + 10 + index;
    return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
  });
  // Two files a month: 28, where the page used to stop at 24.
  for (const month of months) {
    await f.file(month, "PUBLISHED", [one!]);
    await f.file(month, "STAGED", [two!]);
  }
  const seen = [];
  for (let before: string | null | undefined; before !== null;) {
    const page = (await f.look(before === undefined ? {} : { before })) as {
      months: { payMonth: string; sent: number; waiting: number }[];
      before: string | null;
    };
    seen.push(...page.months);
    before = page.before;
  }
  expect(seen).toEqual(
    [...months]
      .reverse()
      .map((payMonth) => ({ payMonth, sent: 1, waiting: 1, more: false })),
  );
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
