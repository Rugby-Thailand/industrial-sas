/**
 * What applying a layout would do to the rows that are there now, and what
 * stands in its way. Pure and in a fixed order, so the same plan and the same
 * rows always give the same steps.
 *
 * A place is matched by its code inside its own building only. The same code
 * in another building is another place.
 */
import { seatsOf, type HoldRow, type PalletRow } from "../stock/assemble";
import type { BoardPlace, PlaceSettings } from "../stock/board";
import { clashOf, fitOf, type ClashReason } from "../stock/fit";
import type { LayoutProblem } from "./checks";
import {
  stableText,
  type PlanFloor,
  type PlanPlace,
  type PlanRows,
} from "./plans";
import { placeOfRows } from "./rows";

type PlaceFields = PlanPlace["row"];
type Stored<T> = { readonly [K in keyof T]?: T[K] | undefined };

/** A zone of the building, whatever its status, as far as a layout goes. */
export interface StoredPlace {
  readonly zoneId: string;
  readonly locationId: string;
  readonly code: string;
  /** Null when its floor row is missing. */
  readonly floor: number | null;
  readonly active: boolean;
  /** Its `locations` row names this building and floor and is in use. */
  readonly located: boolean;
  /** False for an area divided into exact positions, from before layouts. */
  readonly simple: boolean;
  /** How many of those positions are in use. */
  readonly spots: number;
  readonly row: Stored<PlaceFields> &
    Pick<
      PlaceFields,
      "xMm" | "yMm" | "widthMm" | "depthMm" | "maxStackHeightMm"
    >;
}

export interface StoredBuilding {
  readonly active: boolean;
  readonly row: Stored<PlanRows["building"]>;
  readonly floors: readonly Stored<PlanFloor>[];
  readonly places: readonly StoredPlace[];
  /** The version its rows were written from, once all of them were. */
  readonly appliedRevision?: string | undefined;
  readonly drawingRevision?: string | undefined;
}

export interface ChangedPlace {
  readonly plan: PlanPlace;
  readonly stored: StoredPlace;
  readonly fields: readonly string[];
}

export interface PlanChange {
  /** The building row or one of its floors has to be written. */
  readonly building: boolean;
  readonly floors: {
    readonly added: readonly number[];
    readonly changed: readonly number[];
    readonly removed: readonly number[];
  };
  /** New places, and archived ones whose code is back in the plan. */
  readonly added: readonly {
    readonly plan: PlanPlace;
    readonly stored?: StoredPlace;
  }[];
  readonly changed: readonly ChangedPlace[];
  readonly removed: readonly StoredPlace[];
  readonly unchanged: number;
  /** Every row is as the plan wants it, and the building says so. */
  readonly upToDate: boolean;
}

/** Fields that change what people see on the floor, not only a detail. */
const SHAPE_FIELDS: ReadonlySet<string> = new Set([
  "floor",
  "xMm",
  "yMm",
  "widthMm",
  "depthMm",
  "maxStackHeightMm",
  "baseElevationMm",
  "turn",
]);
/** Did the place get another size or spot? */
export const movedOrResized = (place: ChangedPlace) =>
  place.fields.some((field) => SHAPE_FIELDS.has(field));
/**
 * Did only a detail change? A place that merely comes later in the list,
 * because another one was added or removed, is nothing to tell people.
 */
export const onlyDetails = (place: ChangedPlace) =>
  !movedOrResized(place) && place.fields.some((name) => name !== "planOrder");

const differs = (want: object, have: object) =>
  Object.entries(want)
    .filter(
      ([field, value]) =>
        stableText(value) !==
        stableText((have as Readonly<Record<string, unknown>>)[field]),
    )
    .map(([field]) => field);

function changedFields(plan: PlanPlace, stored: StoredPlace): string[] {
  return [
    ...(stored.floor === plan.floor ? [] : ["floor"]),
    ...differs(plan.row, stored.row),
    ...(stored.simple ? [] : ["mode"]),
    ...(stored.located ? [] : ["location"]),
  ];
}

export function planChange(
  plan: PlanRows,
  stored: StoredBuilding | null,
): PlanChange {
  // An active row wins over an archived one with the same code.
  const places = new Map<string, StoredPlace>();
  for (const place of stored?.places ?? [])
    if (place.active || !places.has(place.code)) places.set(place.code, place);
  const added: PlanChange["added"][number][] = [];
  const changed: ChangedPlace[] = [];
  let unchanged = 0;
  for (const place of plan.places) {
    const was = places.get(place.code);
    if (!was?.active) {
      added.push(was ? { plan: place, stored: was } : { plan: place });
      continue;
    }
    const fields = changedFields(place, was);
    if (fields.length) changed.push({ plan: place, stored: was, fields });
    else unchanged++;
  }
  const codes = new Set(plan.places.map((place) => place.code));
  const removed = (stored?.places ?? [])
    .filter((place) => place.active && !codes.has(place.code))
    .sort((a, b) => (a.code < b.code ? -1 : 1));

  const floors = new Map(stored?.floors.map((f) => [f.floorNumber, f]));
  const numbers = new Set(plan.floors.map((f) => f.floorNumber));
  const floorChange = {
    added: plan.floors
      .filter((f) => !floors.has(f.floorNumber))
      .map((f) => f.floorNumber),
    changed: plan.floors
      .filter((f) => {
        const was = floors.get(f.floorNumber);
        return was && differs(f, was).length > 0;
      })
      .map((f) => f.floorNumber),
    removed: [...floors.keys()].filter(
      (n): n is number => n !== undefined && !numbers.has(n),
    ),
  };
  const building =
    !stored?.active ||
    differs(plan.building, stored.row).length > 0 ||
    floorChange.added.length + floorChange.changed.length > 0;
  return {
    building,
    floors: floorChange,
    added,
    changed,
    removed,
    unchanged,
    upToDate:
      !building &&
      !added.length &&
      !changed.length &&
      !removed.length &&
      stored?.appliedRevision === plan.revision &&
      stored.drawingRevision === plan.revision,
  };
}

