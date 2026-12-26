import { makeFunctionReference } from "convex/server";
import type { RegisteredMutation, RegisteredQuery } from "convex/server";
import type { Id } from "../../convex/_generated/dataModel";
import { PAYROLL_PERMISSION_CODES } from "../../convex/lib/permissions";
import type { TenantFunctionOutcome } from "../../convex/lib/tenantFunctions";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "./convex-tenant-world";

type Module = Record<string, unknown>;
export type HrFunction<A extends Record<string, unknown>, R> =
  | RegisteredMutation<"public", A, TenantFunctionOutcome<R>>
  | RegisteredQuery<"public", A, TenantFunctionOutcome<R>>;

export const ORG_A = "org_fixture_a";
export const HR_USER = "user_fixture_a";

/** Narrow a command answer to its saved form, failing with the refusal. */
export function saved<T extends { written: boolean }>(
  result: T,
): Extract<T, { written: true }> {
  if (!result.written) throw new Error(`REFUSED:${JSON.stringify(result)}`);
  return result as Extract<T, { written: true }>;
}
/** Narrow a read answer to its ready form. */
export function ready<T extends { ok: boolean }>(
  result: T,
): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`NOT_READY:${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

/**
 * The claims of somebody who signed in a moment ago. Without them every
 * command that shows pay answers REVERIFICATION_REQUIRED.
 */
export const freshSignIn = (subject: string) => ({
  fva: [0, -1],
  iat: Math.floor(Date.now() / 1000),
  sid: `session_${subject}`,
});

let sequence = 0;
export const hrRequestId = () => `hr-backend-${++sequence}-request`;

/**
 * A tenant whose fixture user is an org-wide HR and payroll administrator, plus helpers
 * to add members with a role and an employee record. `modules` maps
 * `hr/<name>` to the imported module the test calls.
 */
export async function hrWorld(
  modules: Readonly<Record<string, Module>>,
  roleA = "ORG_ADMIN",
) {
  const world: ConvexTenantWorld = await createConvexTenantWorld(
    Object.fromEntries(
      Object.entries(modules).map(([name, module]) => [
        `../convex/${name}.ts`,
        async () => module,
      ]),
    ),
  );
  const authorization = await seedConvexAuthorization(world, {
    roleA,
    extraGrants: { [roleA]: PAYROLL_PERMISSION_CODES },
  });
  await world.t.run((ctx) =>
    ctx.db.patch("memberships", authorization.identities.membershipA, {
      scopeMode: "ORG_WIDE",
    }),
  );

  const callAs = async <A extends Record<string, unknown>, R>(
    identity: { readonly subject: string; readonly [claim: string]: unknown },
    fn: HrFunction<A, R>,
    args: A,
    orgId: string,
  ): Promise<R> => {
    let name: string | undefined;
    for (const [path, module] of Object.entries(modules))
      for (const [key, value] of Object.entries(module))
        if (value === fn) name = `${path}:${key}`;
    if (name === undefined) throw new Error("Function's module is not loaded");
    const client = world.t.withIdentity({ ...identity, org_id: orgId });
    const out = (await ("isMutation" in fn
      ? client.mutation(makeFunctionReference<"mutation">(name), args)
      : client.query(
          makeFunctionReference<"query">(name),
          args,
        ))) as TenantFunctionOutcome<R>;
    if (!out.ok) throw new Error(`DENIED:${out.denial.code}`);
    return out.value;
  };
  const call = <A extends Record<string, unknown>, R>(
    subject: string,
    fn: HrFunction<A, R>,
    args: A,
    orgId = ORG_A,
  ) => callAs({ subject }, fn, args, orgId);
  /** The same call from somebody who has just signed in again. */
  const freshCall = <A extends Record<string, unknown>, R>(
    subject: string,
    fn: HrFunction<A, R>,
    args: A,
    orgId = ORG_A,
  ) => callAs({ subject, ...freshSignIn(subject) }, fn, args, orgId);
  /** What a command that shows pay answers to a fresh sign-in. */
  const look = async <
    A extends { requestId: string },
    R extends { written: boolean },
  >(
    subject: string,
    fn: HrFunction<A, R>,
    args: Omit<A, "requestId">,
  ) =>
    saved(
      await freshCall(subject, fn, {
        requestId: hrRequestId(),
        ...args,
      } as unknown as A),
    );

  const member = async (
    name: string,
    role = "HR_EMPLOYEE",
  ): Promise<{ subject: string; userId: Id<"users"> }> => {
    const subject = `user_${name}`;
    const userId = await world.t.run(async (ctx) => {
      const id = await ctx.db.insert("users", {
        clerkUserId: subject,
        displayName: name,
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId: world.orgA,
        userId: id,
        clerkMembershipId: `orgmem_${name}`,
        status: "ACTIVE",
        scopeMode: "ORG_WIDE",
        effectiveFrom: 0,
      });
      await ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId,
        roleId: authorization.rolesA.get(role)!,
        grantedAt: 0,
      });
      return id;
    });
    return { subject, userId: userId as Id<"users"> };
  };

  const employee = async (
    code: string,
    fields: Record<string, unknown> = {},
  ): Promise<Id<"hrEmployees">> =>
    (await world.t.run((ctx) =>
      ctx.db.insert("hrEmployees", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        code,
        displayName: `Employee ${code}`,
        employmentStartDate: "2024-01-01",
        status: "ACTIVE",
        reviewExcludedUserIds: fields.userId ? [fields.userId] : [],
        schedule: {
          workDays: [1, 2, 3, 4, 5],
          startTime: "08:00",
          endTime: "17:00",
          endsNextDay: false,
          breakMinutes: 60,
        },
        version: 1,
        createdAt: 0,
        createdByUserId: world.userA,
        updatedAt: 0,
        updatedByUserId: world.userA,
        ...fields,
      } as never),
    )) as Id<"hrEmployees">;

  return { world, call, freshCall, look, member, employee };
}
