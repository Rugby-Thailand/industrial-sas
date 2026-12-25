/**
 * The layout as it is stored, and back. The sync writes rows with the `…Row`
 * functions; the map and the stock rules read them with the others, so both
 * sides agree on what every field means. Lengths are integer millimetres, all
 * of them inside the place's own floor.
 */
import { conditionKey, type BoardPlace } from "../stock/board";
import {
  DEFAULT_LOAD,
  type CompiledLayout,
  type Label,
  type LayoutArea,
  type LayoutFloor,
  type LayoutPlace,
  type LayoutRack,
  type LayoutSign,
  type Load,
} from "./language";
import { makeTurn, type Point, type Ring, type Turn } from "./shape";

interface PointRow {
  readonly x: number;
  readonly y: number;
}
interface TurnRow {
  readonly degrees: number;
  readonly xMm: number;
  readonly yMm: number;
}
interface LoadRow {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly heightMm: number;
  readonly high: number;
  readonly columns?: number;
  readonly rows?: number;
}

export const ringRow = (ring: Ring): PointRow[] =>
  ring.map(([x, y]) => ({ x, y }));
export const ringOf = (ring: readonly PointRow[]): Ring =>
  ring.map(({ x, y }): Point => [x, y]);

/** Rounded to a millionth of a degree, so the same turn is the same row. */
export const turnRow = (turn: Turn): TurnRow => ({
  degrees: Math.round(((turn.a * 180) / Math.PI) * 1e6) / 1e6,
  xMm: turn.x,
  yMm: turn.y,
});
export const turnOf = (turn: TurnRow): Turn =>
  makeTurn(turn.degrees, turn.xMm, turn.yMm);

export const loadRow = (load: Load): LoadRow => ({
  widthMm: load.w,
  depthMm: load.d,
  heightMm: load.h,
  high: load.high,
  ...(load.grid ? { columns: load.grid[0], rows: load.grid[1] } : {}),
});
export const loadOfRow = (load: LoadRow | undefined): Load =>
  load
    ? {
        w: load.widthMm,
        d: load.depthMm,
        h: load.heightMm,
        high: load.high,
        ...(load.columns && load.rows
          ? { grid: [load.columns, load.rows] as const }
          : {}),
      }
    : DEFAULT_LOAD;

/** What the sync writes on a zone besides its code, label and condition. */
export const placeRow = (place: LayoutPlace, planOrder: number) => ({
  xMm: place.x,
  yMm: place.y,
  widthMm: place.w,
  depthMm: place.d,
  maxStackHeightMm: place.h,
  baseElevationMm: place.z || undefined,
  rowName: place.group,
  use:
    place.use === "shelf"
      ? ("SHELF" as const)
      : place.use === "out"
        ? ("STAGING" as const)
        : undefined,
  turn: place.turn ? turnRow(place.turn) : undefined,
  load: loadRow(place.load),
  rackBay: place.rack ? place.bay : undefined,
  rackLevel: place.rack ? place.level : undefined,
  planOrder,
});

interface ZoneRow {
  readonly _id: string;
  readonly locationId: string;
  readonly code: string;
  readonly label: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly maxStackHeightMm: number;
  readonly baseElevationMm?: number;
  readonly storageCondition?: string;
  readonly rowName?: string;
  readonly use?: "SHELF" | "STAGING";
  readonly turn?: TurnRow;
  readonly load?: LoadRow;
  readonly rackBay?: string;
  readonly rackLevel?: number;
}
interface PositionRow {
  readonly _id: string;
  readonly locationId: string;
  readonly code: string;
  readonly isDefault: boolean;
  readonly xMm?: number;
  readonly yMm?: number;
  readonly widthMm?: number;
  readonly depthMm?: number;
  readonly elevationMm?: number;
  readonly usableHeightMm?: number;
  readonly bayIndex?: number;
  readonly levelIndex?: number;
}

/**
 * One place. A zone drawn before layouts were code may have exact positions of
 * its own; each of them is then a place, and `position` is not the default one.
 */
export function placeOfRows(
  zone: ZoneRow,
  position: PositionRow | null,
  floor: number,
): BoardPlace {
  const exact = position && !position.isDefault ? position : null;
  const level = exact?.levelIndex ?? zone.rackLevel;
  return {
    id: exact?.locationId ?? zone.locationId,
    zoneId: zone._id,
    positionId: position?._id ?? "",
    code: exact?.code ?? zone.code,
    group: zone.rowName ?? (exact ? zone.code : zone.label),
    floor,
    x: exact?.xMm ?? zone.xMm,
    y: exact?.yMm ?? zone.yMm,
    w: exact?.widthMm ?? zone.widthMm,
    d: exact?.depthMm ?? zone.depthMm,
    z: exact?.elevationMm ?? zone.baseElevationMm ?? 0,
    h: exact?.usableHeightMm ?? zone.maxStackHeightMm,
    level: level ?? 0,
    bay:
      zone.rackBay ??
      (exact?.bayIndex === undefined ? "" : `${zone.code}-${exact.bayIndex}`),
    load: loadOfRow(zone.load),
    condition: conditionKey(zone.storageCondition),
    ...(level === undefined ? {} : { rack: true }),
    ...(zone.use === "SHELF" ? { use: "shelf" as const } : {}),
    ...(zone.use === "STAGING" ? { use: "out" as const } : {}),
    ...(zone.turn ? { turn: turnOf(zone.turn) } : {}),
  };
}

