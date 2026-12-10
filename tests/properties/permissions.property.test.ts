import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  MEMBERSHIP_ROLE_LIMIT,
  decideAuthorization,
  resolveAuthorizationFacts,
  type AuthorizationFactLookups,
  type EntitlementDocument,
  type FeatureSwitchDocument,
  type MembershipRoleDocument,
  type RoleDocument,
  type RolePermissionDocument,
} from "../../convex/lib/authorization";
import { createPermissionGrants } from "../../convex/lib/navigationGrants";
import {
  DEFAULT_ROLES,
  PERMISSIONS_BY_CODE,
  PERMISSION_CATALOGUE,
  evaluateAuthorization,
  type AuthorizationInput,
} from "../../convex/lib/permissions";
import type {
  ActiveTenantContext,
  MembershipDocument,
} from "../../convex/lib/tenantContext";

const warehouseId = fc.stringMatching(/^wh_[a-z]{1,8}$/);

const scoped = (
  warehouses: readonly string[],
  target: string,
): AuthorizationInput => ({
  permissionCode: "masterData.storageLayout.manage",
  actorUserId: "user_actor",
  membershipStatus: "ACTIVE",
  membershipEffectiveFrom: 0,
  scopeMode: "WAREHOUSE_SCOPED",
  warehouseIds: new Set(warehouses),
  targetWarehouseId: target,
  grantedPermissionCodes: new Set(["masterData.storageLayout.manage"]),
  now: 1,
  maxStepUpAgeMs: 0,
});

describe("warehouse scope resolution", () => {
  it("is monotone: adding a warehouse never removes access, and adding the target grants it", () => {
    const outcomes = new Set<boolean>();

    fc.assert(
      fc.property(
        fc.uniqueArray(warehouseId, { minLength: 1, maxLength: 20 }),
        fc.nat(),
        fc.boolean(),
        warehouseId,
        (warehouses, index, targetIsHeld, added) => {
          const target = targetIsHeld
            ? warehouses[index % warehouses.length]!
            : "wh_outside";
          const held = warehouses.filter(
            (candidate) => candidate !== "wh_outside",
          );

          const before = evaluateAuthorization(scoped(held, target));
          outcomes.add(before.allowed);

          if (before.allowed) {
            expect(
              evaluateAuthorization(scoped([...held, added], target)),
            ).toMatchObject({ allowed: true });
          }

          expect(
            evaluateAuthorization(scoped([...held, target], target)),
          ).toMatchObject({ allowed: true });
          return true;
        },
      ),
      { seed: 20260803, numRuns: 300 },
    );

    expect([...outcomes].sort()).toEqual([false, true]);
  });
});

describe("role composition over the code-owned catalogue", () => {
  const tenantCodes = PERMISSION_CATALOGUE.filter(
    ({ scope }) => scope !== "PLATFORM",
  ).map(({ code }) => code);

  it("never grants a code absent from the catalogue and never a platform code", () => {
    for (const role of DEFAULT_ROLES) {
      for (const code of role.permissionCodes) {
        expect(tenantCodes).toContain(code);
        expect(PERMISSIONS_BY_CODE.get(code)?.scope).not.toBe("PLATFORM");
      }
    }
  });

  it("denies every code a composition does not hold, catalogued or invented", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constantFrom(...PERMISSION_CATALOGUE.map(({ code }) => code)),
          fc.stringMatching(/^invented\.[a-z]{1,8}\.[a-z]{1,8}$/),
        ),
        (permissionCode) => {
          expect(
            evaluateAuthorization({
              ...scoped(["wh_a"], "wh_a"),
              permissionCode,
              grantedPermissionCodes: new Set(),
            }),
          ).toMatchObject({ allowed: false });
          return true;
        },
      ),
      { seed: 20260803, numRuns: 300 },
    );
  });
});

