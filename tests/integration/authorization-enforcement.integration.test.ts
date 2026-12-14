import "../fixtures/policy-fixture-permissions";

import { describe, expect, it } from "vitest";

import {
  AUTHORIZATION_DENIAL_CODE,
  MEMBERSHIP_ROLE_LIMIT,
  STEP_UP_EVENT_LIMIT,
  STEP_UP_MAX_AGE_MS,
  appendAuthorizationAudit,
  assertAuthorizationDeclaration,
  authorizationAuditRow,
  decideAuthorization,
  resolveAuthorizationFacts,
  sanitizeAuthorizationPolicyFacts,
  toPublicAuthorizationDenial,
  usableInstallationId,
  type AuthorizationFactLookups,
  type AuthorizationFacts,
  type DeviceDocument,
  type EntitlementDocument,
  type MembershipRoleDocument,
  type RoleDocument,
  type RoleId,
  type RolePermissionDocument,
  type SessionsAuditDocument,
} from "../../convex/lib/authorization";
import { PERMISSIONS_BY_CODE } from "../../convex/lib/permissions";
import { createTenantDocumentAccess } from "../../convex/lib/tenantDb";
import type {
  MembershipDocument,
  MembershipId,
  MembershipWarehouseDocument,
  OrganizationId,
  UserId,
  WarehouseId,
} from "../../convex/lib/tenantContext";
import { createTenantStoragePortFixture } from "../fixtures/tenant-storage-port";

const ORG_A = "orgA" as OrganizationId;
const ORG_B = "orgB" as OrganizationId;
const USER = "userA" as UserId;
const MEMBERSHIP = "membershipA" as MembershipId;
const ROLE = "roleA" as RoleId;
const WAREHOUSE = "warehouseA" as WarehouseId;
const REQUEST_ID = "req_01JBZ0000000000000000000";
const NOW = 1_800_000_000_000;

const permission = (code: string) => {
  const definition = PERMISSIONS_BY_CODE.get(code);
  if (definition === undefined) throw new Error(`unknown fixture code ${code}`);
  return definition;
};

const AUDIT_READ = permission("fixture.audit.read");
const RECEIPT_POST = permission("fixture.receipt.post");
const WAREHOUSE_MANAGE = permission("fixture.warehouse.manage");
const STATUS_APPROVE = permission("fixture.statusChange.approve");
const TASK_OVERRIDE = permission("fixture.task.override");

interface FakeWorld {
  membership: MembershipDocument | null;
  roleGrants: readonly MembershipRoleDocument[];
  roles: readonly RoleDocument[];
  rolePermissions: readonly RolePermissionDocument[];
  scope: MembershipWarehouseDocument | null;
  entitlement: EntitlementDocument | null;
  sessionEvents: readonly SessionsAuditDocument[];
  device: DeviceDocument | null;
}

function stored<Document>(id: string, fields: object): Document {
  return { _id: id, _creationTime: 1, ...fields } as Document;
}

function membershipDocument(
  overrides: Partial<MembershipDocument> = {},
): MembershipDocument {
  return stored<MembershipDocument>(MEMBERSHIP, {
    orgId: ORG_A,
    userId: USER,
    clerkMembershipId: "orgmem_fixture",
    status: "ACTIVE",
    scopeMode: "WAREHOUSE_SCOPED",
    effectiveFrom: 0,
    ...overrides,
  });
}

function emptyWorld(): FakeWorld {
  return {
    membership: membershipDocument(),
    roleGrants: [],
    roles: [],
    rolePermissions: [],
    scope: null,
    entitlement: null,
    sessionEvents: [],
    device: null,
  };
}

