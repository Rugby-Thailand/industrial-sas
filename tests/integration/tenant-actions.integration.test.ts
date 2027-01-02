import { seedFixtureAuthorization } from "../fixtures/policy-fixture-permissions";

import { internalQueryGeneric, makeFunctionReference } from "convex/server";
import { ConvexError, v, type GenericId, type Value } from "convex/values";
import { describe, expect, it } from "vitest";

import type { Doc } from "../../convex/_generated/dataModel";
import { AuthorizationDeclarationError } from "../../convex/lib/authorization";
import {
  actionWithOrg,
  queryWithOrg,
  type TenantFunctionOutcome,
} from "../../convex/lib/tenantFunctions";
import { tenantHandler } from "../../convex/lib/tenantRegistry";
import {
  createConvexTenantWorld,
  storedAuditEvents,
  type ConvexTestModuleMap,
} from "../fixtures/convex-tenant-world";

const inspectAction = actionWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    orgId: v.string(),
    requestId: v.string(),
  },
  returns: v.object({
    orgId: v.id("organizations"),
    requestId: v.string(),
    capabilities: v.array(v.string()),
  }),
  permissionCode: "fixture.label.print",
  target: { table: "warehouses", id: ({ warehouseId }) => warehouseId },
  warehouseId: ({ warehouseId }) => warehouseId,
  handler: (ctx) => ({
    orgId: ctx.tenant.organization._id,
    requestId: ctx.requestId,
    capabilities: Object.keys(ctx).sort(),
  }),
});

const throwingAction = actionWithOrg({
  args: { warehouseId: v.id("warehouses") },
  returns: v.null(),
  permissionCode: "fixture.label.print",
  target: { table: "warehouses" },
  warehouseId: ({ warehouseId }) => warehouseId,
  handler: () => {
    throw new ConvexError("action-handler-secret");
  },
});

/** What happens between the action's own check and its read. */
let meanwhile: () => Promise<unknown> = async () => {};
/** Declares the one query it may run. */
const readingAction = actionWithOrg({
  args: { warehouseId: v.id("warehouses"), asked: v.id("warehouses") },
  returns: v.object({ capabilities: v.array(v.string()), read: v.any() }),
  permissionCode: "fixture.label.print",
  target: { table: "warehouses" },
  warehouseId: ({ warehouseId }) => warehouseId,
  reads: makeFunctionReference<"query">("testing/actionFixture:own"),
  handler: async (ctx, { asked }) => {
    await meanwhile();
    return {
      capabilities: Object.keys(ctx).sort(),
      read: await ctx.read?.({ asked }),
    };
  },
});
const warehouseCode = queryWithOrg({
  args: { asked: v.id("warehouses") },
  returns: v.union(v.string(), v.null()),
  permissionCode: "fixture.audit.read",
  target: { table: "warehouses" },
  handler: async (ctx, { asked }) =>
    (await ctx.tenantDb.get<Doc<"warehouses">>("warehouses", asked))?.code ??
    null,
});
/** As an action declares it: internal, and with the caller's own rights. */
const own = internalQueryGeneric({
  args: { asked: v.id("warehouses") },
  handler: (ctx, args) =>
    tenantHandler(warehouseCode)(ctx as never, { auth: ctx.auth }, args),
});

/** An OR gate: the seeded SUPERVISOR holds only the second code. */
const anyGateAction = actionWithOrg({
  args: { codes: v.array(v.string()) },
  returns: v.object({ permission: v.string() }),
  anyPermissionCodes: ["fixture.device.manage", "fixture.audit.read"],
  target: { table: "warehouses" },
  handler: (ctx) => ({ permission: ctx.permission.code }),
});

/** An OR gate the seeded SUPERVISOR holds no code of. */
const deniedAnyGateAction = actionWithOrg({
  args: {},
  returns: v.null(),
  anyPermissionCodes: ["fixture.device.manage", "aiUsage.read"],
  target: { table: "warehouses" },
  handler: () => {
    throw new Error("the handler must not run");
  },
});

const ACTION_MODULES: ConvexTestModuleMap = {
  "../convex/lib/tenantFunctions.ts": () =>
    import("../../convex/lib/tenantFunctions"),
  "../convex/testing/actionFixture.ts": () =>
    Promise.resolve({
      inspectAction,
      readingAction,
      own,
      throwingAction,
      anyGateAction,
      deniedAnyGateAction,
    }),
};

