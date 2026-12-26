/**
 * Looking at something private leaves a record: who looked, at what, and
 * whose it was, never the value. A mutation, because a query cannot write.
 */
import type { TenantTableName } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { hrCommand, isRefusal, type Employee, type Refusal } from "./shared";

export interface PrivateRead<Extra> {
  readonly documentId: string;
  readonly employee: Pick<Employee, "_id" | "warehouseId">;
  /** Which part of the record, when it is one field of many. */
  readonly field?: string;
  readonly extra: Extra;
}

/**
 * `read` checks access and answers with the value; it runs again when a
 * request ID is repeated. `hrCommand` records the first run only, so a repeat
 * is recorded here: asking twice is never a way to look without a record.
 */
export async function recordedRead<Extra extends Record<string, unknown>>(
  ctx: TenantFunctionContext,
  input: {
    readonly operation: string;
    readonly requestId: string;
    readonly payload: Record<string, unknown>;
    readonly table: TenantTableName;
    readonly read: () => Promise<Refusal | PrivateRead<Extra>>;
  },
) {
  const changesOf = ({ employee, field }: PrivateRead<Extra>) => [
    ...(field === undefined ? [] : [{ field }]),
    { field: "employeeId", to: employee._id as string },
  ];
  return await hrCommand<Extra>(ctx, {
    operation: input.operation,
    requestId: input.requestId,
    payload: input.payload,
    table: input.table,
    run: async () => {
      const found = await input.read();
      return isRefusal(found)
        ? found
        : {
            documentId: found.documentId,
            warehouseId: found.employee.warehouseId,
            changes: changesOf(found),
            extra: found.extra,
          };
    },
    replay: async () => {
      const found = await input.read();
      if (isRefusal(found)) return found;
      await ctx.tenantDb.insert("auditEvents", {
        occurredAt: Date.now(),
        actorKind: "USER",
        actorUserId: ctx.tenant.actor._id,
        action: input.operation,
        permissionCode: ctx.permission.code,
        entityTable: input.table,
        entityId: found.documentId,
        warehouseId: found.employee.warehouseId,
        outcome: "ALLOWED",
        requestId: input.requestId,
        changes: changesOf(found),
      });
      return found.extra;
    },
  });
}
