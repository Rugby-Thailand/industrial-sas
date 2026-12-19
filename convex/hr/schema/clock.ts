import { defineTable } from "convex/server";
import { v } from "convex/values";
import { byOrg, tenantFields } from "../../lib/tenantTable";

export const clockMethod = v.union(
  v.literal("ONLINE"),
  v.literal("GPS"),
  v.literal("QR"),
  v.literal("FINGERPRINT"),
);
export const clockPlaceMethod = v.union(v.literal("GPS"), v.literal("QR"));
export const clockPlaceType = v.union(
  v.literal("OFFICE"),
  v.literal("FACTORY"),
  v.literal("CUSTOMER"),
  v.literal("OTHER"),
);
export const selfieRule = v.union(
  v.literal("OFF"),
  v.literal("OPTIONAL"),
  v.literal("REQUIRED"),
);
export const clockActiveStatus = v.union(
  v.literal("ACTIVE"),
  v.literal("INACTIVE"),
);
/** How a punch was made, kept on the original event. */
export const clockEvidenceFields = {
  method: v.optional(clockMethod),
  placeId: v.optional(v.id("hrClockPlaces")),
  /** Metres from the place's centre; the coordinates are not kept. */
  distanceMeters: v.optional(v.number()),
  selfieId: v.optional(v.id("hrAttachments")),
  deviceId: v.optional(v.id("hrClockDevices")),
};

const audit = {
  version: v.number(),
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};

export const hrClockTables = {
  /** One row per site; without it staff clock in from anywhere. */
  hrClockSettings: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      placeRequired: v.boolean(),
      selfie: selfieRule,
      ...audit,
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  hrClockPlaces: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      name: v.string(),
      nameKey: v.string(),
      method: clockPlaceMethod,
      placeType: clockPlaceType,
      status: clockActiveStatus,
      latitude: v.optional(v.number()),
      longitude: v.optional(v.number()),
      radiusMeters: v.optional(v.number()),
      /** Raised to stop every QR code shown before. */
      qrGeneration: v.number(),
      ...audit,
    }),
  ).index("by_orgId_warehouseId_nameKey", byOrg("warehouseId", "nameKey")),
  /** Fingerprint terminals known to the company; no vendor link exists. */
  hrClockDevices: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      name: v.string(),
      serial: v.string(),
      status: clockActiveStatus,
      lastImportAt: v.optional(v.number()),
      lastPunchAt: v.optional(v.number()),
      ...audit,
    }),
  )
    .index("by_orgId_serial", byOrg("serial"))
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  /** Which employee a device user number is. */
  hrDeviceEnrollments: defineTable(
    tenantFields({
      deviceId: v.id("hrClockDevices"),
      deviceUserCode: v.string(),
      employeeId: v.id("hrEmployees"),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  )
    .index(
      "by_orgId_deviceId_deviceUserCode",
      byOrg("deviceId", "deviceUserCode"),
    )
    .index("by_orgId_employeeId", byOrg("employeeId")),
  /** Every imported punch and what became of it; a refused row may be retried. */
  hrDevicePunches: defineTable(
    tenantFields({
      deviceId: v.id("hrClockDevices"),
      deviceUserCode: v.string(),
      occurredAt: v.number(),
      employeeId: v.optional(v.id("hrEmployees")),
      businessDate: v.optional(v.string()),
      outcome: v.union(
        v.literal("CLOCK_IN"),
        v.literal("CLOCK_OUT"),
        v.literal("REFUSED"),
      ),
      refusal: v.optional(v.string()),
      importedAt: v.number(),
      importedByUserId: v.id("users"),
    }),
  )
    .index(
      "by_orgId_deviceId_deviceUserCode_occurredAt",
      byOrg("deviceId", "deviceUserCode", "occurredAt"),
    )
    .index("by_orgId_deviceId_occurredAt", byOrg("deviceId", "occurredAt")),
};