interface FloorRow {
  readonly floorNumber: number;
  readonly name?: string;
  readonly widthMm?: number;
  readonly depthMm?: number;
  readonly heightMm?: number;
  readonly offsetXMm?: number;
  readonly offsetYMm?: number;
  readonly baseElevationMm?: number;
  readonly outline?: readonly PointRow[];
  readonly holes?: readonly (readonly PointRow[])[];
}
interface BuildingRow {
  readonly name: string;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly defaultFloorHeightMm: number;
}

/** The floors from the ground up. Without a height they stand on each other. */
export function floorsOfRows(
  building: BuildingRow,
  rows: readonly FloorRow[],
): LayoutFloor[] {
  if (rows.length === 0)
    return [
      {
        n: 1,
        x: 0,
        y: 0,
        z: 0,
        w: building.widthMm,
        d: building.depthMm,
        h: building.defaultFloorHeightMm,
      },
    ];
  let next = 0;
  return [...rows]
    .sort((a, b) => a.floorNumber - b.floorNumber)
    .map((row) => {
      const h = row.heightMm ?? building.defaultFloorHeightMm;
      const z = row.baseElevationMm ?? next;
      next = z + h;
      return {
        n: row.floorNumber,
        x: row.offsetXMm ?? 0,
        y: row.offsetYMm ?? 0,
        z,
        w: row.widthMm ?? building.widthMm,
        d: row.depthMm ?? building.depthMm,
        h,
        ...(row.name ? { name: row.name } : {}),
        ...(row.outline ? { shape: ringOf(row.outline) } : {}),
        ...(row.holes?.length ? { holes: row.holes.map(ringOf) } : {}),
      };
    });
}

/** What the sync writes on a floor besides its areas and version. */
export const floorRow = (floor: LayoutFloor) => ({
  floorNumber: floor.n,
  name: floor.name,
  baseElevationMm: floor.z,
  widthMm: floor.w,
  depthMm: floor.d,
  heightMm: floor.h,
  offsetXMm: floor.x,
  offsetYMm: floor.y,
  outline: floor.shape ? ringRow(floor.shape) : undefined,
  holes: floor.holes?.length ? floor.holes.map(ringRow) : undefined,
});

type AreaRow = Omit<LayoutArea, "shape" | "turn"> & {
  readonly outline?: readonly PointRow[] | undefined;
  readonly turn?: TurnRow | undefined;
};
type RackRow = Omit<LayoutRack, "turn"> & {
  readonly turn?: TurnRow | undefined;
};
interface DrawingRow {
  readonly areas: readonly AreaRow[];
  readonly racks: readonly RackRow[];
  readonly signs: readonly LayoutSign[];
}

/** What is only drawn, as one `storageLayoutDrawings` row keeps it. */
export const drawingRow = (
  layout: Pick<CompiledLayout, "areas" | "racks" | "signs" | "measures">,
) => ({
  areas: layout.areas.map(({ shape, turn, ...area }) => ({
    ...area,
    ...(shape ? { outline: ringRow(shape) } : {}),
    ...(turn ? { turn: turnRow(turn) } : {}),
  })),
  racks: layout.racks.map(({ turn, ...rack }) => ({
    ...rack,
    ...(turn ? { turn: turnRow(turn) } : {}),
  })),
  signs: layout.signs.map((sign) => ({ ...sign })),
  measures: layout.measures.map(({ id, label, value, from, no }) => ({
    id,
    label,
    value,
    from,
    ...(no === undefined ? {} : { no }),
  })),
});

export const drawingOfRow = (
  row: DrawingRow | null,
): Pick<CompiledLayout, "areas" | "racks" | "signs"> => ({
  areas: (row?.areas ?? []).map(({ outline, turn, ...area }) => ({
    ...area,
    ...(outline ? { shape: ringOf(outline) } : {}),
    ...(turn ? { turn: turnOf(turn) } : {}),
  })),
  racks: (row?.racks ?? []).map(({ turn, ...rack }) => ({
    ...rack,
    ...(turn ? { turn: turnOf(turn) } : {}),
  })),
  signs: row?.signs ?? [],
});

/** A label in one language. */
export const labelIn = (label: Label, locale: string) =>
  typeof label === "string" ? label : locale === "th" ? label.th : label.en;