function fakeLookups(world: FakeWorld) {
  const calls: { readonly method: string; readonly input: unknown }[] = [];
  const log = <Result>(method: string, input: unknown, result: Result) => {
    calls.push({ method, input });
    return Promise.resolve(result);
  };

  const lookups: AuthorizationFactLookups = {
    findMembership: (input) => log("findMembership", input, world.membership),
    listMembershipRoles: (input) =>
      log("listMembershipRoles", input, world.roleGrants),
    findRole: (input) =>
      log(
        "findRole",
        input,
        world.roles.find((role) => role._id === input.roleId) ?? null,
      ),
    findRolePermission: (input) =>
      log(
        "findRolePermission",
        input,
        world.rolePermissions.find(
          (row) =>
            row.roleId === input.roleId &&
            row.permissionCode === input.permissionCode,
        ) ?? null,
      ),
    listRolePermissions: (input) =>
      log(
        "listRolePermissions",
        input,
        world.rolePermissions.filter((row) => row.roleId === input.roleId),
      ),
    findMembershipWarehouse: (input) =>
      log("findMembershipWarehouse", input, world.scope),
    findEntitlement: (input) =>
      log("findEntitlement", input, world.entitlement),
    listRecentSessionEvents: (input) =>
      log(
        "listRecentSessionEvents",
        input,
        [...world.sessionEvents].sort((a, b) => b.occurredAt - a.occurredAt),
      ),
    findDeviceByInstallationId: (input) =>
      log("findDeviceByInstallationId", input, world.device),
  };
  return { lookups, calls };
}

async function facts(
  world: FakeWorld,
  overrides: {
    readonly permission?: typeof AUDIT_READ;
    readonly targetWarehouseId?: WarehouseId;
    readonly entitlementKey?: string;
    readonly membershipId?: MembershipId;
  } = {},
) {
  const { lookups, calls } = fakeLookups(world);
  const result = await resolveAuthorizationFacts({
    permission: overrides.permission ?? RECEIPT_POST,
    orgId: ORG_A,
    actorUserId: USER,
    membershipId: overrides.membershipId ?? MEMBERSHIP,
    ...(overrides.targetWarehouseId === undefined
      ? {}
      : { targetWarehouseId: overrides.targetWarehouseId }),
    ...(overrides.entitlementKey === undefined
      ? {}
      : { entitlementKey: overrides.entitlementKey }),
    now: NOW,
    lookups,
  });
  return { result, calls };
}

function grantingWorld(code: string): FakeWorld {
  return {
    ...emptyWorld(),
    roleGrants: [
      stored<MembershipRoleDocument>("grantA", {
        orgId: ORG_A,
        membershipId: MEMBERSHIP,
        roleId: ROLE,
        grantedAt: 0,
      }),
    ],
    roles: [
      stored<RoleDocument>(ROLE, {
        orgId: ORG_A,
        key: "SUPERVISOR",
        name: "Supervisor",
        status: "ACTIVE",
        seeded: true,
      }),
    ],
    rolePermissions: [
      stored<RolePermissionDocument>("rp", {
        orgId: ORG_A,
        roleId: ROLE,
        permissionCode: code,
      }),
    ],
  };
}

describe("authorization declarations", () => {
  it("accepts the declarations every enforceable shape needs", () => {
    expect(
      assertAuthorizationDeclaration("query", {
        permissionCode: "fixture.audit.read",
        targetTable: "auditEvents",
        hasWarehouseSelector: false,
        hasPolicy: false,
      }).code,
    ).toBe("fixture.audit.read");
    expect(
      assertAuthorizationDeclaration("mutation", {
        permissionCode: "fixture.receipt.post",
        targetTable: "warehouses",
        hasWarehouseSelector: true,
        hasPolicy: false,
        entitlementKey: "INBOUND_RECEIVING",
      }).scope,
    ).toBe("WAREHOUSE");
    expect(
      assertAuthorizationDeclaration("mutation", {
        permissionCode: "fixture.task.override",
        targetTable: "warehouses",
        hasWarehouseSelector: true,
        hasPolicy: true,
      }).requiresThreshold,
    ).toBe(true);
    expect(
      assertAuthorizationDeclaration("action", {
        permissionCode: "fixture.label.print",
        targetTable: "warehouses",
        hasWarehouseSelector: true,
        hasPolicy: false,
      }).code,
    ).toBe("fixture.label.print");
  });

  it.each([
    [
      "an unknown code",
      { permissionCode: "invented.permission.use" },
      /does not define it/,
    ],
    [
      "a platform code",
      { permissionCode: "platform.tenant.write" },
      /PLATFORM/,
    ],
    [
      "a warehouse permission with no selector",
      { permissionCode: "fixture.receipt.post", hasWarehouseSelector: false },
      /warehouseId selector/,
    ],
    [
      "a threshold permission with no policy",
      {
        permissionCode: "fixture.task.override",
        hasWarehouseSelector: true,
        hasPolicy: false,
      },
      /policy callback/,
    ],
    [
      "a maker-checker permission with no policy",
      {
        permissionCode: "fixture.statusChange.approve",
        hasWarehouseSelector: true,
        hasPolicy: false,
      },
      /policy callback/,
    ],
    [
      "a policy nothing would read",
      { permissionCode: "fixture.audit.read", hasPolicy: true },
      /would never be read/,
    ],
    [
      "a target table that is not tenant-scoped",
      { permissionCode: "fixture.audit.read", targetTable: "permissions" },
      /not a tenant table/,
    ],
    [
      "a padded entitlement key",
      { permissionCode: "fixture.audit.read", entitlementKey: " KEY" },
      /entitlement key/,
    ],
    [
      "a blank entitlement key",
      { permissionCode: "fixture.audit.read", entitlementKey: "" },
      /entitlement key/,
    ],
  ])("refuses %s", (_name, overrides, message) => {
    const base = {
      permissionCode: "fixture.audit.read",
      targetTable: "auditEvents",
      hasWarehouseSelector: true,
      hasPolicy: false,
    };
    expect(() =>
      assertAuthorizationDeclaration("mutation", { ...base, ...overrides }),
    ).toThrow(message);
  });

  it("refuses a contextual policy on an action, whatever it declares", () => {
    for (const code of [
      "fixture.task.override",
      "fixture.statusChange.approve",
    ]) {
      expect(() =>
        assertAuthorizationDeclaration("action", {
          permissionCode: code,
          targetTable: "warehouses",
          hasWarehouseSelector: true,
          hasPolicy: true,
        }),
      ).toThrow(/register this operation as a mutation/);
    }
  });

  it("bounds the installation ID it will look a device up by", () => {
    expect(usableInstallationId("install-1")).toBe("install-1");
    expect(usableInstallationId(" install-1")).toBeNull();
    expect(usableInstallationId("")).toBeNull();
    expect(usableInstallationId("x".repeat(129))).toBeNull();
    expect(usableInstallationId(42)).toBeNull();
  });
});