const ORG = "org_a" as RoleDocument["orgId"];
const USER = "user_actor" as MembershipDocument["userId"];
const MEMBERSHIP = "membership_a" as MembershipDocument["_id"];
const tenantCodes = PERMISSION_CATALOGUE.filter(
  ({ scope }) => scope !== "PLATFORM",
).map(({ code }) => code);

/** In-memory lookups for one member holding `roles` (each a code list). */
function memberLookups(
  roles: readonly (readonly string[])[],
  featureSwitch: AuthorizationFactLookups["findFeatureSwitch"] = async () =>
    null,
): AuthorizationFactLookups {
  const roleId = (index: number) => `role_${index}` as RoleDocument["_id"];
  const indexOf = (id: RoleDocument["_id"]) =>
    Number(String(id).slice("role_".length));
  const rows = (id: RoleDocument["_id"]) =>
    (roles[indexOf(id)] ?? []).map(
      (permissionCode) =>
        ({ orgId: ORG, roleId: id, permissionCode }) as RolePermissionDocument,
    );
  return {
    findMembership: async () =>
      ({
        _id: MEMBERSHIP,
        orgId: ORG,
        userId: USER,
        status: "ACTIVE",
        effectiveFrom: 0,
        scopeMode: "ORG_WIDE",
      }) as MembershipDocument,
    listMembershipRoles: async () =>
      roles.map(
        (_, index) =>
          ({
            orgId: ORG,
            membershipId: MEMBERSHIP,
            roleId: roleId(index),
          }) as MembershipRoleDocument,
      ),
    findRole: async ({ roleId: id }) =>
      ({ _id: id, orgId: ORG, status: "ACTIVE" }) as RoleDocument,
    findRolePermission: async ({ roleId: id, permissionCode }) =>
      rows(id).find((row) => row.permissionCode === permissionCode) ?? null,
    listRolePermissions: async ({ roleId: id }) => rows(id),
    findFeatureSwitch: featureSwitch,
    findMembershipWarehouse: async () => null,
    findEntitlement: async () => null,
    listRecentSessionEvents: async () => [],
    findDeviceByInstallationId: async () => null,
  };
}

const tenant = {
  organization: { _id: ORG },
  membership: { _id: MEMBERSHIP },
} as unknown as ActiveTenantContext;

describe("roles add up (E2.4)", () => {
  it("grants exactly the union of every held role, with no deny rules", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.subarray(tenantCodes), {
          minLength: 1,
          maxLength: MEMBERSHIP_ROLE_LIMIT,
        }),
        async (roles) => {
          const union = new Set(roles.flat());
          const grants = await createPermissionGrants(
            tenant,
            memberLookups(roles),
          )(tenantCodes);
          expect(grants).toEqual(tenantCodes.filter((code) => union.has(code)));

          for (const code of tenantCodes) {
            const definition = PERMISSIONS_BY_CODE.get(code)!;
            const facts = await resolveAuthorizationFacts({
              permission: definition,
              orgId: ORG,
              actorUserId: USER,
              membershipId: MEMBERSHIP,
              now: 1,
              lookups: memberLookups(roles),
            });
            expect(facts.ok && facts.facts.granted).toBe(union.has(code));
          }
          return true;
        },
      ),
      { seed: 20261205, numRuns: 60 },
    );
  });
});

