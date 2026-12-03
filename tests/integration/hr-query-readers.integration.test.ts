import { expect, it } from "vitest";

import { employeeHistory, employeesPage } from "../../convex/hr/setup";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";
import { measured } from "../fixtures/query-read-stats";

it("reads shared employee relationships and overlapping history labels once per query", async () => {
  const world = await createConvexTenantWorld();
  await seedConvexAuthorization(world, { roleA: "HR_ADMIN" });
  const orgId = world.orgA;
  const warehouseId = world.warehouses.alphaA;
  const audit = {
    orgId,
    version: 1,
    createdAt: 1,
    createdByUserId: world.userA,
    updatedAt: 1,
    updatedByUserId: world.userA,
  };
  const { employeeId, branchId, former } = await world.t.run(async ({ db }) => {
    const branchId = await db.insert("hrBranches", {
      ...audit,
      name: "Bangkok",
      status: "ACTIVE",
      type: "HEAD_OFFICE",
      revenueBranchNo: "00000",
      ssoEmployerAccount: "1234567890",
      address: "1 Main Road",
      province: "Bangkok",
      district: "Bang Rak",
      subDistrict: "Si Lom",
      postcode: "10500",
    });
    const departmentId = await db.insert("hrDepartments", {
      ...audit,
      name: "Operations",
      nameKey: "operations",
      status: "INACTIVE",
    });
    const positionId = await db.insert("hrPositions", {
      ...audit,
      name: "Operator",
      nameKey: "operator",
      status: "ACTIVE",
    });
    const levelIds = await Promise.all(
      ["Junior", "Senior"].map((name, sortOrder) =>
        db.insert("hrPositionLevels", {
          ...audit,
          name,
          nameKey: name.toLowerCase(),
          sortOrder,
          status: "ACTIVE",
        }),
      ),
    );
    const insertMember = async (
      name: string,
      status: "ACTIVE" | "REVOKED",
      memberOrg = orgId,
    ) => {
      const userId = await db.insert("users", {
        clerkUserId: `user_${name}`,
        displayName: name,
        status: "ACTIVE",
      });
      await db.insert("memberships", {
        orgId: memberOrg,
        userId,
        clerkMembershipId: `member_${name}`,
        status,
        scopeMode: "ORG_WIDE",
        effectiveFrom: 0,
      });
      return userId;
    };
    const former = await insertMember("Former supervisor", "REVOKED");
    const current = await insertMember("Current supervisor", "ACTIVE");
    const unrelated = await insertMember("Other tenant", "ACTIVE", world.orgB);
    const employees = [];
    for (let index = 0; index < 20; index += 1) {
      const code = `E${String(index).padStart(2, "0")}`;
      const userId = await insertMember(
        code,
        index === 0 ? "REVOKED" : "ACTIVE",
      );
      employees.push(
        await db.insert("hrEmployees", {
          ...audit,
          warehouseId,
          code,
          displayName: code,
          userId,
          supervisorUserId: index < 10 ? former : current,
          branchId,
          ...(index === 0 ? {} : { departmentId }),
          positionId,
          levelId: levelIds[index % 2]!,
          employmentStartDate: "2025-01-01",
          status: "ACTIVE",
        }),
      );
    }
    const employeeId = employees[0]!;
    for (let index = 0; index < 20; index += 1) {
      await db.insert("auditEvents", {
        orgId,
        actorKind: "USER",
        actorUserId: [former, current, unrelated][index % 3]!,
        action: "hr.employee.save",
        outcome: "ALLOWED",
        entityTable: "hrEmployees",
        entityId: employeeId,
        occurredAt: index + 1,
        requestId: `save-${index}`,
        changes: [{ field: "displayName", to: `Employee ${index}` }],
      });
    }
    return { employeeId, branchId, former };
  });

  type Registry = {
    page: {
      code: string;
      linkedName: string;
      linkedActive: boolean;
      branchName: string;
      departmentName?: string;
      supervisorName: string | null;
      levelName: string;
    }[];
  };
  type History = { items: { at: number; actorName: string | null }[] };
  const registryArgs = { warehouseId, pageSize: 20 };
  const page = await measured<Registry>(world, employeesPage, registryArgs);
  const history = await measured<History>(world, employeeHistory, {
    employeeId,
  });

  // Same fixture on ff24a1e67: registry point reads were 20 branches,
  // 19 departments, 20 positions, 20 levels and 44 users. Membership index
  // calls include authorization: registry 94, history 55. History read 14
  // user documents for 20 events, with six events from the other tenant.
  expect(page.stats.gets).toMatchObject({
    hrBranches: 1,
    hrDepartments: 1,
    hrPositions: 1,
    hrPositionLevels: 2,
    users: 22,
  });
  expect(page.stats.ranges.memberships).toBe(48);
  expect(history.stats.gets.users).toBe(2);
  expect(history.stats.ranges.memberships).toBe(10);
  expect(page.value.page.map((item) => item.code)).toEqual(
    Array.from(
      { length: 20 },
      (_, index) => `E${String(index).padStart(2, "0")}`,
    ),
  );
  expect(page.value.page[0]).toMatchObject({
    linkedName: "E00",
    linkedActive: false,
    supervisorName: "Former supervisor",
    levelName: "Junior",
  });
  expect(page.value.page[0]?.departmentName).toBeUndefined();
  expect(page.value.page[1]).toMatchObject({
    linkedActive: true,
    departmentName: "Operations",
    levelName: "Senior",
  });
  expect(page.value.page[10]?.supervisorName).toBe("Current supervisor");
  expect(history.value.items).toMatchObject(
    Array.from({ length: 20 }, (_, index) => ({
      at: 20 - index,
      actorName: ["Former supervisor", "Current supervisor", null][
        (19 - index) % 3
      ],
    })),
  );

  await world.t.run(async ({ db }) => {
    await db.patch("users", former, { displayName: "Renamed supervisor" });
    await db.patch("hrBranches", branchId, { name: "Bangkok East" });
  });
  const refreshed = await measured<Registry>(
    world,
    employeesPage,
    registryArgs,
  );
  expect(refreshed.value.page[0]).toMatchObject({
    branchName: "Bangkok East",
    supervisorName: "Renamed supervisor",
  });
  const refreshedHistory = await measured<History>(world, employeeHistory, {
    employeeId,
  });
  expect(refreshedHistory.value.items[1]?.actorName).toBe("Renamed supervisor");
});
