/**
 * The HR parts of a role as None, View or Edit, and what each choice stores.
 * Pure: the grid draws it, the tests check that no code is lost on the way.
 */
import {
  FEATURE_CELLS,
  type FeatureCell,
  type FeatureKey,
} from "../../../convex/model/authorization/featureRegistry";

/** In the order of the page: somebody's own, people, time, money, rules. */
export const HR_AREAS = [
  "hrSelfService",
  "hrTeamReview",
  "hrPeople",
  "hrPrivate",
  "hrWarnings",
  "hrRequests",
  "hrSchedule",
  "companyHolidays",
  "hrPeriods",
  "hrAnnouncements",
  "hrPayroll",
  "hrPayslipFiles",
  "hrBasicRoles",
  "hrRules",
] as const satisfies readonly FeatureKey[];
export type HrAreaKey = (typeof HR_AREAS)[number];

export type HrLevel = "none" | "view" | "edit";

export interface HrArea {
  readonly key: HrAreaKey;
  /** Only the choices the registry has a cell for; empty for ticks alone. */
  readonly levels: readonly HrLevel[];
  readonly read?: FeatureCell;
  /** What Edit gives together: creating and changing. */
  readonly edit: readonly FeatureCell[];
  /** Ticks of their own: approving, paying, closing, deleting. */
  readonly extras: readonly FeatureCell[];
}

export const hrArea = (key: HrAreaKey): HrArea => {
  const cells = FEATURE_CELLS.filter((cell) => cell.featureKey === key);
  const read = cells.find(({ action }) => action === "read");
  const edit = cells.filter(({ action }) =>
    ["create", "update"].includes(action),
  );
  return {
    key,
    levels:
      read === undefined && edit.length === 0
        ? []
        : [
            "none",
            ...(read === undefined ? [] : (["view"] as const)),
            ...(edit.length === 0 ? [] : (["edit"] as const)),
          ],
    ...(read === undefined ? {} : { read }),
    edit,
    extras: cells.filter((cell) => cell !== read && !edit.includes(cell)),
  };
};

/** `some`: only a part of Edit is given, such as adding but not changing. */
export function levelOf(
  area: HrArea,
  held: ReadonlySet<string>,
): HrLevel | "some" {
  const given = area.edit.filter(({ code }) => held.has(code)).length;
  if (given > 0) return given === area.edit.length ? "edit" : "some";
  return area.read !== undefined && held.has(area.read.code) ? "view" : "none";
}

/** The codes after a choice. None also clears the ticks of the row. */
export function withLevel(
  area: HrArea,
  codes: readonly string[],
  level: HrLevel,
): string[] {
  const dropped = new Set(
    [...area.edit, ...(level === "none" ? area.extras : [])].map(
      ({ code }) => code,
    ),
  );
  if (area.read !== undefined) dropped.add(area.read.code);
  return [
    ...codes.filter((code) => !dropped.has(code)),
    ...(level === "none" || area.read === undefined ? [] : [area.read.code]),
    ...(level === "edit" ? area.edit.map(({ code }) => code) : []),
  ];
}

/** Ticks or clears one extra. A tick needs the row's View. */
export function withExtra(
  codes: readonly string[],
  cell: FeatureCell,
  on: boolean,
): string[] {
  const rest = codes.filter((code) => code !== cell.code);
  if (!on) return rest;
  return cell.readCode === undefined || rest.includes(cell.readCode)
    ? [...rest, cell.code]
    : [...rest, cell.readCode, cell.code];
}