describe("an unreadable switch counts as off (E5.3)", () => {
  const ORG_CODE = "masterData.customer.archive";
  const base: AuthorizationInput = {
    permissionCode: ORG_CODE,
    actorUserId: USER,
    membershipStatus: "ACTIVE",
    membershipEffectiveFrom: 0,
    scopeMode: "ORG_WIDE",
    warehouseIds: new Set(),
    grantedPermissionCodes: new Set([ORG_CODE]),
    now: 1,
    maxStepUpAgeMs: 0,
    featureSwitchRequired: true,
  };

  it("denies a missing, null or malformed switch value and allows only true", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant(undefined),
          fc.constant(null),
          fc.constant(false),
          fc.constantFrom("true", 1, 0, "on", [], {}, { enabled: true }),
          fc.anything().filter((value) => value !== true),
        ),
        (value) => {
          expect(
            evaluateAuthorization({ ...base, featureSwitchEnabled: value }),
          ).toMatchObject({ allowed: false, reason: "FEATURE_SWITCH_OFF" });
          return true;
        },
      ),
      { seed: 20261205, numRuns: 200 },
    );
    expect(
      evaluateAuthorization({ ...base, featureSwitchEnabled: true }),
    ).toMatchObject({ allowed: true });
    expect(
      evaluateAuthorization({ ...base, featureSwitchRequired: false }),
    ).toMatchObject({ allowed: true });
  });

  it("allows a missing switch row and denies a malformed or throwing switch lookup", async () => {
    const row = (overrides: Partial<FeatureSwitchDocument>) =>
      ({
        orgId: ORG,
        switchKey: "customers.archive",
        enabled: true,
        ...overrides,
      }) as FeatureSwitchDocument;
    const cases: Record<string, AuthorizationFactLookups["findFeatureSwitch"]> =
      {
        undefined: async () => undefined as unknown as null,
        off: async () => row({ enabled: false }),
        "string enabled": async () =>
          row({ enabled: "true" as unknown as boolean }),
        "numeric enabled": async () =>
          row({ enabled: 1 as unknown as boolean }),
        "no enabled field": async () =>
          ({
            orgId: ORG,
            switchKey: "customers.archive",
          }) as FeatureSwitchDocument,
        "another tenant": async () =>
          row({ orgId: "org_b" as RoleDocument["orgId"] }),
        "another key": async () => row({ switchKey: "customers.other" }),
        "not an object": async () => "on" as unknown as null,
        throws: () => {
          throw new Error("lookup failed");
        },
        rejects: async () => {
          throw new Error("lookup failed");
        },
      };

    const decide = async (
      featureSwitch: AuthorizationFactLookups["findFeatureSwitch"],
    ) => {
      const permission = PERMISSIONS_BY_CODE.get(ORG_CODE)!;
      const facts = await resolveAuthorizationFacts({
        permission,
        orgId: ORG,
        actorUserId: USER,
        membershipId: MEMBERSHIP,
        featureSwitchKey: "customers.archive",
        now: 1,
        lookups: memberLookups([[ORG_CODE]], featureSwitch),
      });
      if (!facts.ok) throw new Error(facts.reason);
      return decideAuthorization({
        permission,
        actorUserId: USER,
        facts: facts.facts,
        policy: {},
        now: 1,
      });
    };

    const allowed: string[] = [];
    for (const [label, lookup] of Object.entries(cases)) {
      const decision = await decide(lookup);
      if (decision.allowed) allowed.push(label);
      else
        expect([label, decision.reason]).toEqual([label, "FEATURE_SWITCH_OFF"]);
    }
    expect(allowed).toEqual([]);
    expect(await decide(async () => row({}))).toMatchObject({ allowed: true });
    // No row means nobody turned the rollout off: it defaults on.
    expect(await decide(async () => null)).toMatchObject({ allowed: true });
  });

  it("denies a missing, null, malformed or throwing module record", async () => {
    const CODE = "procurement.request.create";
    const row = (overrides: Partial<EntitlementDocument>) =>
      ({
        orgId: ORG,
        key: "procurement",
        enabled: true,
        ...overrides,
      }) as EntitlementDocument;
    const cases: Record<string, AuthorizationFactLookups["findEntitlement"]> = {
      missing: async () => null,
      undefined: async () => undefined as unknown as null,
      off: async () => row({ enabled: false }),
      "string enabled": async () =>
        row({ enabled: "true" as unknown as boolean }),
      "numeric enabled": async () => row({ enabled: 1 as unknown as boolean }),
      "another tenant": async () =>
        row({ orgId: "org_b" as RoleDocument["orgId"] }),
      "another key": async () => row({ key: "customerLine" }),
      "not an object": async () => "on" as unknown as null,
      throws: () => {
        throw new Error("lookup failed");
      },
      rejects: async () => {
        throw new Error("lookup failed");
      },
    };
    const decide = async (
      findEntitlement: AuthorizationFactLookups["findEntitlement"],
    ) => {
      const permission = PERMISSIONS_BY_CODE.get(CODE)!;
      const facts = await resolveAuthorizationFacts({
        permission,
        orgId: ORG,
        actorUserId: USER,
        membershipId: MEMBERSHIP,
        entitlementKey: "procurement",
        now: 1,
        lookups: { ...memberLookups([[CODE]]), findEntitlement },
      });
      if (!facts.ok) throw new Error(facts.reason);
      return decideAuthorization({
        permission,
        actorUserId: USER,
        facts: facts.facts,
        policy: {},
        now: 1,
      });
    };

    const allowed: string[] = [];
    for (const [label, lookup] of Object.entries(cases)) {
      const decision = await decide(lookup);
      if (decision.allowed) allowed.push(label);
      else
        expect([label, decision.reason]).toEqual([
          label,
          "ENTITLEMENT_DISABLED",
        ]);
    }
    expect(allowed).toEqual([]);
    expect(await decide(async () => row({}))).toMatchObject({ allowed: true });
    for (const malformed of ["true", 1, {}, null, undefined])
      expect(
        evaluateAuthorization({
          permissionCode: CODE,
          actorUserId: USER,
          membershipStatus: "ACTIVE",
          membershipEffectiveFrom: 0,
          scopeMode: "ORG_WIDE",
          warehouseIds: new Set(),
          grantedPermissionCodes: new Set([CODE]),
          now: 1,
          maxStepUpAgeMs: 0,
          entitlementRequired: true,
          entitlementEnabled: malformed as unknown as boolean,
        }),
      ).toMatchObject({ allowed: false, reason: "ENTITLEMENT_DISABLED" });
  });
});

