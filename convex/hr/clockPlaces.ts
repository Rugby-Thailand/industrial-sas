/** Where a site's staff may clock in, and what each punch must show. */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { HR_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { isIsoDate } from "../model/hr/calendar";
import {
  qrWindowEndsAt,
  validCoordinates,
  validRadius,
} from "../model/hr/clockPlace";
import { signAttachment } from "./attachments";
import { clockCodeKey, placeCode } from "./clockCode";
import {
  MAX_SITE_PLACES,
  clockSettingsOf,
  sitePlaces,
  worksElsewhere,
  type ClockPlace,
} from "./clockEvidence";
import { workRulesOn } from "./dayResults";
import {
  clockActiveStatus,
  clockPlaceMethod,
  clockPlaceType,
  selfieRule,
} from "./schema/clock";
import {
  diff,
  fail,
  hrCommand,
  linkedEmployee,
  orgClock,
  reviewAccess,
  reviewScope,
  siteOf,
  siteScope,
  type Employee,
} from "./shared";

const MAX_NAME = 120;

const placeView = (place: ClockPlace) => ({
  id: place._id,
  name: place.name,
  method: place.method,
  placeType: place.placeType,
  status: place.status,
  ...(place.latitude === undefined ? {} : { latitude: place.latitude }),
  ...(place.longitude === undefined ? {} : { longitude: place.longitude }),
  ...(place.radiusMeters === undefined
    ? {}
    : { radiusMeters: place.radiusMeters }),
  version: place.version,
});

/** One site's places and clock-in settings. */
export const list = queryWithOrg({
  args: { warehouseId: v.string() },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrClockPlaces" },
  handler: async (ctx, args) => {
    const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
    if (site === null) return { ok: false as const, code: "SITE_UNAVAILABLE" };
    const [places, settings] = await Promise.all([
      sitePlaces(ctx, site._id),
      clockSettingsOf(ctx, site._id),
    ]);
    return {
      ok: true as const,
      qrAvailable: clockCodeKey() !== null,
      settings: {
        placeRequired: settings?.placeRequired ?? false,
        selfie: settings?.selfie ?? ("OFF" as const),
        version: settings?.version ?? 0,
      },
      items: places.map(placeView),
    };
  },
});

/**
 * What the signed-in employee has to show at their next punch. `date` is the
 * working day it counts for: an approved day elsewhere needs no place.
 */
export const requirements = queryWithOrg({
  args: { clockRefresh: v.optional(v.number()), date: v.optional(v.string()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.selfAccess,
  target: { table: "hrClockSettings" },
  handler: async (ctx, args) => {
    const employee = await linkedEmployee(ctx);
    if (employee === null) return { ok: false as const, code: "HR_NOT_LINKED" };
    const clock = orgClock(ctx);
    if (clock === null)
      return { ok: false as const, code: "TIMEZONE_UNSUPPORTED" };
    const date =
      args.date !== undefined && isIsoDate(args.date) ? args.date : clock.today;
    const [places, settings, rules] = await Promise.all([
      sitePlaces(ctx, employee.warehouseId),
      clockSettingsOf(ctx, employee.warehouseId),
      workRulesOn(ctx, date),
    ]);
    return {
      ok: true as const,
      placeRequired:
        settings?.placeRequired === true &&
        !(await worksElsewhere(ctx, employee._id, date)),
      selfie: settings?.selfie ?? ("OFF" as const),
      mobileOnly: rules?.attendance.mobileOnly ?? false,
      places: places
        .filter((place) => place.status === "ACTIVE")
        .map(({ name, method, placeType }) => ({ name, method, placeType })),
    };
  },
});

/** A required place must exist, or nobody on the site could clock in. */
const wouldStrand = (
  places: readonly ClockPlace[],
  placeRequired: boolean,
  without?: string,
) =>
  placeRequired &&
  !places.some((place) => place.status === "ACTIVE" && place._id !== without);

export const savePlace = mutationWithOrg({
  args: {
    requestId: v.string(),
    warehouseId: v.id("warehouses"),
    placeId: v.optional(v.id("hrClockPlaces")),
    expectedVersion: v.number(),
    name: v.string(),
    method: clockPlaceMethod,
    placeType: clockPlaceType,
    status: clockActiveStatus,
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    radiusMeters: v.optional(v.number()),
    /** Stop every code this place showed before. */
    renewQr: v.optional(v.boolean()),
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrClockPlaces", id: (args) => args.placeId },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.clockPlace.save",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrClockPlaces",
      warehouseId: args.warehouseId,
      run: async () => {
        const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
        if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");
        const name = args.name.trim();
        if (name.length < 1 || name.length > MAX_NAME)
          return fail("PLACE_NAME_INVALID", "name");
        const gps = args.method === "GPS";
        const { latitude, longitude, radiusMeters } = args;
        if (
          gps &&
          (latitude === undefined ||
            longitude === undefined ||
            !validCoordinates({ latitude, longitude }))
        )
          return fail("PLACE_LOCATION_INVALID", "latitude");
        if (gps && (radiusMeters === undefined || !validRadius(radiusMeters)))
          return fail("PLACE_RADIUS_INVALID", "radiusMeters");
        const places = await sitePlaces(ctx, site._id);
        const before =
          args.placeId === undefined
            ? null
            : places.find((place) => place._id === args.placeId);
        if (before === undefined) return fail("NOT_FOUND", "placeId");
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("PLACE_STALE");
        // A place's method is part of what its old punches mean.
        if (before !== null && before.method !== args.method)
          return fail("PLACE_METHOD_FIXED", "method");
        const nameKey = name.toLocaleLowerCase("en");
        if (
          places.some(
            (place) => place.nameKey === nameKey && place._id !== before?._id,
          )
        )
          return fail("PLACE_NAME_TAKEN", "name");
        if (before === null && places.length >= MAX_SITE_PLACES)
          return fail("LIMIT_EXCEEDED");
        const settings = await clockSettingsOf(ctx, site._id);
        if (
          before !== null &&
          args.status === "INACTIVE" &&
          wouldStrand(places, settings?.placeRequired ?? false, before._id)
        )
          return fail("CLOCK_LAST_PLACE", "status");
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const fields = {
          name,
          nameKey,
          method: args.method,
          placeType: args.placeType,
          status: args.status,
          latitude: gps ? latitude : undefined,
          longitude: gps ? longitude : undefined,
          radiusMeters: gps ? radiusMeters : undefined,
          qrGeneration:
            (before?.qrGeneration ?? 1) + (args.renewQr && before ? 1 : 0),
          updatedAt: now,
          updatedByUserId: actor,
        };
        let id: string;
        if (before === null)
          id = await ctx.tenantDb.insert("hrClockPlaces", {
            warehouseId: site._id,
            ...fields,
            version: 1,
            createdAt: now,
            createdByUserId: actor,
          });
        else {
          id = before._id;
          await ctx.tenantDb.patch("hrClockPlaces", before._id, {
            ...fields,
            version: before.version + 1,
          });
        }
        const { updatedAt: _at, updatedByUserId: _by, ...shown } = fields;
        return {
          documentId: id,
          warehouseId: site._id,
          changes: diff(before as Record<string, unknown> | null, shown),
        };
      },
    }),
});

export const saveSettings = mutationWithOrg({
  args: {
    requestId: v.string(),
    warehouseId: v.id("warehouses"),
    expectedVersion: v.number(),
    placeRequired: v.boolean(),
    selfie: selfieRule,
  },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrClockSettings" },
  handler: async (ctx, args) =>
    hrCommand(ctx, {
      operation: "hr.clockSettings.save",
      requestId: args.requestId,
      payload: { ...args, requestId: undefined },
      table: "hrClockSettings",
      warehouseId: args.warehouseId,
      run: async () => {
        const site = await siteOf(ctx, await siteScope(ctx), args.warehouseId);
        if (site === null) return fail("SITE_UNAVAILABLE", "warehouseId");
        const before = await clockSettingsOf(ctx, site._id);
        if ((before?.version ?? 0) !== args.expectedVersion)
          return fail("CLOCK_SETTINGS_STALE");
        if (wouldStrand(await sitePlaces(ctx, site._id), args.placeRequired))
          return fail("CLOCK_NO_PLACE", "placeRequired");
        const now = Date.now();
        const actor = ctx.tenant.actor._id;
        const fields = {
          placeRequired: args.placeRequired,
          selfie: args.selfie,
        };
        const audit = { updatedAt: now, updatedByUserId: actor };
        let id: string;
        if (before === null)
          id = await ctx.tenantDb.insert("hrClockSettings", {
            warehouseId: site._id,
            ...fields,
            version: 1,
            createdAt: now,
            createdByUserId: actor,
            ...audit,
          });
        else {
          id = before._id;
          await ctx.tenantDb.patch("hrClockSettings", before._id, {
            ...fields,
            version: before.version + 1,
            ...audit,
          });
        }
        return {
          documentId: id,
          warehouseId: site._id,
          changes: diff(before as Record<string, unknown> | null, fields),
        };
      },
    }),
});

async function scopedPlace(
  ctx: TenantFunctionContext,
  placeId: string,
): Promise<ClockPlace | null> {
  const place = await ctx.tenantDb.get<ClockPlace>("hrClockPlaces", placeId);
  return place !== null &&
    (await siteOf(ctx, await siteScope(ctx), place.warehouseId)) !== null
    ? place
    : null;
}

/** The code a place's screen shows now; ask again at `refreshAt`. */
export const qrCode = queryWithOrg({
  args: { placeId: v.string(), clockRefresh: v.optional(v.number()) },
  returns: v.any(),
  permissionCode: HR_PERMISSION.rulesManage,
  target: { table: "hrClockPlaces" },
  handler: async (ctx, args) => {
    const place = await scopedPlace(ctx, args.placeId);
    if (place === null || place.method !== "QR" || place.status !== "ACTIVE")
      return { ok: false as const, code: "NOT_FOUND" };
    const key = clockCodeKey();
    const clock = orgClock(ctx);
    if (key === null || clock === null)
      return { ok: false as const, code: "CLOCK_QR_UNAVAILABLE" };
    return {
      ok: true as const,
      name: place.name,
      code: await placeCode(place, clock.now, key),
      refreshAt: qrWindowEndsAt(clock.now),
    };
  },
});

/** Open the photo of one punch; only who may review the employee can. */
export const viewSelfie = mutationWithOrg({
  args: { eventId: v.id("hrAttendanceEvents") },
  returns: v.any(),
  permissionCode: HR_PERMISSION.teamReview,
  target: { table: "hrAttendanceEvents", id: (args) => args.eventId },
  handler: async (ctx, args) => {
    const event = await ctx.tenantDb.get<Doc<"hrAttendanceEvents">>(
      "hrAttendanceEvents",
      args.eventId,
    );
    const employee =
      event === null
        ? null
        : await ctx.tenantDb.get<Employee>("hrEmployees", event.employeeId);
    if (
      event?.selfieId === undefined ||
      employee === null ||
      (await reviewAccess(ctx, await reviewScope(ctx), employee)) !== null
    )
      return fail("NOT_FOUND", "eventId");
    return await signAttachment(
      ctx,
      event.selfieId satisfies Id<"hrAttachments">,
      event._id,
      [event.selfieId],
    );
  },
});
