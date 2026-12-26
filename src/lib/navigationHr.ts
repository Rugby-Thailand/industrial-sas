import { HR_PERMISSION } from "../../convex/model/authorization/navigationPermissions";

/**
 * What a person may do in HR, one name per area. Until HR administration is
 * split into its own permissions, every area opens with the same one.
 */
export const HR_CODES = Object.freeze({
  self: HR_PERMISSION.selfAccess,
  review: HR_PERMISSION.teamReview,
  admin: HR_PERMISSION.adminManage,
  close: HR_PERMISSION.periodClose,
  export: HR_PERMISSION.periodExport,
  peopleRead: HR_PERMISSION.adminManage,
  peopleManage: HR_PERMISSION.adminManage,
  privateRead: HR_PERMISSION.adminManage,
  privateManage: HR_PERMISSION.adminManage,
  requests: HR_PERMISSION.adminManage,
  schedule: HR_PERMISSION.adminManage,
  warnings: HR_PERMISSION.adminManage,
  announcements: HR_PERMISSION.adminManage,
  payslips: HR_PERMISSION.adminManage,
  rules: HR_PERMISSION.adminManage,
} as const);