describe("authorization fact resolution", () => {
  it("fails closed when the membership is absent, foreign, or not the one resolved", async () => {
    for (const world of [
      { ...emptyWorld(), membership: null },
      { ...emptyWorld(), membership: membershipDocument({ orgId: ORG_B }) },
      {
        ...emptyWorld(),
        membership: membershipDocument({ userId: "userB" as UserId }),
      },
    ]) {
      const { result } = await facts(world);
      expect(result).toEqual({ ok: false, reason: "INACTIVE_MEMBERSHIP" });
    }

    const { result } = await facts(emptyWorld(), {
      membershipId: "membershipB" as MembershipId,
    });
    expect(result).toEqual({ ok: false, reason: "INACTIVE_MEMBERSHIP" });
  });

  it("grants only through an active role of this tenant, read exactly", async () => {
    const world = grantingWorld("fixture.receipt.post");
    const { result, calls } = await facts(world, {
      targetWarehouseId: WAREHOUSE,
    });
    expect(result.ok && result.facts.granted).toBe(true);

    expect(
      calls.filter(({ method }) => method === "findRolePermission"),
    ).toEqual([
      {
        method: "findRolePermission",
        input: {
          orgId: ORG_A,
          roleId: ROLE,
          permissionCode: "fixture.receipt.post",
        },
      },
    ]);

    const other = await facts(grantingWorld("fixture.audit.read"), {
      targetWarehouseId: WAREHOUSE,
    });
    expect(other.result.ok && other.result.facts.granted).toBe(false);
  });

  it("ignores an archived role and a role that is not this tenant's", async () => {
    const archived = grantingWorld("fixture.receipt.post");
    const [role] = archived.roles;
    archived.roles = [{ ...role!, status: "ARCHIVED" }];
    expect((await facts(archived)).result).toMatchObject({
      ok: true,
      facts: { granted: false },
    });

    // The Convex adapter answers `null` for another tenant's role, because its
    // read is followed by an `orgId` equality check.
    const foreign = grantingWorld("fixture.receipt.post");
    foreign.roles = [];
    expect((await facts(foreign)).result).toMatchObject({
      ok: true,
      facts: { granted: false },
    });
  });

  it("denies the whole decision when a returned row belongs elsewhere", async () => {
    const foreignGrant = grantingWorld("fixture.receipt.post");
    const [grant] = foreignGrant.roleGrants;
    foreignGrant.roleGrants = [{ ...grant!, orgId: ORG_B }];
    expect((await facts(foreignGrant)).result).toEqual({
      ok: false,
      reason: "NO_PERMISSION",
    });

    const foreignMembership = grantingWorld("fixture.receipt.post");
    const [grantB] = foreignMembership.roleGrants;
    foreignMembership.roleGrants = [
      { ...grantB!, membershipId: "membershipB" as MembershipId },
    ];
    expect((await facts(foreignMembership)).result).toEqual({
      ok: false,
      reason: "NO_PERMISSION",
    });

    const foreignRole = grantingWorld("fixture.receipt.post");
    const [roleRow] = foreignRole.roles;
    foreignRole.roles = [{ ...roleRow!, orgId: ORG_B }];
    expect((await facts(foreignRole)).result).toEqual({
      ok: false,
      reason: "NO_PERMISSION",
    });

    const foreignPermission = grantingWorld("fixture.receipt.post");
    const [rp] = foreignPermission.rolePermissions;
    foreignPermission.rolePermissions = [{ ...rp!, orgId: ORG_B }];
    expect((await facts(foreignPermission)).result).toEqual({
      ok: false,
      reason: "NO_PERMISSION",
    });
  });

  it("starts role reads together but answers and fails in grant order", async () => {
    const world = grantingWorld("fixture.receipt.post");
    world.roleGrants = [
      ...world.roleGrants,
      stored<MembershipRoleDocument>("grantB", {
        orgId: ORG_A,
        membershipId: MEMBERSHIP,
        roleId: "roleB" as RoleId,
        grantedAt: 0,
      }),
    ];
    const { lookups, calls } = fakeLookups(world);
    const failing: AuthorizationFactLookups = {
      ...lookups,
      findRole: (input) =>
        input.roleId === ROLE
          ? lookups.findRole(input)
          : Promise.reject(new Error("later role unreadable")),
    };
    const input = {
      permission: RECEIPT_POST,
      orgId: ORG_A,
      actorUserId: USER,
      membershipId: MEMBERSHIP,
      now: NOW,
      lookups: failing,
    };

    // The first role grants, so the later failed read is never awaited.
    expect(await resolveAuthorizationFacts(input)).toMatchObject({
      ok: true,
      facts: { granted: true },
    });
    expect(
      calls.filter(({ method }) => method === "findRolePermission"),
    ).toHaveLength(2);

    // Once the first role stops granting, the order reaches the failure.
    world.roles = [{ ...world.roles[0]!, status: "ARCHIVED" }];
    await expect(resolveAuthorizationFacts(input)).rejects.toThrow(
      "later role unreadable",
    );
  });

  it("refuses a role list longer than the bound rather than reading it", async () => {
    const world = grantingWorld("fixture.receipt.post");
    const [grant] = world.roleGrants;
    world.roleGrants = Array.from(
      { length: MEMBERSHIP_ROLE_LIMIT + 1 },
      (_unused, index) =>
        ({
          ...grant!,
          _id: `grant-${String(index)}`,
        }) as MembershipRoleDocument,
    );
    expect((await facts(world)).result).toEqual({
      ok: false,
      reason: "NO_PERMISSION",
    });
  });

  it("asks for warehouse scope only for a scoped membership, as an exact row", async () => {
    const scoped = grantingWorld("fixture.receipt.post");
    scoped.scope = stored<MembershipWarehouseDocument>("scopeA", {
      orgId: ORG_A,
      membershipId: MEMBERSHIP,
      warehouseId: WAREHOUSE,
    });
    const inScope = await facts(scoped, { targetWarehouseId: WAREHOUSE });
    expect(inScope.result.ok && [...inScope.result.facts.warehouseIds]).toEqual(
      [WAREHOUSE],
    );

    const foreign = grantingWorld("fixture.receipt.post");
    foreign.scope = stored<MembershipWarehouseDocument>("scopeB", {
      orgId: ORG_B,
      membershipId: MEMBERSHIP,
      warehouseId: WAREHOUSE,
    });
    const denied = await facts(foreign, { targetWarehouseId: WAREHOUSE });
    expect(denied.result.ok && [...denied.result.facts.warehouseIds]).toEqual(
      [],
    );

    const orgWide = grantingWorld("fixture.receipt.post");
    orgWide.membership = membershipDocument({ scopeMode: "ORG_WIDE" });
    const wide = await facts(orgWide, { targetWarehouseId: WAREHOUSE });
    expect(
      wide.calls.some(({ method }) => method === "findMembershipWarehouse"),
    ).toBe(false);
  });

  it("treats an absent, disabled, or foreign entitlement row as disabled", async () => {
    const key = "SERIAL_TRACKING";
    const absent = await facts(grantingWorld("fixture.receipt.post"), {
      entitlementKey: key,
      targetWarehouseId: WAREHOUSE,
    });
    expect(absent.result).toMatchObject({
      ok: true,
      facts: { entitlementRequired: true, entitlementEnabled: false },
    });

    for (const overrides of [
      { enabled: false },
      { enabled: true, orgId: ORG_B },
      { enabled: true, key: "OTHER" },
    ]) {
      const world = grantingWorld("fixture.receipt.post");
      world.entitlement = stored<EntitlementDocument>("ent", {
        orgId: ORG_A,
        key,
        ...overrides,
      });
      const result = await facts(world, {
        entitlementKey: key,
        targetWarehouseId: WAREHOUSE,
      });
      expect(result.result).toMatchObject({
        ok: true,
        facts: { entitlementEnabled: false },
      });
    }

    const world = grantingWorld("fixture.receipt.post");
    world.entitlement = stored<EntitlementDocument>("ent", {
      orgId: ORG_A,
      key,
      enabled: true,
    });
    expect((await facts(world, { entitlementKey: key })).result).toMatchObject({
      ok: true,
      facts: { entitlementEnabled: true },
    });
  });

  it("reads step-up evidence only when the permission needs it", async () => {
    const world = grantingWorld("fixture.receipt.post");
    const { calls } = await facts(world, { targetWarehouseId: WAREHOUSE });
    expect(
      calls.some(({ method }) => method === "listRecentSessionEvents"),
    ).toBe(false);

    const stepUp = grantingWorld("fixture.warehouse.manage");
    const asked = await facts(stepUp, { permission: WAREHOUSE_MANAGE });
    expect(
      asked.calls.find(({ method }) => method === "listRecentSessionEvents")
        ?.input,
    ).toEqual({
      orgId: ORG_A,
      userId: USER,
      notBefore: NOW - STEP_UP_MAX_AGE_MS,
      limit: STEP_UP_EVENT_LIMIT,
    });
  });

  it("takes the freshest usable reverification and ignores the rest", async () => {
    const sessionEvent = (
      overrides: Partial<SessionsAuditDocument>,
    ): SessionsAuditDocument =>
      stored<SessionsAuditDocument>(`session-${String(Math.random())}`, {
        orgId: ORG_A,
        userId: USER,
        eventType: "STEP_UP_VERIFIED",
        occurredAt: NOW - 1_000,
        reverifiedAt: NOW - 1_000,
        outcome: "ALLOWED",
        ...overrides,
      });

    const world = grantingWorld("fixture.warehouse.manage");
    world.sessionEvents = [
      sessionEvent({ occurredAt: NOW - 5_000, reverifiedAt: NOW - 5_000 }),
      sessionEvent({ occurredAt: NOW - 2_000, reverifiedAt: NOW - 2_000 }),

      sessionEvent({ occurredAt: NOW, reverifiedAt: NOW + 60_000 }),
      sessionEvent({ eventType: "STEP_UP_DENIED", reverifiedAt: NOW }),
      sessionEvent({ outcome: "DENIED", reverifiedAt: NOW }),
      sessionEvent({ userId: "userB" as UserId, reverifiedAt: NOW }),
      sessionEvent({ orgId: ORG_B, reverifiedAt: NOW }),
      sessionEvent({ eventType: "SIGN_IN", reverifiedAt: NOW }),
      sessionEvent({
        occurredAt: NOW - STEP_UP_MAX_AGE_MS - 1,
        reverifiedAt: NOW - STEP_UP_MAX_AGE_MS - 1,
      }),
    ];

    const { result } = await facts(world, { permission: WAREHOUSE_MANAGE });
    expect(result.ok && result.facts.reverifiedAt).toBe(NOW - 2_000);

    const none = grantingWorld("fixture.warehouse.manage");
    none.sessionEvents = [sessionEvent({ reverifiedAt: NOW + 1 })];
    const empty = await facts(none, { permission: WAREHOUSE_MANAGE });
    expect(empty.result.ok && empty.result.facts.reverifiedAt).toBeUndefined();
  });
});

