/**
 * Permissions that were split into several codes. Pure: no Convex runtime.
 *
 * A role saved before a split holds the split's source code and has no
 * marker. Until it is split it still does everything the source used to
 * allow, so nobody loses access on deploy. A role gets the marker when it is
 * created, when an Access page change saves it, and when the backfill of the
 * split gives it the new codes. From then on it grants exactly its own codes,
 * except through a source that left the registry (`mirrored`).
 *
 * Bridge a role on its codes **as stored**, and drop the codes the registry
 * does not list only after that: a source can be such a code.
 *
 * Remove a split here with its marker's readers once its `verify` reports no
 * bridged role in production.
 */
import { CODE, isTenantCode } from "./featureRegistry";
import {
  ACCESS_PERMISSION,
  HR_AREA_CODES,
  RETIRED_HR_ADMIN,
} from "./navigationPermissions";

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
  /**
   * The source left the registry, and stays stored beside a complete set of
   * targets. The version before the split reads only the source, so undoing
   * the split keeps the access of whoever has all of it. A role saved while
   * the split is undone stores the source alone and keeps its marker, so a
   * stored source grants every target whatever the marker says.
   */
  readonly mirrored?: true;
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

/** The eleven codes HR administration became. */
export const HR_SPLIT_CODES: readonly string[] = [
  ...HR_AREA_CODES,
  ACCESS_PERMISSION.basicRolesAssign,
];

/**
 * HR administration opened everything about employees. Backfill and verify:
 * `authorization/hrSplit.ts`.
 */
export const HR_SPLIT: RoleSplit = {
  marker: "hrSplitAt",
  source: RETIRED_HR_ADMIN,
  targets: HR_SPLIT_CODES,
  mirrored: true,
};

export const ROLE_SPLITS: readonly RoleSplit[] = [OPERATIONS_SPLIT, HR_SPLIT];

/** Codes that leave the registry with their split and stay stored for a while. */
export const RETIRED_CODES: readonly string[] = [RETIRED_HR_ADMIN];

/** Most rows a default role can hold on top of today's default codes. */
export const UNLISTED_CODE_LIMIT = HR_SPLIT_CODES.length + RETIRED_CODES.length;

/** Whether a role is not split yet: its backfill and `verify` ask this. */
export const isBridged = (role: SplitMarkers, split: RoleSplit): boolean =>
  role[split.marker] === undefined;

/**
 * Whether the split's source, when the role stores it, grants the targets.
 * Every reader of a role's codes asks this. A mirrored source always does:
 * this version stores it only beside all of them (`withMirrors`), so it adds
 * nothing to a role saved here.
 */
export const sourceGrantsTargets = (
  role: SplitMarkers,
  split: RoleSplit,
): boolean => split.mirrored === true || isBridged(role, split);

/** The split whose source can also grant `code`, if any. */
export const splitGranting = (code: string): RoleSplit | undefined =>
  ROLE_SPLITS.find(({ targets }) => targets.includes(code));

/** A role's effective codes, from its codes as stored. */
export function withBridgedCodes(
  storedCodes: readonly string[],
  role: SplitMarkers,
): string[] {
  const codes = new Set(storedCodes);
  const bridged = ROLE_SPLITS.filter(
    (split) => sourceGrantsTargets(role, split) && codes.has(split.source),
  ).flatMap(({ targets }) => targets.filter((code) => !codes.has(code)));
  return [...storedCodes, ...bridged];
}

/**
 * The rows to store for a role that holds `codes`: with the source of every
 * mirrored split the role holds completely. Every writer of a role's codes
 * goes through here, so a stored source means a complete set.
 */
export const withMirrors = (codes: readonly string[]): string[] => {
  const held = new Set(codes);
  return [
    ...codes,
    ...ROLE_SPLITS.filter(
      ({ mirrored, source, targets }) =>
        mirrored === true &&
        !held.has(source) &&
        targets.every((code) => held.has(code)),
    ).map(({ source }) => source),
  ];
};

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
