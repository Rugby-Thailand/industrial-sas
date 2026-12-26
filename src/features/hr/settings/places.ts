import { validCoordinates } from "../../../../convex/model/hr/clockPlace";

/** A clock place as `clockPlaces.list` returns it. */
export interface PlaceRow {
  readonly id: string;
  readonly name: string;
  readonly method: "GPS" | "QR";
  readonly placeType: PlaceType;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly latitude?: number;
  readonly longitude?: number;
  readonly radiusMeters?: number;
  readonly version: number;
}
export const PLACE_TYPES = ["FACTORY", "OFFICE", "CUSTOMER", "OTHER"] as const;
export type PlaceType = (typeof PLACE_TYPES)[number];

/** Distances in steps that grow, 10 m to 5 km. */
export const RADII = [
  10, 25, 50, 100, 150, 200, 300, 500, 1000, 2000, 5000,
] as const;
export const USUAL_RADIUS = 100;

const NUMBER = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
const POSITION = new RegExp(`^\\(?${NUMBER}\\s*[,\\s]\\s*${NUMBER}\\)?$`);

/** "13.7563, 100.5018", as map apps copy it; null when it is no position. */
export function readPosition(text: string) {
  const match = POSITION.exec(text.trim());
  if (match === null) return null;
  const point = { latitude: Number(match[1]), longitude: Number(match[2]) };
  return validCoordinates(point) ? point : null;
}
export const positionText = (row: PlaceRow | undefined) =>
  row?.latitude === undefined || row.longitude === undefined
    ? ""
    : `${row.latitude}, ${row.longitude}`;
