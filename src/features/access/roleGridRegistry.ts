import {
  FEATURE_CELLS,
  FEATURE_REGISTRY,
  type FeatureCell,
  type FeatureDefinition,
} from "../../../convex/model/authorization/featureRegistry";
import { ACCESS_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";

import type { RoleGridCells, RoleGridRow } from "./roleGridModel";

/**
 * Permission codes that require dual-admin approval (in 2+ admin orgs) or
 * explicit typed confirmation (in 1-admin orgs) when added (E6.1 / Q4):
 * - Permanent Delete cells (`deleteMode === "permanent"`)
 * - Access administration (`access.roles.manage`)
 */
export const SENSITIVE_PERMISSION_CODES: ReadonlySet<string> = new Set([
  ACCESS_PERMISSION.rolesManage,
  ...FEATURE_CELLS.filter(
    (cell) => cell.action === "delete" && cell.deleteMode === "permanent",
  ).map((cell) => cell.code),
]);

/** Returns sensitive codes present in `nextCodes` that were absent in `previousCodes`. */
export function addedSensitiveCodes(
  previousCodes: readonly string[],
  nextCodes: readonly string[],
): readonly string[] {
  const prev = new Set(previousCodes);
  return [...new Set(nextCodes)].filter(
    (code) => !prev.has(code) && SENSITIVE_PERMISSION_CODES.has(code),
  );
}

const FEATURE_LABEL_KEY: Readonly<Record<string, string>> = {
  warehouses: "features.warehouses",
  customers: "features.customers",
  buildings: "features.buildings",
  finishedGoodsLayoutOperations: "features.finishedGoodsLayoutBundled",
  scanRecords: "features.scannedRecords",
  customerLine: "features.customerLine",
  hrSelfService: "features.hrSelfService",
  hrTeamReview: "features.hrTeamReview",
  hrAdministration: "features.hrAdministration",
  hrPeriods: "features.hrPeriods",
  companyHolidays: "features.companyHolidays",
  purchaseRequestsOwn: "features.purchaseRequestsOwn",
  purchaseApprovals: "features.purchaseApprovals",
  purchasingPolicy: "features.purchasingPolicy",
  purchasingReleaseRules: "features.purchasingReleaseRules",
  purchaseSourcing: "features.purchaseSourcing",
  purchaseOrderRelease: "features.purchaseOrderRelease",
  purchaseReceiving: "features.purchaseReceiving",
  purchaseFinance: "features.purchaseFinance",
  aiUsage: "features.aiUsage",
  accessAdministration: "features.accessAdmin",
};

const DELETE_NOTE_KEY: Readonly<Record<string, string>> = {
  customers: "notes.customersDelete",
  buildings: "notes.buildingsDelete",
};

const ALSO_GATES_NOTE_KEY: Readonly<Record<string, string>> = {
  customers: "notes.customersAlsoGates",
  finishedGoodsLayoutOperations: "notes.finishedGoodsLayoutBundledAlsoGates",
};

const EXTRA_LABEL_KEY: Readonly<Record<string, string>> = {
  activate: "actions.activate",
  approve: "actions.approve",
  closePeriod: "actions.closePeriod",
  exportPeriod: "actions.exportPeriod",
  sendReply: "actions.sendReply",
  manageConnection: "actions.manageConnection",
  reviewTeam: "actions.reviewTeam",
  releaseOrder: "actions.releaseOrder",
  recordReceipt: "actions.recordReceipt",
};

function isFeatureSwitchedOff(
  feature: FeatureDefinition,
  switchedOff: ReadonlySet<string>,
): boolean {
  if (feature.rolloutSwitch && switchedOff.has(feature.rolloutSwitch.key)) {
    return true;
  }
  return false;
}

function buildRowCells(
  cells: readonly FeatureCell[],
  extraCell: FeatureCell | undefined,
  t: (key: string) => string,
): RoleGridCells {
  const read = cells.find((c) => c.action === "read");
  const create = cells.find((c) => c.action === "create");
  const update = cells.find((c) => c.action === "update");
  const del = cells.find((c) => c.action === "delete");
  return {
    ...(read ? { read: { code: read.code, requiresRead: false } } : {}),
    ...(create
      ? { create: { code: create.code, requiresRead: create.requiresRead } }
      : {}),
    ...(update
      ? { update: { code: update.code, requiresRead: update.requiresRead } }
      : {}),
    ...(del
      ? { delete: { code: del.code, requiresRead: del.requiresRead } }
      : {}),
    ...(extraCell
      ? {
          extra: {
            code: extraCell.code,
            requiresRead: extraCell.requiresRead,
            label: t(
              EXTRA_LABEL_KEY[extraCell.extraKey ?? ""] ?? "actions.manage",
            ),
          },
        }
      : {}),
  };
}

/**
 * Builds localized `RoleGridRow[]` directly from `FEATURE_REGISTRY` so every
 * tenant permission cell is editable in the Access administration grid.
 * Features with multiple extra actions emit one primary row plus one follow-up
 * extra row so every cell remains individually selectable.
 */
export function buildRegistryGridRows(
  t: (key: string) => string,
  switchedOffKeys: readonly string[] = [],
): readonly RoleGridRow[] {
  const switchedOff = new Set(switchedOffKeys);
  const rows: RoleGridRow[] = [];

  for (const feature of FEATURE_REGISTRY) {
    const labelKey = FEATURE_LABEL_KEY[feature.key];
    const label = labelKey ? t(labelKey) : feature.key;
    const extras = feature.cells.filter((cell) => cell.action === "extra");
    const firstExtra = extras[0];
    const deleteNoteKey = DELETE_NOTE_KEY[feature.key];
    const alsoGatesKey = ALSO_GATES_NOTE_KEY[feature.key];

    rows.push({
      featureKey: feature.key,
      label,
      scope: feature.scope,
      switchOff: isFeatureSwitchedOff(feature, switchedOff),
      deleteMode: feature.deleteMode,
      ...(deleteNoteKey ? { deleteNote: t(deleteNoteKey) } : {}),
      ...(alsoGatesKey ? { alsoGatesNote: t(alsoGatesKey) } : {}),
      cells: buildRowCells(feature.cells, firstExtra, t),
    });

    for (const extra of extras.slice(1)) {
      const extraLabel = t(
        EXTRA_LABEL_KEY[extra.extraKey ?? ""] ?? "actions.manage",
      );
      rows.push({
        featureKey: `${feature.key}.${extra.extraKey ?? extra.code}`,
        label: `${label} · ${extraLabel}`,
        scope: feature.scope,
        switchOff:
          isFeatureSwitchedOff(feature, switchedOff) ||
          (extra.rolloutSwitch !== undefined &&
            switchedOff.has(extra.rolloutSwitch.key)),
        deleteMode: "none",
        cells: {
          extra: {
            code: extra.code,
            requiresRead: extra.requiresRead,
            label: extraLabel,
          },
        },
      });
    }
  }

  return rows;
}