describe("context policy facts", () => {
  it("keeps the four booleans and the maker, and drops everything else", () => {
    expect(
      sanitizeAuthorizationPolicyFacts({
        thresholdExceeded: true,
        thresholdApproved: false,
        approvalSatisfied: true,
        makerUserId: "userB",
        permissionCode: "fixture.organization.update",
        extra: "ignored",
      }),
    ).toEqual({
      thresholdExceeded: true,
      thresholdApproved: false,
      approvalSatisfied: true,
      makerUserId: "userB",
    });
  });

  it("refuses truthy values, padded IDs, and anything that is not an object", () => {
    expect(
      sanitizeAuthorizationPolicyFacts({
        thresholdExceeded: "yes",
        approvalSatisfied: 1,
        makerUserId: " userB",
      }),
    ).toEqual({});
    for (const value of [null, undefined, 7, "facts", [], () => ({})]) {
      expect(sanitizeAuthorizationPolicyFacts(value)).toEqual({});
    }
  });
});

describe("the decision", () => {
  const baseFacts = (
    overrides: Partial<AuthorizationFacts> = {},
  ): AuthorizationFacts => ({
    membership: membershipDocument(),
    granted: true,
    warehouseIds: new Set([WAREHOUSE]),
    entitlementRequired: false,
    entitlementEnabled: false,
    ...overrides,
  });

  it("does not let a warehouse steer an organization-wide decision", () => {
    expect(
      decideAuthorization({
        permission: AUDIT_READ,
        actorUserId: USER,
        facts: baseFacts({ warehouseIds: new Set() }),
        policy: {},
        targetWarehouseId: WAREHOUSE,
        now: NOW,
      }),
    ).toMatchObject({ allowed: true });
  });

  it("denies a warehouse permission with no server-revalidated warehouse", () => {
    expect(
      decideAuthorization({
        permission: RECEIPT_POST,
        actorUserId: USER,
        facts: baseFacts(),
        policy: {},
        now: NOW,
      }),
    ).toMatchObject({ allowed: false, reason: "OUT_OF_WAREHOUSE_SCOPE" });
  });

  it("passes threshold, maker-checker, and step-up facts to the evaluator", () => {
    const decide = (
      permissionDefinition: typeof TASK_OVERRIDE,
      policy: Parameters<typeof decideAuthorization>[0]["policy"],
      factOverrides: Partial<AuthorizationFacts> = {},
    ) =>
      decideAuthorization({
        permission: permissionDefinition,
        actorUserId: USER,
        facts: baseFacts(factOverrides),
        policy,
        targetWarehouseId: WAREHOUSE,
        now: NOW,
      });

    expect(decide(TASK_OVERRIDE, {})).toMatchObject({
      allowed: false,
      reason: "THRESHOLD_EXCEEDED",
    });
    expect(decide(TASK_OVERRIDE, { thresholdExceeded: false })).toMatchObject({
      allowed: true,
    });
    expect(
      decide(TASK_OVERRIDE, {
        thresholdExceeded: true,
        thresholdApproved: true,
      }),
    ).toMatchObject({ allowed: true });

    expect(
      decide(STATUS_APPROVE, {
        thresholdExceeded: false,
        approvalSatisfied: true,
        makerUserId: USER,
      }),
    ).toMatchObject({ allowed: false, reason: "APPROVAL_REQUIRED" });
    expect(
      decide(STATUS_APPROVE, { approvalSatisfied: true, makerUserId: "userB" }),
    ).toMatchObject({ allowed: true });

    expect(
      decideAuthorization({
        permission: WAREHOUSE_MANAGE,
        actorUserId: USER,
        facts: baseFacts({ reverifiedAt: NOW - STEP_UP_MAX_AGE_MS - 1 }),
        policy: {},
        now: NOW,
      }),
    ).toMatchObject({ allowed: false, reason: "REVERIFICATION_REQUIRED" });
    expect(
      decideAuthorization({
        permission: WAREHOUSE_MANAGE,
        actorUserId: USER,
        facts: baseFacts({ reverifiedAt: NOW - 1 }),
        policy: {},
        now: NOW,
      }),
    ).toMatchObject({ allowed: true });
  });

  it("denies outside the membership's effective period", () => {
    for (const membership of [
      membershipDocument({ effectiveFrom: NOW + 1 }),
      membershipDocument({ effectiveFrom: 0, effectiveTo: NOW }),
      membershipDocument({ status: "SUSPENDED" }),
    ]) {
      expect(
        decideAuthorization({
          permission: AUDIT_READ,
          actorUserId: USER,
          facts: baseFacts({ membership }),
          policy: {},
          now: NOW,
        }),
      ).toMatchObject({ allowed: false, reason: "INACTIVE_MEMBERSHIP" });
    }
  });

  it("denies a disabled entitlement even for a granted permission", () => {
    expect(
      decideAuthorization({
        permission: AUDIT_READ,
        actorUserId: USER,
        facts: baseFacts({
          entitlementRequired: true,
          entitlementEnabled: false,
        }),
        policy: {},
        now: NOW,
      }),
    ).toMatchObject({ allowed: false, reason: "ENTITLEMENT_DISABLED" });
  });
});