type InspectionResult = {
  readonly orgId: GenericId<"organizations">;
  readonly requestId: string;
  readonly capabilities: readonly string[];
};

const inspectReference = makeFunctionReference<
  "action",
  {
    warehouseId: GenericId<"warehouses">;
    orgId: string;
    requestId: string;
  },
  TenantFunctionOutcome<InspectionResult>
>("testing/actionFixture:inspectAction");

const readingReference = makeFunctionReference<
  "action",
  { warehouseId: GenericId<"warehouses">; asked: GenericId<"warehouses"> },
  TenantFunctionOutcome<{
    readonly capabilities: readonly string[];
    readonly read: TenantFunctionOutcome<string | null>;
  }>
>("testing/actionFixture:readingAction");

const throwingReference = makeFunctionReference<
  "action",
  { warehouseId: GenericId<"warehouses"> },
  TenantFunctionOutcome<null>
>("testing/actionFixture:throwingAction");

const anyGateReference = makeFunctionReference<
  "action",
  { codes: string[] },
  TenantFunctionOutcome<{ permission: string }>
>("testing/actionFixture:anyGateAction");

const deniedAnyGateReference = makeFunctionReference<
  "action",
  Record<string, never>,
  TenantFunctionOutcome<null>
>("testing/actionFixture:deniedAnyGateAction");

function identity(org: "a" | "b") {
  return { subject: "user_fixture_a", org_id: `org_fixture_${org}` };
}

async function failureData(operation: Promise<unknown>): Promise<Value> {
  try {
    await operation;
    throw new Error("Expected tenant action failure.");
  } catch (error) {
    expect(error).toBeInstanceOf(ConvexError);
    return (error as ConvexError<Value>).data;
  }
}

async function actionWorld() {
  const world = await createConvexTenantWorld(ACTION_MODULES);
  await seedFixtureAuthorization(world);
  return world;
}

