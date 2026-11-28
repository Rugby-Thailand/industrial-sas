import type {
  GenericDatabaseReader,
  GenericDatabaseWriter,
} from "convex/server";

import type { Doc, Id } from "../_generated/dataModel";
import { actorHoldsAll } from "../customerLine/policy";
import {
  createTenantDocumentAccess,
  type TenantDocumentAccess,
} from "../lib/tenantDb";
import {
  createMutationTenantStorage,
  createQueryTenantStorage,
} from "../lib/tenantStorage";
import type { DataModel } from "../schema";
import {
  employeeEligible,
  SELF_ACCESS,
  type Binding,
  type Connection,
} from "./policy";

/**
 * Tenant-scoped HR LINE reads/writes shared by the webhook, the worker and the
 * signed-in web functions. Every path builds on `TenantDocumentAccess`, so a
 * row of another organization can never be read or written here.
 */
export type Tdb = TenantDocumentAccess;

export const tenantWriter = (
  db: GenericDatabaseWriter<DataModel>,
  orgId: Id<"organizations">,
): Tdb => {
  const requestId = crypto.randomUUID();
  return createTenantDocumentAccess(
    { orgId, requestId },
    createMutationTenantStorage({ db }, requestId),
  );
};

export const tenantReader = (
  db: GenericDatabaseReader<DataModel>,
  orgId: Id<"organizations">,
): Tdb => {
  const requestId = crypto.randomUUID();
  return createTenantDocumentAccess(
    { orgId, requestId },
    createQueryTenantStorage({ db }, requestId),
  );
};

const eq = (fields: Record<string, string | number | boolean>) =>
  Object.entries(fields).map(([field, value]) => ({ field, value }));

export const connectionOf = (tdb: Tdb) =>
  tdb.byIndex<Connection>("hrLineConnections", "by_orgId").unique();

export const senderBinding = (
  tdb: Tdb,
  connectionId: Id<"hrLineConnections">,
  lineUserId: string,
) =>
  tdb
    .byIndex<Binding>(
      "hrLineBindings",
      "by_orgId_connectionId_lineUserId_state",
      eq({ connectionId, lineUserId, state: "active" }),
    )
    .first();

export const employeeBinding = (
  tdb: Tdb,
  connectionId: Id<"hrLineConnections">,
  employeeId: Id<"hrEmployees">,
) =>
  tdb
    .byIndex<Binding>(
      "hrLineBindings",
      "by_orgId_connectionId_employeeId_state",
      eq({ connectionId, employeeId, state: "active" }),
    )
    .first();

export const userBindings = (tdb: Tdb, userId: Id<"users">) =>
  tdb
    .byIndex<Binding>(
      "hrLineBindings",
      "by_orgId_userId_state",
      eq({ userId, state: "active" }),
    )
    .take(10);

export const linkedEmployeeOf = (tdb: Tdb, userId: Id<"users">) =>
  tdb
    .byIndex<Doc<"hrEmployees">>(
      "hrEmployees",
      "by_orgId_userId",
      eq({ userId }),
    )
    .unique();

const fenceRow = (tdb: Tdb, employeeId: Id<"hrEmployees">) =>
  tdb
    .byIndex<Doc<"hrLineFences">>(
      "hrLineFences",
      "by_orgId_employeeId",
      eq({ employeeId }),
    )
    .unique();

export async function fenceOf(
  tdb: Tdb,
  employeeId: Id<"hrEmployees">,
): Promise<number> {
  return (await fenceRow(tdb, employeeId))?.generation ?? 0;
}

async function bumpFence(tdb: Tdb, employeeId: Id<"hrEmployees">) {
  const row = await fenceRow(tdb, employeeId);
  if (row === null)
    await tdb.insert("hrLineFences", { employeeId, generation: 1 });
  else
    await tdb.patch("hrLineFences", row._id, {
      generation: row.generation + 1,
    });
}

export async function revokeBinding(
  tdb: Tdb,
  binding: Binding,
  reason: string,
  now = Date.now(),
): Promise<void> {
  if (binding.state !== "active") return;
  await tdb.patch("hrLineBindings", binding._id, {
    state: "revoked",
    revokedAt: now,
    revokedReason: reason,
  });
  await bumpFence(tdb, binding.employeeId);
}

/**
 * Revoke every active HR LINE binding of an employee and bump its fence in
 * the caller's transaction. Intended for HR offboarding, status changes,
 * account reassignment and membership removal.
 */
export async function revokeEmployeeLineAccess(
  tdb: Tdb,
  employeeId: Id<"hrEmployees">,
  reason: string,
): Promise<number> {
  const active = await tdb
    .byIndex<Binding>(
      "hrLineBindings",
      "by_orgId_employeeId_state",
      eq({ employeeId, state: "active" }),
    )
    .take(10);
  for (const binding of active) await revokeBinding(tdb, binding, reason);
  if (active.length === 0) await bumpFence(tdb, employeeId);
  return active.length;
}

export interface BindingExpectation {
  readonly connectionId: Id<"hrLineConnections">;
  readonly bindingId: Id<"hrLineBindings">;
  readonly generation: number;
}

/**
 * The binding still authorizes HR LINE work for its employee right now:
 * active, unchanged, fence not moved, and the employee eligible. With `db`
 * it also requires the account to still hold `hr.self.access`; signed-in
 * callers pass none because their wrapper already checked the session actor.
 */
export async function bindingLive(
  tdb: Tdb,
  organization: Doc<"organizations"> | null,
  expected: BindingExpectation,
  now: number,
  db?: GenericDatabaseReader<DataModel>,
): Promise<Binding | null> {
  if (organization === null) return null;
  const binding = await tdb.get<Binding>("hrLineBindings", expected.bindingId);
  if (
    binding === null ||
    binding.state !== "active" ||
    binding.connectionId !== expected.connectionId ||
    binding.generation !== expected.generation
  )
    return null;
  const [employee, generation] = await Promise.all([
    tdb.get<Doc<"hrEmployees">>("hrEmployees", binding.employeeId),
    fenceOf(tdb, binding.employeeId),
  ]);
  if (generation !== binding.generation) return null;
  if (!employeeEligible(employee, binding.userId, organization, now))
    return null;
  if (
    db !== undefined &&
    !(await actorHoldsAll(db, organization._id, binding.userId, [SELF_ACCESS]))
  )
    return null;
  return binding;
}
