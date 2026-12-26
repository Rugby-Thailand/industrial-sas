/**
 * Staff and Team lead given by somebody who looks after some workplaces only:
 * to the people employed there, and to nobody else.
 */
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import * as memberAccess from "../../convex/hr/memberAccess";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../fixtures/hr-backend";

type Role = "HR_EMPLOYEE" | "HR_SUPERVISOR";

/** `limited` looks after `alphaA` only; the fixture user after everything. */
async function fixture() {
  const hr = await hrWorld({ "hr/memberAccess": memberAccess });
  const { alphaA, bravoA } = hr.world.warehouses;
  const limited = await hr.member("limited", "HR_OFFICER");
  const membershipOf = (userId: Id<"users">) =>
    hr.world.t.run(async (ctx) => {
      const rows = await ctx.db.query("memberships").collect();
      return rows.find((row) => row.userId === userId)!._id;
    });
  const membershipId = await membershipOf(limited.userId);
  await hr.world.t.run(async (ctx) => {
    await ctx.db.patch("memberships", membershipId, {
      scopeMode: "WAREHOUSE_SCOPED",
    });
    await ctx.db.insert("membershipWarehouses", {
      orgId: hr.world.orgA,
      membershipId,
      warehouseId: alphaA,
    });
  });
  const give = (
    subject: string,
    userId: Id<"users">,
    role: Role,
    granted: boolean,
  ) =>
    hr.call(subject, memberAccess.setMemberAccess, {
      requestId: hrRequestId(),
      userId,
      role,
      granted,
    });
  const rolesOf = async (userId: Id<"users">) => {
    const id = await membershipOf(userId);
    return hr.world.t.run(async (ctx) => {
      const rows = await ctx.db.query("membershipRoles").collect();
      const roles = await Promise.all(
        rows
          .filter((row) => row.membershipId === id)
          .map((row) => ctx.db.get("roles", row.roleId)),
      );
      return roles.map((role) => role!.key).sort();
    });
  };
  return { ...hr, alphaA, bravoA, limited, give, rolesOf };
}
const REFUSED = {
  written: false,
  error: { code: "MEMBER_OTHER_WORKPLACE", field: "userId" },
};

describe("giving Staff and Team lead with some workplaces only", () => {
  it("works for the people employed there", async () => {
    const f = await fixture();
    const near = await f.member("near");
    await f.employee("NEAR", { userId: near.userId });
    saved(await f.give(f.limited.subject, near.userId, "HR_SUPERVISOR", true));
    expect(await f.rolesOf(near.userId)).toEqual([
      "HR_EMPLOYEE",
      "HR_SUPERVISOR",
    ]);
    saved(await f.give(f.limited.subject, near.userId, "HR_EMPLOYEE", false));
    expect(await f.rolesOf(near.userId)).toEqual(["HR_SUPERVISOR"]);
  });

  it("is refused for somebody of another workplace, both ways", async () => {
    const f = await fixture();
    const far = await f.member("far");
    const record = await f.employee("FAR", {
      userId: far.userId,
      warehouseId: f.bravoA,
    });
    for (const [role, granted] of [
      ["HR_SUPERVISOR", true],
      ["HR_EMPLOYEE", false],
    ] as const)
      expect(
        await f.give(f.limited.subject, far.userId, role, granted),
      ).toMatchObject(REFUSED);
    expect(await f.rolesOf(far.userId)).toEqual(["HR_EMPLOYEE"]);
    expect(
      await f.call(f.limited.subject, memberAccess.employeeAccess, {
        employeeId: record,
      }),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    // Somebody who looks after every workplace still may.
    saved(await f.give(HR_USER, far.userId, "HR_SUPERVISOR", true));
  });

  it("leaves an account without an employee record to somebody without a limit", async () => {
    const f = await fixture();
    const loose = await f.member("loose");
    expect(
      await f.give(f.limited.subject, loose.userId, "HR_SUPERVISOR", true),
    ).toMatchObject(REFUSED);
    saved(await f.give(HR_USER, loose.userId, "HR_SUPERVISOR", true));
  });

  it("goes by every record of the account, on the page and in the command", async () => {
    const f = await fixture();
    const both = await f.member("both");
    const here = await f.employee("HERE", { userId: both.userId });
    await f.employee("THERE", { userId: both.userId, warehouseId: f.bravoA });
    expect(
      await f.give(f.limited.subject, both.userId, "HR_SUPERVISOR", true),
    ).toMatchObject(REFUSED);
    expect(
      await f.call(f.limited.subject, memberAccess.employeeAccess, {
        employeeId: here,
      }),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(
      ready(
        await f.call(HR_USER, memberAccess.employeeAccess, {
          employeeId: here,
        }),
      ).account,
    ).not.toBeNull();
  });
});