/** One piece of work: a place to rename, archive, change or add. */
export type PlanTask<Clash> =
  | { readonly kind: "rename"; readonly clash: Clash }
  | { readonly kind: "remove"; readonly stored: StoredPlace }
  | {
      readonly kind: "write";
      readonly plan: PlanPlace;
      readonly stored?: StoredPlace;
    };

const weight = (task: PlanTask<unknown>) =>
  1 + (task.kind === "rename" ? 0 : (task.stored?.spots ?? 0));

/**
 * The next part of the work, at most `size` places. Codes are freed before a
 * place takes them. The work left is whatever the next call still finds, so
 * stopping half way loses nothing.
 */
export function nextTasks<Clash>(
  change: PlanChange,
  renames: readonly Clash[],
  size: number,
): { readonly tasks: readonly PlanTask<Clash>[]; readonly left: number } {
  const all: PlanTask<Clash>[] = [
    ...renames.map((clash) => ({ kind: "rename" as const, clash })),
    ...change.removed.map((stored) => ({ kind: "remove" as const, stored })),
    ...change.changed.map(({ plan, stored }) => ({
      kind: "write" as const,
      plan,
      stored,
    })),
    ...change.added.map((place) => ({ kind: "write" as const, ...place })),
  ];
  let used = 0;
  let count = 0;
  for (const task of all) {
    used += weight(task);
    // One place with more spots than a step may hold still gets its own step.
    if (used > size && count > 0) break;
    count++;
  }
  return { tasks: all.slice(0, count), left: all.length - count };
}

/** `OLD-` and the code, then `-2`, `-3`, until nobody uses it. */
export function oldCode(code: string, taken: (code: string) => boolean) {
  let next = `OLD-${code}`;
  for (let n = 2; taken(next); n++) next = `OLD-${code}-${n}`;
  return next;
}

/** Places that may only change while nothing is on them. */
export const mustBeEmpty = (change: PlanChange): readonly StoredPlace[] => [
  ...change.removed,
  // Pallets and tickets carry the floor, and exact positions go away.
  ...change.changed
    .filter(({ fields }) => fields.includes("floor") || fields.includes("mode"))
    .map(({ stored }) => stored),
];

/** What decides which positions a place has. */
const GRID_FIELDS: ReadonlySet<string> = new Set([
  "widthMm",
  "depthMm",
  "maxStackHeightMm",
  "load",
  "use",
]);
/** Places whose pallets may stand on another position of the plan now. */
export const mayReseat = ({ fields }: ChangedPlace) =>
  fields.some((field) => GRID_FIELDS.has(field));

/** A shelf holds a pallet over an empty board; a floor does not. */
const onBoards = ({ use }: Stored<Pick<PlaceFields, "use">>) => use === "SHELF";
/** Places that got smaller or are planned for another pallet or no boards. */
export const mayNotFit = (change: PlanChange): readonly ChangedPlace[] =>
  change.changed.filter(
    ({ plan, stored, fields }) =>
      (onBoards(stored.row) && !onBoards(plan.row)) ||
      plan.row.widthMm < stored.row.widthMm ||
      plan.row.depthMm < stored.row.depthMm ||
      plan.row.maxStackHeightMm < stored.row.maxStackHeightMm ||
      (fields.includes("load") && stored.row.load !== undefined),
  );

/** The pallets that stand on a place or have it reserved. */
export interface PlaceStock {
  readonly holds: readonly HoldRow[];
  readonly pallets: ReadonlyMap<string, PalletRow>;
}

const clashIn = (
  place: BoardPlace,
  settings: PlaceSettings,
  { holds, pallets }: PlaceStock,
) =>
  clashOf(
    place,
    seatsOf(place, settings, holds, pallets),
    fitOf(place, settings),
  );

/**
 * Why the pallets of a changed place would not fit any more. Stock that did
 * not fit before either is not the new layout's doing, so it does not count.
 */
export function newClash(
  { plan, stored }: ChangedPlace,
  settings: PlaceSettings,
  stock: PlaceStock,
): ClashReason | null {
  const as = (row: StoredPlace["row"]) => {
    const { baseElevationMm, use, turn, load, rackBay, rackLevel, rowName } =
      row;
    return placeOfRows(
      {
        _id: stored.zoneId,
        locationId: stored.locationId,
        code: stored.code,
        label: stored.code,
        xMm: row.xMm,
        yMm: row.yMm,
        widthMm: row.widthMm,
        depthMm: row.depthMm,
        maxStackHeightMm: row.maxStackHeightMm,
        ...(baseElevationMm === undefined ? {} : { baseElevationMm }),
        ...(rowName === undefined ? {} : { rowName }),
        ...(use === undefined ? {} : { use }),
        ...(turn === undefined ? {} : { turn }),
        load: load ?? plan.row.load,
        ...(rackBay === undefined ? {} : { rackBay }),
        ...(rackLevel === undefined ? {} : { rackLevel }),
      },
      null,
      plan.floor,
    );
  };
  const now = clashIn(as(plan.row), settings, stock);
  return now && !clashIn(as(stored.row), settings, stock) ? now : null;
}

/**
 * What is wrong with the drawing itself and stops it. While sizes are being
 * measured, a row may stick out past a wall until the next one is known.
 */
export const stoppingProblems = (
  problems: readonly LayoutProblem[],
  measured: boolean,
) =>
  measured ? problems.filter(({ kind }) => kind === "CODE_TWICE") : problems;
