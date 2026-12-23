import {
  MAX_CLERK_ID_LENGTH,
  isReadRetryAttempt,
  type PreconditionFailureCode,
  type QuickMenuClerkScope,
} from "../model/home/quickMenu";

import { usableInstallationId, type DeviceId } from "./authorization";
import type { createConvexAuthorizationLookups } from "./authorizationLookupsConvex";
import { PROJECTED_SOURCE_TABLES, type TenantTableName } from "./schemaPolicy";
import type { ActiveTenantContext, OrganizationId } from "./tenantContext";
import type { TenantDocumentAccess } from "./tenantDb";

/*
 * Request plumbing for `tenantFunctions`: the device and target an audit row
 * names, and the guard that keeps projected source tables with their writer.
 */

export async function resolveDeviceCorrelation(input: {
  readonly lookups: ReturnType<typeof createConvexAuthorizationLookups>;
  readonly orgId: OrganizationId;
  readonly installationId: string | undefined;
}): Promise<DeviceId | undefined> {
  const installationId = usableInstallationId(input.installationId);
  if (installationId === null) return undefined;
  const device = await input.lookups.findDeviceByInstallationId({
    orgId: input.orgId,
    installationId,
  });
  return device === null ? undefined : device._id;
}

export async function verifiedTargetId(input: {
  readonly tenantDb: TenantDocumentAccess;
  readonly table: TenantTableName;
  readonly id: string | undefined;
}): Promise<string | undefined> {
  const { tenantDb, table, id } = input;
  if (id === undefined || id.length === 0) return undefined;
  const document = await tenantDb.get(table, id);
  return document === null ? undefined : id;
}

/** The stored status of the row an action is aimed at; null without one. */
export async function storedTargetStatus(
  tenantDb: TenantDocumentAccess,
  table: string,
  id: string | undefined,
): Promise<string | null> {
  if (id === undefined || id.length === 0) return null;
  const row = await tenantDb.get(table as TenantTableName, id);
  const status = (row as { readonly status?: unknown } | null)?.status;
  return typeof status === "string" ? status : null;
}

export function refuseProjectedSourceWrites(
  db: TenantDocumentAccess,
): TenantDocumentAccess {
  const check = (table: TenantTableName) => {
    if (PROJECTED_SOURCE_TABLES.has(table))
      throw new Error(
        `Writing ${table} requires the mutation to declare its writer.`,
      );
  };
  return {
    ...db,
    insert: async (table, payload) => {
      check(table);
      return db.insert(table, payload);
    },
    patch: async (table, id, fields) => {
      check(table);
      return db.patch(table, id, fields);
    },
    replace: async (table, id, fields) => {
      check(table);
      return db.replace(table, id, fields);
    },
    delete: async (table, id) => {
      check(table);
      return db.delete(table, id);
    },
  };
}

/**
 * Checked after the session resolves and before authorization, so a
 * mismatch writes no audit row and touches no document. A selector that
 * returns undefined skips its check.
 */
export interface TenantPreconditions<Args> {
  /** The Clerk organization and user the caller believes is active. */
  readonly expectedClerkScope?: (args: Args) => QuickMenuClerkScope | undefined;
  /** The Convex user ID the caller believes is acting. */
  readonly expectedActorUserId?: (args: Args) => string | undefined;
  /** An optional bounded integer used only to restart a live read. */
  readonly readRetryAttempt?: (args: Args) => number | undefined;
}

const isBoundedClerkId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_CLERK_ID_LENGTH;

/** The first failed precondition, or null; reads nothing from the database. */
export function preconditionFailure<Args>(
  preconditions: TenantPreconditions<Args> | undefined,
  args: Args,
  tenant: ActiveTenantContext,
): { readonly code: PreconditionFailureCode; readonly field?: string } | null {
  if (preconditions === undefined) return null;
  const attempt = preconditions.readRetryAttempt?.(args);
  if (attempt !== undefined && !isReadRetryAttempt(attempt))
    return { code: "INVALID_INPUT", field: "readRetryAttempt" };
  const scope = preconditions.expectedClerkScope?.(args);
  if (scope !== undefined) {
    if (
      !isBoundedClerkId(scope.clerkOrgId) ||
      !isBoundedClerkId(scope.clerkUserId)
    )
      return { code: "INVALID_INPUT", field: "expectedClerkScope" };
    if (
      scope.clerkOrgId !== tenant.organization.clerkOrganizationId ||
      scope.clerkUserId !== tenant.actor.clerkUserId
    )
      return { code: "TENANT_SCOPE_MISMATCH" };
  }
  const actorUserId = preconditions.expectedActorUserId?.(args);
  if (actorUserId !== undefined && actorUserId !== tenant.actor._id)
    return { code: "ACTOR_SCOPE_MISMATCH" };
  return null;
}