describe("authorization audit and denial payloads", () => {
  it("tells a caller nothing but the request to quote", () => {
    const denial = toPublicAuthorizationDenial(REQUEST_ID);
    expect(denial).toEqual({
      kind: "AUTHORIZATION_DENIED",
      code: AUTHORIZATION_DENIAL_CODE,
      requestId: REQUEST_ID,
      message: expect.stringContaining("request ID"),
    });

    const serialized = JSON.stringify(denial);
    for (const leak of [
      "NO_PERMISSION",
      "OUT_OF_WAREHOUSE_SCOPE",
      "fixture.receipt.post",
      WAREHOUSE,
      USER,
      ORG_A,
    ]) {
      expect(serialized).not.toContain(leak);
    }
    expect(Object.isFrozen(denial)).toBe(true);
  });

  it("adds the evaluator's reason code and nothing else about the decision (E3.4)", () => {
    const denial = toPublicAuthorizationDenial(
      REQUEST_ID,
      "OUT_OF_WAREHOUSE_SCOPE",
    );
    expect(denial).toEqual({
      kind: "AUTHORIZATION_DENIED",
      code: AUTHORIZATION_DENIAL_CODE,
      requestId: REQUEST_ID,
      message: expect.stringContaining("request ID"),
      reason: "OUT_OF_WAREHOUSE_SCOPE",
    });

    const serialized = JSON.stringify(denial);
    for (const leak of ["fixture.receipt.post", WAREHOUSE, USER, ORG_A]) {
      expect(serialized).not.toContain(leak);
    }
  });

  it("records the attempt, its reason, and no payload", () => {
    const row = authorizationAuditRow({
      requestId: REQUEST_ID,
      occurredAt: NOW,
      actorUserId: USER,
      permissionCode: "fixture.receipt.post",
      entityTable: "warehouses",
      entityId: WAREHOUSE,
      warehouseId: WAREHOUSE,
      outcome: "DENIED",
      denialReason: "OUT_OF_WAREHOUSE_SCOPE",
    });

    expect(row).toEqual({
      occurredAt: NOW,
      actorKind: "USER",
      actorUserId: USER,
      action: "fixture.receipt.post",
      permissionCode: "fixture.receipt.post",
      entityTable: "warehouses",
      entityId: WAREHOUSE,
      warehouseId: WAREHOUSE,
      outcome: "DENIED",
      denialReason: "OUT_OF_WAREHOUSE_SCOPE",
      requestId: REQUEST_ID,
    });
    expect(row).not.toHaveProperty("changes");
    expect(row).not.toHaveProperty("orgId");
    expect(
      authorizationAuditRow({
        requestId: REQUEST_ID,
        occurredAt: NOW,
        actorUserId: USER,
        permissionCode: "fixture.audit.read",
        entityTable: "auditEvents",
        outcome: "ALLOWED",
      }),
    ).not.toHaveProperty("denialReason");
  });

  it("appends through the tenant accessor, and only appends", async () => {
    const fixture = createTenantStoragePortFixture();
    const tenantDb = createTenantDocumentAccess(
      { orgId: ORG_A, requestId: REQUEST_ID },
      fixture.port,
    );

    await appendAuthorizationAudit(tenantDb, {
      requestId: REQUEST_ID,
      occurredAt: NOW,
      actorUserId: USER,
      permissionCode: "fixture.audit.read",
      entityTable: "auditEvents",
      outcome: "ALLOWED",
    });

    expect(fixture.mutationCalls().map(({ method }) => method)).toEqual([
      "insert",
    ]);
    expect(fixture.callsTo("insert")[0]).toMatchObject({
      table: "auditEvents",

      payload: { orgId: ORG_A, outcome: "ALLOWED" },
    });
  });
});
