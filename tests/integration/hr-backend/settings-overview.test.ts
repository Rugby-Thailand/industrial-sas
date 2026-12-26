import { describe, expect, it } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as approvalFlows from "../../../convex/hr/approvalFlows";
import * as claims from "../../../convex/hr/claims";
import * as clockPlaces from "../../../convex/hr/clockPlaces";
import * as peoplePolicy from "../../../convex/hr/peoplePolicy";
import * as requestSettings from "../../../convex/hr/requestSettings";
import * as settingsOverview from "../../../convex/hr/settingsOverview";
import * as workRules from "../../../convex/hr/workRules";
import { MINIMUM_OVERTIME_RATES } from "../../../convex/model/hr/workRuleConfig";
import { DEFAULT_PEOPLE_POLICY } from "../../../convex/hr/peoplePolicy";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../../fixtures/hr-backend";

const TODAY = "2099-06-15";
const fixture = () =>
  hrWorld({
    "hr/approvalFlows": approvalFlows,
    "hr/claims": claims,
    "hr/clockPlaces": clockPlaces,
    "hr/peoplePolicy": peoplePolicy,
    "hr/requestSettings": requestSettings,
    "hr/settingsOverview": settingsOverview,
    "hr/workRules": workRules,
  });

describe("the values beside the rows of HR settings", () => {
  it("says what works before anything is saved", async () => {
    const hr = await fixture();
    const answer = ready(
      await hr.call(HR_USER, settingsOverview.current, { today: TODAY }),
    );
    expect(answer.rules).toMatchObject({
      late: null,
      overtime: null,
      requestsOn: 7,
      requestsTotal: 7,
      leavers: { from: null, days: 0 },
      money: { expenseTypes: 0, advances: false },
      company: null,
      devices: 0,
      documentExample: "OT-209906-0001",
      policies: { leave: null, notices: null, payslips: null },
    });
    expect(answer.rules!.approvals.departments).toBe(0);
    expect(answer.rules!.approvals.kinds).toHaveLength(8);
    expect(
      answer.rules!.approvals.kinds.every(({ choice }) => choice === "LEAD"),
    ).toBe(true);
    expect(answer.rules!.places.every(({ set }) => !set)).toBe(true);
    expect(answer.shifts).toBe(0);
  });

  it("follows what was saved, and rules only from their date", async () => {
    const hr = await fixture();
    const places = ready(
      await hr.call(HR_USER, settingsOverview.current, { today: TODAY }),
    ).rules!.places;
    saved(
      await hr.call(HR_USER, workRules.save, {
        requestId: hrRequestId(),
        effectiveFrom: TODAY,
        expectedVersion: 0,
        rules: {
          attendance: { lateAfterMinutes: 5, absentAfterMinutes: 240 },
          overtime: { rates: { ...MINIMUM_OVERTIME_RATES, workday: 20_000 } },
        },
      }),
    );
    saved(
      await hr.call(HR_USER, approvalFlows.saveFlow, {
        requestId: hrRequestId(),
        kind: "EXPENSE",
        nodes: [{ type: "SUPERVISOR" }, { type: "HR" }],
        active: true,
        expectedVersion: 0,
      }),
    );
    saved(
      await hr.call(HR_USER, requestSettings.save, {
        requestId: hrRequestId(),
        key: "ADVANCE",
        enabled: false,
        reasonRequired: true,
        attachmentRequired: false,
        expectedVersion: 0,
      }),
    );
    saved(
      await hr.call(HR_USER, clockPlaces.savePlace, {
        requestId: hrRequestId(),
        warehouseId: hr.world.warehouses.alphaA as Id<"warehouses">,
        expectedVersion: 0,
        name: "Main gate",
        method: "GPS",
        placeType: "FACTORY",
        status: "ACTIVE",
        latitude: 13.7,
        longitude: 100.5,
        radiusMeters: 100,
      }),
    );
    saved(
      await hr.call(HR_USER, peoplePolicy.save, {
        requestId: hrRequestId(),
        expectedVersion: 0,
        ...DEFAULT_PEOPLE_POLICY,
        leaverAccessDays: 7,
        leaverAccessFrom: TODAY,
      }),
    );
    for (const [name, active] of [
      ["Travel", true],
      ["Old type", false],
    ] as const)
      saved(
        await hr.call(HR_USER, claims.saveCategory, {
          requestId: hrRequestId(),
          expectedVersion: 0,
          name,
          active,
          taxable: false,
          receiptRequired: true,
        }),
      );
    saved(
      await hr.call(HR_USER, claims.saveAdvanceSettings, {
        requestId: hrRequestId(),
        expectedVersion: 0,
        enabled: true,
        maxAmountSatang: 500_000,
        maxInstallments: 3,
        maxMonthsAhead: 1,
        minWorkedDays: 0,
        approvalDocumentRequired: false,
      }),
    );
    const { rules } = ready(
      await hr.call(HR_USER, settingsOverview.current, { today: TODAY }),
    );
    expect(rules).toMatchObject({
      late: { after: 5, absentAfter: 240 },
      overtime: { workday: 20_000 },
      requestsOn: 6,
      leavers: { from: TODAY, days: 7 },
      money: { expenseTypes: 1, advances: true },
    });
    expect(
      rules!.approvals.kinds.find(({ kind }) => kind === "EXPENSE"),
    ).toEqual({ kind: "EXPENSE", choice: "LEAD_HR" });
    // Its own page lists what is off as well, to turn it on again.
    const money = ready(await hr.call(HR_USER, settingsOverview.money, {}));
    expect(money.categories.map(({ name }) => name).sort()).toEqual([
      "Old type",
      "Travel",
    ]);
    expect(money.advances).toMatchObject({ enabled: true, version: 1 });
    const types = ready(
      await hr.call(HR_USER, settingsOverview.requestTypes, {}),
    );
    expect(types.items).toHaveLength(20);
    expect(types.items.find(({ key }) => key === "ADVANCE")).toMatchObject({
      enabled: false,
      version: 1,
    });
    expect(
      types.items.find(({ key }) => key === "LEAVE:ORDINATION"),
    ).toMatchObject({ enabled: false, version: 0 });
    expect(rules!.places.filter(({ set }) => set)).toHaveLength(1);
    expect(rules!.places).toHaveLength(places.length);
    const before = ready(
      await hr.call(HR_USER, settingsOverview.current, { today: "2099-06-14" }),
    );
    expect(before.rules).toMatchObject({ late: null, overtime: null });
  });

  it("leaves out the parts somebody may not open", async () => {
    const hr = await fixture();
    await hr.world.t.run(async (ctx) => {
      const role = await ctx.db.insert("roles", {
        orgId: hr.world.orgA,
        key: "PLANNER",
        name: "Planner",
        status: "ACTIVE",
        seeded: false,
      });
      await ctx.db.insert("rolePermissions", {
        orgId: hr.world.orgA,
        roleId: role,
        permissionCode: "hr.schedule.manage",
      });
      const userId = await ctx.db.insert("users", {
        clerkUserId: "user_planner",
        displayName: "Planner",
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId: hr.world.orgA,
        userId,
        clerkMembershipId: "orgmem_planner",
        status: "ACTIVE",
        scopeMode: "ORG_WIDE",
        effectiveFrom: 0,
      });
      await ctx.db.insert("membershipRoles", {
        orgId: hr.world.orgA,
        membershipId,
        roleId: role,
        grantedAt: 0,
      });
    });
    expect(
      ready(
        await hr.call("user_planner", settingsOverview.current, {
          today: TODAY,
        }),
      ),
    ).toEqual({ ok: true, rules: null, shifts: 0, holiday: null });
    const staff = await hr.member("staff");
    await expect(
      hr.call(staff.subject, settingsOverview.current, { today: TODAY }),
    ).rejects.toThrow("DENIED:AUTHORIZATION_DENIED");
  });

  it("refuses a date that is not one", async () => {
    const hr = await fixture();
    expect(
      await hr.call(HR_USER, settingsOverview.current, { today: "today" }),
    ).toEqual({ ok: false, code: "DATE_INVALID" });
  });
});
