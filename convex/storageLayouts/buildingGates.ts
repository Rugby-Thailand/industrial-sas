import {
  BUILDING_PERMISSION,
  NAVIGATION_PERMISSION,
} from "../model/authorization/navigationPermissions";

/*
 * Buildings cells (E1.2, Q9). Building edits check Buildings Update, never
 * the bundled operations row. Archive is its own cell, while Activate,
 * Reactivate and Return to Draft stay on Activate (Q2). Organizations in
 * legacy mode keep today's codes.
 */
export const buildingGate = Object.freeze({
  create: {
    permissionCode: BUILDING_PERMISSION.create,
    legacyPermissionCode: NAVIGATION_PERMISSION.storageLayoutManage,
  },
  update: {
    permissionCode: BUILDING_PERMISSION.update,
    legacyPermissionCode: NAVIGATION_PERMISSION.storageLayoutManage,
  },
  archive: {
    permissionCode: BUILDING_PERMISSION.archive,
    legacyPermissionCode: NAVIGATION_PERMISSION.storageLayoutActivate,
  },
} as const);
