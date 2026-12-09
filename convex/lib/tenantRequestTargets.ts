import { usableInstallationId, type DeviceId } from "./authorization";
import type { createConvexAuthorizationLookups } from "./authorizationLookupsConvex";
import { PROJECTED_SOURCE_TABLES, type TenantTableName } from "./schemaPolicy";
import type { OrganizationId } from "./tenantContext";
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
