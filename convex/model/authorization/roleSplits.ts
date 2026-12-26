/**
 * Permissions that were split into several codes. Pure: no Convex runtime.
 *
 * A role saved before a split holds the split's source code and has no
 * marker. Until it is split it still does everything the source used to
 * allow, so nobody loses access on deploy. A role gets the marker when it is
 * created, when an Access page change saves it, and when the backfill of the
 * split gives it the new codes. From then on it grants exactly its own codes.
 *
 * Bridge a role on its codes **as stored**, and drop the codes the registry
 * does not list only after that: a source can be such a code.
 *
 * Remove a split here with its marker's readers once its `verify` reports no
 * bridged role in production.
 */
import { CODE, isTenantCode } from "./featureRegistry";

/** The role fields that end a split's bridge for that role. */
export interface SplitMarkers {
  readonly operationsSplitAt?: number;
  readonly hrSplitAt?: number;
}

export interface RoleSplit {
  readonly marker: keyof SplitMarkers;
  /** The stored code that also grants every target to a bridged role. */
  readonly source: string;
  readonly targets: readonly string[];
}

export const OPERATIONS_CODE = CODE.finishedGoodsOperations.update;
export const LAYOUT_EDIT_CODE = CODE.buildingLayouts.update;

/**
 * Daily Finished Goods work used to need Building layouts editing (#353).
 * Backfill and verify: `authorization/operationsSplit.ts`.
 */
export const OPERATIONS_SPLIT: RoleSplit = {
  marker: "operationsSplitAt",
  source: LAYOUT_EDIT_CODE,
  targets: [OPERATIONS_CODE],
};

export const ROLE_SPLITS: readonly RoleSplit[] = [OPERATIONS_SPLIT];

/**
 * What HR administration is about to split into. The registry does not list
 * these yet; a role can still store them when a later version is undone.
 */
export const HR_SPLIT_CODES: readonly string[] = [
  "hr.people.read",
  "hr.people.manage",
  "hr.private.read",
  "hr.private.manage",
  "hr.requests.manage",
  "hr.schedule.manage",
  "hr.warnings.manage",
  "hr.announcements.manage",
  "hr.payslips.manage",
  "hr.rules.manage",
  "access.basicRoles.assign",
];

/** Codes that leave the registry with their split and stay stored for a while. */
export const RETIRED_CODES: readonly string[] = ["hr.admin.manage"];

/** Most rows a default role can hold on top of today's default codes. */
export const UNLISTED_CODE_LIMIT = HR_SPLIT_CODES.length + RETIRED_CODES.length;

/** Whether a role still gets the split's targets from its source code. */
export const isBridged = (role: SplitMarkers, split: RoleSplit): boolean =>
  role[split.marker] === undefined;

/** The split whose source also grants `code` to a bridged role, if any. */
export const splitGranting = (code: string): RoleSplit | undefined =>
  ROLE_SPLITS.find(({ targets }) => targets.includes(code));

/** A role's effective codes, from its codes as stored. */
export function withBridgedCodes(
  storedCodes: readonly string[],
  role: SplitMarkers,
): string[] {
  const codes = new Set(storedCodes);
  const bridged = ROLE_SPLITS.filter(
    (split) => isBridged(role, split) && codes.has(split.source),
  ).flatMap(({ targets }) => targets.filter((code) => !codes.has(code)));
  return [...storedCodes, ...bridged];
}

/** The markers a role still lacks, set to `now`: it leaves every bridge. */
export const missingMarkers = (now: number, role: SplitMarkers = {}) =>
  Object.fromEntries(
    ROLE_SPLITS.filter((split) => isBridged(role, split)).map(({ marker }) => [
      marker,
      now,
    ]),
  ) as SplitMarkers;

const UNLISTED = new Set([...HR_SPLIT_CODES, ...RETIRED_CODES]);

/**
 * A role's stored codes for a comparison with its defaults: without the
 * codes of a split that this version's registry does not list. Any other
 * unknown code stays, so the role still counts as customized.
 */
export const comparableCodes = (storedCodes: readonly string[]): string[] =>
  storedCodes.filter((code) => isTenantCode(code) || !UNLISTED.has(code));
