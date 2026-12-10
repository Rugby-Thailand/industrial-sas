import type { Doc } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import type { TenantPolicyContext } from "../lib/tenantFunctions";
import { HOLIDAY_PERMISSION } from "../model/authorization/navigationPermissions";

/*
 * Company holidays cells (E1.2): their own Read instead of HR
 * administration, and Create, Update and Permanent Delete. Organizations
 * in legacy mode keep `hr.admin.manage`; HR_PERIOD_CLOSING still applies.
 */
const LEGACY = HR_PERMISSION.adminManage;

/** Saving over an existing date renames it, so it needs Update (E3.3). */
async function holidayExists(
  ctx: TenantPolicyContext,
  args: { readonly warehouseId: string; readonly date: string },
): Promise<boolean> {
  const existing = await ctx.tenantDb
    .byIndex<Doc<"hrHolidays">>("hrHolidays", "by_orgId_warehouseId_date", [
      { field: "warehouseId", value: args.warehouseId },
      { field: "date", value: args.date },
    ])
    .first();
  return existing !== null;
}

export const holidayGate = Object.freeze({
  read: {
    permissionCode: HOLIDAY_PERMISSION.read,
    legacyPermissionCode: LEGACY,
  },
  save: {
    permissionCode: HOLIDAY_PERMISSION.create,
    legacyPermissionCode: LEGACY,
    granularOverride: {
      permissionCode: HOLIDAY_PERMISSION.update,
      applies: holidayExists,
    },
  },
  delete: {
    permissionCode: HOLIDAY_PERMISSION.delete,
    legacyPermissionCode: LEGACY,
  },
});
