import {
  HR_PERMISSION,
  RETIRED_HR_ADMIN,
} from "../../convex/model/authorization/navigationPermissions";

/**
 * What a person may do in HR, one name per area. Until HR administration is
 * split into its own permissions, every area opens with the same one.
 */
export const HR_CODES = Object.freeze({
  self: HR_PERMISSION.selfAccess,
  review: HR_PERMISSION.teamReview,
  admin: RETIRED_HR_ADMIN,
  close: HR_PERMISSION.periodClose,
  export: HR_PERMISSION.periodExport,
  peopleRead: RETIRED_HR_ADMIN,
  peopleManage: RETIRED_HR_ADMIN,
  privateRead: RETIRED_HR_ADMIN,
  privateManage: RETIRED_HR_ADMIN,
  requests: RETIRED_HR_ADMIN,
  schedule: RETIRED_HR_ADMIN,
  warnings: RETIRED_HR_ADMIN,
  announcements: RETIRED_HR_ADMIN,
  payslips: RETIRED_HR_ADMIN,
  rules: RETIRED_HR_ADMIN,
} as const);
