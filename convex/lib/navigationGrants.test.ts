import { describe, expect, it } from "vitest";

import type {
  AuthorizationFactLookups,
  MembershipRoleDocument,
  RoleDocument,
  RolePermissionDocument,
} from "./authorization";
import { createPermissionGrants } from "./navigationGrants";
import { PERMISSION_CATALOGUE } from "./permissions";
import type { ActiveTenantContext } from "./tenantContext";

const ORG = "org_a" as RoleDocument["orgId"];
const MEMBERSHIP = "membership_a" as MembershipRoleDocument["membershipId"];

/** `count` codes: the catalogue first, then invented ones beyond it. */
function codeList(count: number): string[] {
  const catalogue = PERMISSION_CATALOGUE.map(({ code }) => code);
  return Array.from(
    { length: count },
    (_, index) => catalogue[index] ?? `invented.feature${index}.use`,
  );
}

/** Lookups that count every read and serve `roleCount` roles. */
function countingLookups(
  roleCount: number,
  grantsOf: (role: number) => string[],
) {
  const calls: string[] = [];
  const roleId = (index: number) => `role_${index}` as RoleDocument["_id"];
  const lookups = {
    listMembershipRoles: async () => {
      calls.push("listMembershipRoles");
      return Array.from(
        { length: roleCount },
        (_, index) =>
          ({
            orgId: ORG,
            membershipId: MEMBERSHIP,
            roleId: roleId(index),
          }) as MembershipRoleDocument,
      );
    },
    findRole: async ({ roleId: id }: { roleId: RoleDocument["_id"] }) => {
      calls.push("findRole");
      return { _id: id, orgId: ORG, status: "ACTIVE" } as RoleDocument;
    },
    listRolePermissions: async ({
      roleId: id,
    }: {
      roleId: RoleDocument["_id"];
    }) => {
      calls.push("listRolePermissions");
      const index = Number(String(id).slice("role_".length));
      return grantsOf(index).map(
        (permissionCode) =>
          ({
            orgId: ORG,
            roleId: id,
            permissionCode,
          }) as RolePermissionDocument,
      );
    },
    findRolePermission: async () => {
      calls.push("findRolePermission");
      return null;
    },
  } as unknown as AuthorizationFactLookups;
  return { lookups, calls };
}

const tenant = {
  organization: { _id: ORG },
  membership: { _id: MEMBERSHIP },
} as unknown as ActiveTenantContext;

describe("grant loading does not slow down as codes grow (E4.5)", () => {
  it.each([1, 32])(
    "reads the same documents at 25 and 45 codes for %i role(s)",
    async (roleCount) => {
      const readsAt = async (codeCount: number) => {
        const codes = codeList(codeCount);
        const { lookups, calls } = countingLookups(roleCount, (role) =>
          codes.filter((_, index) => index % roleCount === role),
        );
        const granted = await createPermissionGrants(tenant, lookups)(codes);
        expect(granted).toEqual(codes);
        expect(calls).not.toContain("findRolePermission");
        return calls.length;
      };

      const at25 = await readsAt(25);
      const at45 = await readsAt(45);
      expect(at45).toBe(at25);
      expect(at25).toBeLessThanOrEqual(2 * roleCount + 1);
    },
  );

  it("grants the exact union of the active roles' codes", async () => {
    const codes = codeList(45);
    const { lookups } = countingLookups(3, (role) =>
      role === 2 ? [] : codes.slice(role * 5, role * 5 + 5),
    );
    expect(await createPermissionGrants(tenant, lookups)(codes)).toEqual(
      codes.slice(0, 10),
    );
  });

  it("reads nothing per role when no code is asked about", async () => {
    const { lookups, calls } = countingLookups(32, () => codeList(45));
    expect(await createPermissionGrants(tenant, lookups)([])).toEqual([]);
    expect(calls.filter((call) => call === "listRolePermissions")).toEqual([]);
  });
});
