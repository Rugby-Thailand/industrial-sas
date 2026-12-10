"use client";

import { useActionChecker } from "@/components/providers/EffectiveGrantsContext";
import { useHrAccess } from "@/components/providers/HrAccessProvider";

export interface CompanyHolidayPermissions {
  readonly canRead: boolean;
  readonly canCreate: boolean;
  readonly canUpdate: boolean;
  readonly canDelete: boolean;
}

/**
 * Granular display affordances for Company holidays (E3.2, E3.3).
 * In legacy mode, `hr.admin.manage` unlocks all four cells; in granular mode,
 * each action checks its own `hr.holidays.*` cell.
 */
export function useCompanyHolidayPermissions(): CompanyHolidayPermissions {
  const access = useHrAccess();
  const can = useActionChecker({
    permissionMode: "legacy",
    grantedCodes: access.status === "READY" ? access.permissions : [],
  });
  return {
    canRead: can("companyHolidays", "read"),
    canCreate: can("companyHolidays", "create"),
    canUpdate: can("companyHolidays", "update"),
    canDelete: can("companyHolidays", "delete"),
  };
}
