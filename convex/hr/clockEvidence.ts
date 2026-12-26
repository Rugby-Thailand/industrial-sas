/**
 * Whether a punch may be made here, now and this way. With no settings and
 * no work rules saved for the site, every punch passes as it always did.
 *
 * Location and device kind come from the employee's own phone: they stop
 * ordinary misuse, not somebody who alters the app.
 */
import { v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import {
  MAX_GPS_ACCURACY,
  distanceMeters,
  splitQrCode,
  validCoordinates,
} from "../model/hr/clockPlace";
import { attachmentRefusal } from "./attachments";
import { clockCodeKey, placeCodeValid } from "./clockCode";
import { workRulesOn } from "./dayResults";
import {
  fail,
  type AttendanceDay,
  type Employee,
  type Refusal,
} from "./shared";

/** Places one site may have; the catalogue is read whole. */
export const MAX_SITE_PLACES = 99;
export type ClockPlace = Doc<"hrClockPlaces">;

export const clockProof = v.object({
  device: v.optional(v.union(v.literal("MOBILE"), v.literal("DESKTOP"))),
  location: v.optional(
    v.object({
      latitude: v.number(),
      longitude: v.number(),
      accuracyMeters: v.optional(v.number()),
    }),
  ),
  /** The text of a scanned place code. */
  qrCode: v.optional(v.string()),
  selfieId: v.optional(v.id("hrAttachments")),
});
export type ClockProof = Infer<typeof clockProof>;
export type ClockEvidence = Pick<
  Doc<"hrAttendanceEvents">,
  "method" | "placeId" | "distanceMeters" | "selfieId" | "deviceId"
>;

export const clockSettingsOf = async (
  ctx: TenantFunctionContext,
  warehouseId: string,
) =>
  await ctx.tenantDb
    .byIndex<Doc<"hrClockSettings">>(
      "hrClockSettings",
      "by_orgId_warehouseId",
      [{ field: "warehouseId", value: warehouseId }],
    )
    .unique();

export const sitePlaces = async (
  ctx: TenantFunctionContext,
  warehouseId: string,
): Promise<readonly ClockPlace[]> =>
  await ctx.tenantDb
    .byIndex<ClockPlace>("hrClockPlaces", "by_orgId_warehouseId_nameKey", [
      { field: "warehouseId", value: warehouseId },
    ])
    .all(MAX_SITE_PLACES);

/** An approved day away from the workplace, requested or reviewed by HR. */
export async function worksElsewhere(
  ctx: TenantFunctionContext,
  employeeId: string,
  date: IsoDate,
): Promise<boolean> {
  const rows = await Promise.all(
    (["APPROVED", "CANCELLATION_REQUESTED"] as const).map((status) =>
      ctx.tenantDb
        .byIndex<Doc<"hrRequests">>(
          "hrRequests",
          "by_orgId_employeeId_kind_status_fromDate",
          [
            { field: "employeeId", value: employeeId },
            { field: "kind", value: "OFFSITE" },
            { field: "status", value: status },
          ],
          { field: "fromDate", upper: { value: date, inclusive: true } },
        )
        // Approved ranges never overlap, so the latest start decides.
        .take(2, "desc"),
    ),
  );
  return rows.flat().some((row) => row.toDate >= date);
}

async function provePlace(
  ctx: TenantFunctionContext,
  employee: Employee,
  proof: ClockProof,
  now: number,
): Promise<Refusal | ClockEvidence | null> {
  if (proof.qrCode !== undefined) {
    const code = splitQrCode(proof.qrCode);
    const key = clockCodeKey();
    if (key === null) return fail("CLOCK_QR_UNAVAILABLE", "qrCode");
    const place =
      code === null
        ? undefined
        : (await sitePlaces(ctx, employee.warehouseId)).find(
            (row) =>
              row._id === code.placeId &&
              row.method === "QR" &&
              row.status === "ACTIVE",
          );
    if (
      code === null ||
      place === undefined ||
      !(await placeCodeValid(place, code.signature, now, key))
    )
      return fail("CLOCK_QR_INVALID", "qrCode");
    return { method: "QR", placeId: place._id };
  }
  const { location } = proof;
  if (location === undefined) return null;
  if (!validCoordinates(location))
    return fail("CLOCK_LOCATION_INVALID", "location");
  if ((location.accuracyMeters ?? 0) > MAX_GPS_ACCURACY)
    return fail("CLOCK_LOCATION_INACCURATE", "location");
  const nearest = (await sitePlaces(ctx, employee.warehouseId))
    .flatMap((place) =>
      place.method === "GPS" &&
      place.status === "ACTIVE" &&
      place.latitude !== undefined &&
      place.longitude !== undefined &&
      place.radiusMeters !== undefined
        ? [
            {
              place,
              beyond:
                distanceMeters(location, {
                  latitude: place.latitude,
                  longitude: place.longitude,
                }) - place.radiusMeters,
            },
          ]
        : [],
    )
    .sort((a, b) => a.beyond - b.beyond)[0];
  if (nearest === undefined) return null;
  if (nearest.beyond > 0)
    return fail("CLOCK_OUTSIDE_PLACE", "location", nearest.place.name);
  return {
    method: "GPS",
    placeId: nearest.place._id,
    distanceMeters: nearest.beyond + nearest.place.radiusMeters!,
  };
}

export async function clockEvidence(
  ctx: TenantFunctionContext,
  employee: Employee,
  proof: ClockProof | undefined,
  punch: {
    readonly date: IsoDate;
    readonly day: AttendanceDay | null;
    readonly now: number;
  },
): Promise<Refusal | ClockEvidence> {
  const [rules, settings] = await Promise.all([
    workRulesOn(ctx, punch.date),
    clockSettingsOf(ctx, employee.warehouseId),
  ]);
  if (rules?.attendance.mobileOnly === true && proof?.device !== "MOBILE")
    return fail("CLOCK_MOBILE_ONLY", "device");
  const last = Math.max(punch.day?.clockInAt ?? 0, punch.day?.clockOutAt ?? 0);
  if (
    last > 0 &&
    punch.now - last < (rules?.attendance.repeatScanSeconds ?? 0) * 1000
  )
    return fail("CLOCK_REPEATED");
  if (settings === null && proof === undefined) return {};

  const required =
    settings?.placeRequired === true &&
    !(await worksElsewhere(ctx, employee._id, punch.date));
  const place = await provePlace(ctx, employee, proof ?? {}, punch.now);
  // Where no place is demanded, being away from one is not a problem; a
  // wrong code still is.
  const elsewhere = !required && proof?.qrCode === undefined;
  const refused = place !== null && "written" in place;
  if (refused && !elsewhere) return place;
  if (required && place === null) return fail("CLOCK_PLACE_REQUIRED");

  const selfie = settings?.selfie ?? "OFF";
  const selfieId = selfie === "OFF" ? undefined : proof?.selfieId;
  if (selfie === "REQUIRED" && selfieId === undefined)
    return fail("CLOCK_SELFIE_REQUIRED", "selfieId");
  if (selfieId !== undefined) {
    const unusable = await attachmentRefusal(ctx, [selfieId], "CLOCK_SELFIE");
    if (unusable) return unusable;
  }
  return {
    ...(place === null || "written" in place
      ? { method: "ONLINE" as const }
      : place),
    ...(selfieId === undefined ? {} : { selfieId }),
  };
}
