/** Where and how a punch is allowed: distances and rotating place codes. */
const EARTH_RADIUS_METERS = 6_371_000;
export const MIN_PLACE_RADIUS = 10;
export const MAX_PLACE_RADIUS = 5000;
/** A phone fix this vague cannot prove a place. */
export const MAX_GPS_ACCURACY = 200;
/** A QR code lives for its window and the next one, so a slow scan works. */
export const QR_WINDOW_MS = 30_000;

export interface Coordinates {
  readonly latitude: number;
  readonly longitude: number;
}

export const validCoordinates = (point: Coordinates) =>
  Number.isFinite(point.latitude) &&
  Number.isFinite(point.longitude) &&
  Math.abs(point.latitude) <= 90 &&
  Math.abs(point.longitude) <= 180;

export const validRadius = (meters: number) =>
  Number.isInteger(meters) &&
  meters >= MIN_PLACE_RADIUS &&
  meters <= MAX_PLACE_RADIUS;

/** Great-circle distance in whole metres (haversine). */
export function distanceMeters(a: Coordinates, b: Coordinates): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const half = (from: number, to: number) =>
    Math.sin(radians(to - from) / 2) ** 2;
  const h =
    half(a.latitude, b.latitude) +
    Math.cos(radians(a.latitude)) *
      Math.cos(radians(b.latitude)) *
      half(a.longitude, b.longitude);
  return Math.round(
    2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h))),
  );
}

export const qrWindow = (now: number) => Math.floor(now / QR_WINDOW_MS);
export const qrWindowEndsAt = (now: number) =>
  (qrWindow(now) + 1) * QR_WINDOW_MS;
/** The text a place's code signs for one window. */
export const qrMessage = (
  orgId: string,
  placeId: string,
  generation: number,
  window: number,
) => `hr-clock:${orgId}:${placeId}:${generation}:${window}`;

/** A code shown as `<placeId>.<signature>`. */
export function splitQrCode(
  code: string,
): { readonly placeId: string; readonly signature: string } | null {
  const match = /^([A-Za-z0-9]{1,64})\.([0-9a-f]{64})$/.exec(code);
  return match === null ? null : { placeId: match[1]!, signature: match[2]! };
}
