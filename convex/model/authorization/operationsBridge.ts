/**
 * Transitional bridge for the Finished Goods operations split (#353). Pure:
 * no Convex runtime.
 *
 * Daily Finished Goods work used to need `masterData.storageLayout.manage`.
 * It now has its own code. A role saved before the split has no
 * `operationsSplitAt`; such a role still does daily work through its old
 * Building layouts grant, so nobody loses access on deploy. A role gets
 * `operationsSplitAt` when it is created, when an Access page change saves
 * it, and when `authorization/operationsSplit:backfill` gives it the new
 * code. From then on the two codes are independent.
 *
 * Remove this module, its callers and the backfill once `verify` reports no
 * bridged role in production.
 */
import { CODE } from "./featureRegistry";

export const OPERATIONS_CODE = CODE.finishedGoodsOperations.update;
export const LAYOUT_EDIT_CODE = CODE.buildingLayouts.update;

/** The role field that ends the bridge for that role. */
export interface OperationsSplitMarker {
  readonly operationsSplitAt?: number;
}

/** Whether a role still gets Finished Goods operations from its layout grant. */
export function isBridgedRole(role: OperationsSplitMarker): boolean {
  return role.operationsSplitAt === undefined;
}

/** The stored grant that also grants `code` to a bridged role, if any. */
export function bridgedSourceOf(code: string): string | undefined {
  return code === OPERATIONS_CODE ? LAYOUT_EDIT_CODE : undefined;
}

/**
 * A role's effective codes: its stored codes, plus Finished Goods operations
 * when a bridged role still holds Building layouts editing.
 */
export function withBridgedOperations<Code extends string>(
  storedCodes: readonly Code[],
  role: OperationsSplitMarker,
): (Code | typeof OPERATIONS_CODE)[] {
  if (
    !isBridgedRole(role) ||
    !storedCodes.includes(LAYOUT_EDIT_CODE as Code) ||
    storedCodes.includes(OPERATIONS_CODE as Code)
  )
    return [...storedCodes];
  return [...storedCodes, OPERATIONS_CODE];
}