describe("tenant-bound Convex actions", () => {
  it("runs a registered action after an audited warehouse preflight", async () => {
    const world = await actionWorld();

    const outcome = await world.t
      .withIdentity(identity("a"))
      .action(inspectReference, {
        warehouseId: world.warehouses.alphaA,
        orgId: world.orgB,
        requestId: "client-controlled",
      });

    if (!outcome.ok) throw new Error("expected an allowed action outcome");
    expect(outcome.value.orgId).toBe(world.orgA);
    expect(outcome.value.requestId).not.toBe("client-controlled");
    expect(outcome.value.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(outcome.value.capabilities).toEqual([
      "aiUsage",
      "identity",
      "permission",
      "requestId",
      "targetStatus",
      "tenant",
    ]);

    const audit = await storedAuditEvents(world, world.orgA);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      orgId: world.orgA,
      outcome: "ALLOWED",
      permissionCode: "fixture.label.print",
      action: "fixture.label.print",
      entityTable: "warehouses",
      entityId: world.warehouses.alphaA,
      warehouseId: world.warehouses.alphaA,
      requestId: outcome.requestId,
    });
    expect(audit[0]).not.toHaveProperty("denialReason");
  });

  it("runs the one query it declares with the caller's rights, and holds no other way to read", async () => {
    const world = await actionWorld();
    const { alphaA: warehouseId, alphaB } = world.warehouses;
    const ask = async (asked = warehouseId) => {
      const outcome = await world.t
        .withIdentity(identity("a"))
        .action(readingReference, { warehouseId, asked });
      if (!outcome.ok) throw new Error("expected an allowed action outcome");
      return outcome.value;
    };
    expect(await ask()).toEqual({
      capabilities: [
        "aiUsage",
        "identity",
        "permission",
        "read",
        "requestId",
        "targetStatus",
        "tenant",
      ],
      read: { ok: true, value: "ALPHA", requestId: expect.any(String) },
    });
    // Of the other organization.
    expect((await ask(alphaB)).read).toMatchObject({ ok: true, value: null });

    // The right is asked for again, as it may be gone by then.
    meanwhile = () =>
      world.t.run(async (ctx) => {
        for await (const held of ctx.db.query("membershipRoles"))
          await ctx.db.delete(held._id);
      });
    try {
      expect((await ask()).read).toMatchObject({
        ok: false,
        denial: { kind: "AUTHORIZATION_DENIED" },
      });
    } finally {
      meanwhile = async () => {};
    }
  });

  it("returns the resolver's safe anonymous denial", async () => {
    const world = await actionWorld();

    const data = await failureData(
      world.t.action(inspectReference, {
        warehouseId: world.warehouses.alphaA,
        orgId: world.orgA,
        requestId: "spoof",
      }),
    );

    expect(data).toMatchObject({
      kind: "TENANT_CONTEXT_DENIED",
      code: "ANONYMOUS",
    });
    expect(JSON.stringify(data)).not.toContain("user_fixture");
  });

  it.each([
    ["foreign", "WAREHOUSE_UNKNOWN"],
    ["out-of-scope", "WAREHOUSE_OUT_OF_SCOPE"],
  ] as const)("denies a %s warehouse", async (kind, code) => {
    const world = await actionWorld();
    const warehouseId =
      kind === "foreign" ? world.warehouses.alphaB : world.warehouses.bravoA;

    const data = await failureData(
      world.t.withIdentity(identity("a")).action(inspectReference, {
        warehouseId,
        orgId: world.orgA,
        requestId: "spoof",
      }),
    );

    expect(data).toMatchObject({ kind: "TENANT_CONTEXT_DENIED", code });
    expect(JSON.stringify(data)).not.toContain(String(warehouseId));

    expect(await storedAuditEvents(world, world.orgA)).toHaveLength(0);
  });

  it("redacts a handler-thrown Convex error", async () => {
    const world = await actionWorld();

    const data = await failureData(
      world.t
        .withIdentity(identity("a"))
        .action(throwingReference, { warehouseId: world.warehouses.alphaA }),
    );

    expect(data).toMatchObject({ code: "INTERNAL_ERROR" });
    expect(JSON.stringify(data)).not.toContain("action-handler-secret");

    const audit = await storedAuditEvents(world, world.orgA);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ outcome: "ALLOWED" });
  });

  it("declares the outcome envelope on the registered action", () => {
    const runtime = inspectAction as unknown as {
      readonly exportArgs: () => string;
      readonly exportReturns: () => string;
    };
    const returns = JSON.parse(runtime.exportReturns()) as {
      readonly type: string;
    };

    expect(JSON.parse(runtime.exportArgs())).toMatchObject({ type: "object" });
    expect(returns.type).toBe("union");
    expect(JSON.stringify(returns)).toContain("AUTHORIZATION_DENIED");
  });

  it("admits an OR gate on its first granted code and audits that code", async () => {
    const world = await actionWorld();

    // A client cannot name the code it wants checked.
    const outcome = await world.t
      .withIdentity(identity("a"))
      .action(anyGateReference, { codes: ["fixture.device.manage"] });

    if (!outcome.ok) throw new Error("expected an allowed action outcome");
    expect(outcome.value.permission).toBe("fixture.audit.read");
    const audit = await storedAuditEvents(world, world.orgA);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      outcome: "ALLOWED",
      permissionCode: "fixture.audit.read",
      entityTable: "warehouses",
      requestId: outcome.requestId,
    });
  });

  it("denies an OR gate none of whose codes is held, auditing its first code", async () => {
    const world = await actionWorld();

    const outcome = await world.t
      .withIdentity(identity("a"))
      .action(deniedAnyGateReference, {});

    expect(outcome).toMatchObject({
      ok: false,
      denial: { kind: "AUTHORIZATION_DENIED" },
    });
    const audit = await storedAuditEvents(world, world.orgA);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      outcome: "DENIED",
      permissionCode: "fixture.device.manage",
      requestId: outcome.requestId,
    });
  });

  it("refuses an OR gate with a warehouse selector or an entitlement at registration", () => {
    const handler = () => null;
    expect(() =>
      actionWithOrg({
        args: { warehouseId: v.id("warehouses") },
        anyPermissionCodes: ["fixture.audit.read", "aiUsage.read"],
        target: { table: "warehouses" },
        warehouseId: ({ warehouseId }) => warehouseId,
        handler,
      }),
    ).toThrow(AuthorizationDeclarationError);
    expect(() =>
      actionWithOrg({
        anyPermissionCodes: ["fixture.audit.read", "aiUsage.read"],
        entitlementKey: "fixture",
        target: { table: "warehouses" },
        handler,
      }),
    ).toThrow(AuthorizationDeclarationError);
    expect(() =>
      actionWithOrg({
        permissionCode: "fixture.audit.read",
        anyPermissionCodes: ["aiUsage.read"],
        target: { table: "warehouses" },
        handler,
      } as never),
    ).toThrow(AuthorizationDeclarationError);
  });
});
