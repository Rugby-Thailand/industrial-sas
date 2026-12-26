/** What a clock-in or clock-out shows: a place, a scanned code, a photo. */

/** The server's `proof`; its text is part of what a repeated sending repeats. */
export interface ClockProof {
  readonly device?: "MOBILE" | "DESKTOP";
  readonly location?: {
    readonly latitude: number;
    readonly longitude: number;
    readonly accuracyMeters?: number;
  };
  readonly qrCode?: string;
  readonly selfieId?: string;
}

/** What the person's workplace asks for at the next tap. */
export interface ClockRules {
  readonly placeRequired: boolean;
  readonly selfie: "OFF" | "OPTIONAL" | "REQUIRED";
  readonly mobileOnly: boolean;
  readonly places: readonly {
    readonly name: string;
    readonly method: "GPS" | "QR";
  }[];
}

const isFinite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const KEYS = new Set(["device", "location", "qrCode", "selfieId"]);

/**
 * A proof kept for a repeated sending. It must come back exactly as it was
 * sent, so anything unexpected makes the whole record unusable.
 */
export function decodeClockProof(value: unknown): ClockProof | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some((key) => !KEYS.has(key))) return null;
  const { device, location, qrCode, selfieId } = row;
  if (device !== undefined && device !== "MOBILE" && device !== "DESKTOP")
    return null;
  if (
    [qrCode, selfieId].some(
      (text) =>
        text !== undefined && (typeof text !== "string" || text.length > 512),
    )
  )
    return null;
  let place: ClockProof["location"];
  if (location !== undefined) {
    if (typeof location !== "object" || location === null) return null;
    const { latitude, longitude, accuracyMeters } = location as Record<
      string,
      unknown
    >;
    if (
      !isFinite(latitude) ||
      !isFinite(longitude) ||
      (accuracyMeters !== undefined && !isFinite(accuracyMeters))
    )
      return null;
    place = {
      latitude,
      longitude,
      ...(accuracyMeters === undefined ? {} : { accuracyMeters }),
    };
  }
  return {
    ...(device === undefined ? {} : { device }),
    ...(place === undefined ? {} : { location: place }),
    ...(qrCode === undefined ? {} : { qrCode: qrCode as string }),
    ...(selfieId === undefined ? {} : { selfieId: selfieId as string }),
  };
}

/** A phone or tablet: something held in the hand and used with a finger. */
export const thisDevice = (): NonNullable<ClockProof["device"]> =>
  window.matchMedia?.("(pointer: coarse)").matches ? "MOBILE" : "DESKTOP";

export type NoPosition = "LOCATION_DENIED" | "LOCATION_NOT_FOUND";

/** Where the phone is now, asked for this one tap. */
export function findPosition(): Promise<
  NonNullable<ClockProof["location"]> | NoPosition
> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) {
      resolve("LOCATION_NOT_FOUND");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracyMeters: Math.ceil(coords.accuracy),
        }),
      (error) =>
        resolve(
          error.code === error.PERMISSION_DENIED
            ? "LOCATION_DENIED"
            : "LOCATION_NOT_FOUND",
        ),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 5_000 },
    );
  });
}
