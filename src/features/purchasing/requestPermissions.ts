"use client";

import { useActionChecker } from "@/components/providers/EffectiveGrantsContext";

export interface PurchaseRequestPermissions {
  readonly canRead: boolean;
  readonly canCreate: boolean;
  readonly canUpdate: boolean;
}

/**
 * Granular display affordances for Purchase requests (own) (E3.2, Q5).
 * In legacy mode, `procurement.request.own` unlocks read, create/submit and
 * edit draft; in granular mode, create (`procurement.request.create`) and
 * update (`procurement.request.update`) are checked independently.
 * Delete is never offered on Purchase requests (own).
 */
export function usePurchaseRequestPermissions(
  fallbackPermissions: readonly string[],
): PurchaseRequestPermissions {
  const can = useActionChecker({
    permissionMode: "legacy",
    grantedCodes: fallbackPermissions,
  });
  return {
    canRead: can("purchaseRequestsOwn", "read"),
    canCreate: can("purchaseRequestsOwn", "create"),
    canUpdate: can("purchaseRequestsOwn", "update"),
  };
}
