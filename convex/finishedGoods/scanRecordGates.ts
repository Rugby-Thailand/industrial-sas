import {
  NAVIGATION_PERMISSION,
  SCAN_RECORDS_PERMISSION,
} from "../model/authorization/navigationPermissions";

/*
 * Scanned records cells (E1.2): its own Read instead of Buildings Read, and
 * Create, Update and Permanent Delete instead of the bundled operations
 * code, behind the `finishedGoods.scanRecords` rollout. Organizations in
 * legacy mode keep today's codes.
 */
const gate = (permissionCode: string, legacyPermissionCode: string) =>
  Object.freeze({
    permissionCode,
    legacyPermissionCode,
    featureSwitchKey: "finishedGoods.scanRecords",
  });
const LEGACY_READ = NAVIGATION_PERMISSION.storageLayouts;
const LEGACY_MANAGE = NAVIGATION_PERMISSION.storageLayoutManage;

export const scanRecordGate = Object.freeze({
  read: gate(SCAN_RECORDS_PERMISSION.read, LEGACY_READ),
  create: gate(SCAN_RECORDS_PERMISSION.create, LEGACY_MANAGE),
  update: gate(SCAN_RECORDS_PERMISSION.update, LEGACY_MANAGE),
  delete: gate(SCAN_RECORDS_PERMISSION.delete, LEGACY_MANAGE),
});