describe("the server decides in a fixed order (E4.1)", () => {
  /** The checks in the order every tenant function runs them. */
  const ORDER = [
    "INACTIVE_MEMBERSHIP",
    "NO_PERMISSION",
    "OUT_OF_WAREHOUSE_SCOPE",
    "ENTITLEMENT_DISABLED",
    "FEATURE_SWITCH_OFF",
  ] as const;
  const CODE = "finishedGoods.scanRecords.delete";

  it("reports the first check that fails, whatever else also fails", () => {
    expect(PERMISSIONS_BY_CODE.get(CODE)?.scope).toBe("WAREHOUSE");
    const seen = new Set<string>();
    fc.assert(
      fc.property(fc.subarray([...ORDER]), (failing) => {
        const fails = (reason: (typeof ORDER)[number]) =>
          failing.includes(reason);
        const decision = evaluateAuthorization({
          permissionCode: CODE,
          actorUserId: USER,
          membershipStatus: fails("INACTIVE_MEMBERSHIP")
            ? "SUSPENDED"
            : "ACTIVE",
          membershipEffectiveFrom: 0,
          scopeMode: "WAREHOUSE_SCOPED",
          warehouseIds: new Set(["wh_bangna"]),
          targetWarehouseId: fails("OUT_OF_WAREHOUSE_SCOPE")
            ? "wh_rayong"
            : "wh_bangna",
          grantedPermissionCodes: new Set(fails("NO_PERMISSION") ? [] : [CODE]),
          now: 1,
          maxStepUpAgeMs: 0,
          entitlementRequired: true,
          entitlementEnabled: !fails("ENTITLEMENT_DISABLED"),
          featureSwitchRequired: true,
          featureSwitchEnabled: !fails("FEATURE_SWITCH_OFF"),
        });
        const first = ORDER.find(fails);
        if (first === undefined)
          expect(decision).toMatchObject({ allowed: true });
        else expect(decision).toMatchObject({ allowed: false, reason: first });
        seen.add(first ?? "ALLOWED");
        return true;
      }),
      { seed: 20261210, numRuns: 200 },
    );
    expect(seen.size).toBe(ORDER.length + 1);
  });
});
