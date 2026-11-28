import { aiUsageTables } from "./aiUsage/schema";
import {
  customerLineGlobalTables,
  customerLineTables,
} from "./customerLine/schema";
import {
  customerAliasFields,
  customerFields,
  customerLinkSource,
} from "./customers/validators";
import { hrPolicyTables } from "./hr/schema/policy";
import { employeeOrgFields, hrOrgTables } from "./hr/schema/org";
import {
  employeeLifecycleFields,
  hrEmployeeProfileTables,
} from "./hr/schema/employeeProfile";
import { hrPayslipTables } from "./hr/schema/payslip";
import { hrAnnouncementTables } from "./hr/schema/announcements";
import { hrRosterTables, rosterProvenance } from "./hr/schema/roster";
import { defineSchema, defineTable } from "convex/server";
import type { DataModelFromSchemaDefinition } from "convex/server";
import { v } from "convex/values";

import { byOrg, tenantFields } from "./lib/tenantTable";
import {
  actorKind,
  auditOutcome,
  denialReason,
  deviceStatus,
  deviceType,
  idempotencyStatus,
  locale,
  locationType,
  masterDataStatus,
  membershipScopeMode,
  membershipStatus,
  organizationSettings,
  organizationStatus,
  permissionScope,
  roleStatus,
  sessionsAuditEventType,
  storageLayoutStatus,
  supportAccessMode,
  supportGrantStatus,
  userStatus,
  warehouseStatus,
} from "./lib/validators";

const batchFormat = v.union(
  v.literal("PALLET"),
  v.literal("BOX"),
  v.literal("OTHER"),
);
const batchPackage = v.object({
  fillPercent: v.optional(v.number()),
  quantity: v.optional(v.number()),
  lengthMm: v.optional(v.number()),
  widthMm: v.optional(v.number()),
  heightMm: v.optional(v.number()),
  weightKg: v.optional(v.number()),
  dimensionsChecked: v.boolean(),
});
const batchFields = {
  sameSize: v.optional(v.boolean()),
  simplePacking: v.optional(v.boolean()),
  warehouseId: v.id("warehouses"),
  productId: v.id("finishedGoodsProducts"),
  revision: v.number(),
  status: v.union(v.literal("DRAFT"), v.literal("CREATED")),
  totalQuantity: v.optional(v.number()),
  storageFormat: batchFormat,
  lot: v.optional(v.string()),
  splitMode: v.optional(
    v.union(v.literal("CAPACITY"), v.literal("EQUAL"), v.literal("MANUAL")),
  ),
  capacity: v.optional(v.number()),
  unitCount: v.optional(v.number()),
  packages: v.array(batchPackage),
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};

const placementFields = {
  warehouseId: v.id("warehouses"),
  palletId: v.id("finishedGoodsPallets"),
  buildingId: v.id("storageBuildings"),
  floorId: v.id("storageFloors"),
  zoneId: v.id("storageZones"),
  locationId: v.id("locations"),
  supportPositionId: v.optional(v.id("storagePositions")),
  positionCode: v.string(),
  qrValue: v.string(),
  status: v.union(
    v.literal("RESERVED"),
    v.literal("STORED"),
    v.literal("RELEASED"),
  ),
  verifiedAt: v.optional(v.number()),
  verifiedByUserId: v.optional(v.id("users")),
  verificationMethod: v.optional(
    v.union(v.literal("SCAN"), v.literal("MANUAL")),
  ),
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};

const geometricPlacementFields = {
  ...placementFields,
  mode: v.optional(v.literal("GEOMETRIC")),
  supportPalletId: v.optional(v.id("finishedGoodsPallets")),
  xMm: v.number(),
  yMm: v.number(),
  zMm: v.number(),
  widthMm: v.number(),
  depthMm: v.number(),
  heightMm: v.number(),
  rotation: v.union(v.literal(0), v.literal(90)),
};
const locationOnlyPlacementFields = {
  ...placementFields,
  mode: v.literal("LOCATION_ONLY"),
  assignmentId: v.id("finishedGoodsScanAssignments"),
  sequence: v.number(),
  supportPalletId: v.optional(v.null()),
};
/** An exact copy of a held placement document, system fields included. */
const placementCopy = (
  fields: typeof geometricPlacementFields | typeof locationOnlyPlacementFields,
) =>
  v.object({
    _id: v.id("finishedGoodsPlacements"),
    _creationTime: v.number(),
    ...tenantFields(fields),
  });
/**
 * A held placement as derived occupancy stores it (version 2): the fields
 * readers use. The zone, and the warehouse and building unless they differ
 * from the zone's, come from the entries row.
 */
const heldEntryFields = {
  _id: v.id("finishedGoodsPlacements"),
  _creationTime: v.number(),
  warehouseId: v.optional(v.id("warehouses")),
  buildingId: v.optional(v.id("storageBuildings")),
  palletId: v.id("finishedGoodsPallets"),
  status: placementFields.status,
  positionCode: v.string(),
  updatedAt: v.number(),
  supportPositionId: v.optional(v.id("storagePositions")),
};
const heldEntry = v.union(
  v.object({
    ...heldEntryFields,
    mode: v.optional(v.literal("GEOMETRIC")),
    supportPalletId: v.optional(v.id("finishedGoodsPallets")),
    xMm: v.number(),
    yMm: v.number(),
    zMm: v.number(),
    widthMm: v.number(),
    depthMm: v.number(),
    heightMm: v.number(),
    rotation: v.union(v.literal(0), v.literal(90)),
  }),
  v.object({
    ...heldEntryFields,
    mode: v.literal("LOCATION_ONLY"),
    assignmentId: v.id("finishedGoodsScanAssignments"),
    sequence: v.number(),
    supportPalletId: v.optional(v.null()),
  }),
);
const palletStatus = v.union(
  v.literal("AWAITING_MEASUREMENT"),
  v.literal("AWAITING_PLACEMENT"),
  v.literal("RESERVED"),
  v.literal("STORED"),
);

const hrSchedule = v.object({
  workDays: v.array(v.number()),
  startTime: v.string(),
  endTime: v.string(),
  endsNextDay: v.boolean(),
  breakMinutes: v.number(),
});
/** The plan used for one business date, captured so later edits cannot rewrite it. */
const hrPlan = v.object({
  kind: v.union(v.literal("SCHEDULED"), v.literal("NONWORKING")),
  startAt: v.optional(v.number()),
  endAt: v.optional(v.number()),
  startTime: v.optional(v.string()),
  endTime: v.optional(v.string()),
  endsNextDay: v.optional(v.boolean()),
  breakMinutes: v.number(),
  reason: v.optional(
    v.union(
      v.literal("HOLIDAY"),
      v.literal("UNSCHEDULED"),
      v.literal("NO_SCHEDULE"),
      v.literal("OFF"),
    ),
  ),
  holidayName: v.optional(v.string()),
  /** The dated roster assignment this plan was captured from, if any. */
  roster: v.optional(rosterProvenance),
});
const hrDisposition = v.union(
  v.literal("WORKED"),
  v.literal("ABSENT"),
  v.literal("LEAVE"),
  v.literal("NONWORKING"),
);

const schema = defineSchema({
  ...hrPolicyTables,
  ...hrOrgTables,
  ...hrEmployeeProfileTables,
  ...hrPayslipTables,
  ...hrAnnouncementTables,
  ...hrRosterTables,
  ...aiUsageTables,
  ...customerLineTables,
  ...customerLineGlobalTables,
  hrEmployees: defineTable(
    tenantFields({
      ...employeeOrgFields,
      ...employeeLifecycleFields,
      warehouseId: v.id("warehouses"),
      code: v.string(),
      displayName: v.string(),
      userId: v.optional(v.id("users")),
      /** Current and former account identities may never review this employee. */
      reviewExcludedUserIds: v.optional(v.array(v.id("users"))),
      /** Reviewers cannot subsequently turn a reviewed record into their own. */
      reviewerUserIds: v.optional(v.array(v.id("users"))),
      supervisorUserId: v.optional(v.id("users")),
      employmentStartDate: v.string(),
      employmentEndDate: v.optional(v.string()),
      status: v.union(v.literal("ACTIVE"), v.literal("INACTIVE")),
      schedule: v.optional(hrSchedule),
      version: v.number(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_code", byOrg("code"))
    .index("by_orgId_userId", byOrg("userId"))
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    .index("by_orgId_supervisorUserId", byOrg("supervisorUserId")),
  hrShortcutPreferences: defineTable(
    tenantFields({
      userId: v.id("users"),
      shortcuts: v.array(v.object({ key: v.string(), visible: v.boolean() })),
      version: v.number(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  ).index("by_orgId_userId", byOrg("userId")),
  /** Per member and organization: the ordered Home quick-menu pins. */
  homeQuickMenuPreferences: defineTable(
    tenantFields({
      userId: v.id("users"),
      pinnedKeys: v.array(v.string()),
      version: v.number(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  ).index("by_orgId_userId", byOrg("userId")),
  hrHolidays: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      date: v.string(),
      name: v.string(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  ).index("by_orgId_warehouseId_date", byOrg("warehouseId", "date")),
  hrAttendanceDays: defineTable(
    tenantFields({
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      plan: hrPlan,
      clockInAt: v.optional(v.number()),
      clockOutAt: v.optional(v.number()),
      /** Clocked in, not clocked out and not yet resolved by a decision. */
      open: v.boolean(),
      revision: v.number(),
      pendingCorrectionId: v.optional(v.id("hrCorrectionRequests")),
      approvedLeaveRequestId: v.optional(v.id("hrLeaveRequests")),
      /** Earlier certifications replaced by a later decision; never pruned. */
      certificationHistory: v.optional(
        v.array(
          v.object({
            disposition: hrDisposition,
            startAt: v.optional(v.number()),
            endAt: v.optional(v.number()),
            reason: v.string(),
            decidedByUserId: v.id("users"),
            decidedAt: v.number(),
          }),
        ),
      ),
      certification: v.optional(
        v.object({
          disposition: hrDisposition,
          startAt: v.optional(v.number()),
          endAt: v.optional(v.number()),
          revision: v.number(),
          reason: v.string(),
          decidedByUserId: v.id("users"),
          decidedAt: v.number(),
          correctionId: v.optional(v.id("hrCorrectionRequests")),
        }),
      ),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  )
    .index(
      "by_orgId_employeeId_businessDate",
      byOrg("employeeId", "businessDate"),
    )
    .index(
      "by_orgId_warehouseId_businessDate",
      byOrg("warehouseId", "businessDate"),
    )
    .index("by_orgId_employeeId_open", byOrg("employeeId", "open")),
  /** Original clock events; never edited or deleted. */
  hrAttendanceEvents: defineTable(
    tenantFields({
      dayId: v.id("hrAttendanceDays"),
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      kind: v.union(v.literal("CLOCK_IN"), v.literal("CLOCK_OUT")),
      occurredAt: v.number(),
      actorUserId: v.id("users"),
      requestId: v.string(),
      source: v.literal("ONLINE_SELF"),
    }),
  ).index("by_orgId_dayId", byOrg("dayId")),
  hrCorrectionRequests: defineTable(
    tenantFields({
      dayId: v.id("hrAttendanceDays"),
      employeeId: v.id("hrEmployees"),
      warehouseId: v.id("warehouses"),
      businessDate: v.string(),
      status: v.union(
        v.literal("PENDING"),
        v.literal("CERTIFIED"),
        v.literal("RETURNED"),
      ),
      proposedStartAt: v.number(),
      proposedEndAt: v.number(),
      reason: v.string(),
      baseRevision: v.number(),
      version: v.number(),
      submittedByUserId: v.id("users"),
      submittedAt: v.number(),
      decidedByUserId: v.optional(v.id("users")),
      decidedAt: v.optional(v.number()),
      decisionReason: v.optional(v.string()),
      history: v.array(
        v.object({
          action: v.union(
            v.literal("SUBMITTED"),
            v.literal("CERTIFIED"),
            v.literal("RETURNED"),
          ),
          actorUserId: v.id("users"),
          at: v.number(),
          reason: v.optional(v.string()),
          proposedStartAt: v.optional(v.number()),
          proposedEndAt: v.optional(v.number()),
        }),
      ),
    }),
  )
    .index("by_orgId_dayId", byOrg("dayId"))
    .index("by_orgId_dayId_submittedAt", byOrg("dayId", "submittedAt"))
    .index(
      "by_orgId_employeeId_businessDate",
      byOrg("employeeId", "businessDate"),
    )
    .index(
      "by_orgId_employeeId_status_businessDate",
      byOrg("employeeId", "status", "businessDate"),
    )
    // Reviewer counts of pending requests across the organization.
    .index("by_orgId_status_submittedAt", byOrg("status", "submittedAt"))
    // Today's counts read the exact business-date ranges Approvals opens.
    .index("by_orgId_status_businessDate", byOrg("status", "businessDate")),
  /** One period identity per site range; versions record each close. */
  hrPeriods: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      startDate: v.string(),
      endDate: v.string(),
      /**
       * CLOSING: a staged close is building, awaiting publication or being
       * discarded. Attendance, correction, leave, holiday and employee writes
       * that could change the period are refused exactly as when CLOSED.
       */
      status: v.union(
        v.literal("DRAFT"),
        v.literal("CLOSING"),
        v.literal("CLOSED"),
      ),
      /** The version number the current draft will close as. */
      draftVersion: v.number(),
      latestClosedVersion: v.number(),
      revisionReason: v.optional(v.string()),
      /** The unpublished version a CLOSING period is building. */
      closingVersionId: v.optional(v.id("hrPeriodVersions")),
      /** Why the last staged close was discarded, for the next attempt. */
      closeFailure: v.optional(
        v.object({
          code: v.string(),
          employeeId: v.optional(v.id("hrEmployees")),
          businessDate: v.optional(v.string()),
          at: v.number(),
        }),
      ),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_warehouseId_startDate", byOrg("warehouseId", "startDate"))
    // Covering-date locks and overlap checks read only periods ending on or
    // after a date; no start/length/overlap invariant is assumed.
    .index("by_orgId_warehouseId_endDate", byOrg("warehouseId", "endDate"))
    // A site's in-progress close, for roster writes that must wait for it.
    .index("by_orgId_warehouseId_status", byOrg("warehouseId", "status"))
    // Newest-first period registry across sites (paged HR list).
    .index("by_orgId_startDate", byOrg("startDate")),
  /**
   * Persisted per-actor counters for rate-limited actions (AI Search). One
   * row per (actor, key); the window resets in place, so it never grows.
   */
  actionQuotas: defineTable(
    tenantFields({
      actorUserId: v.id("users"),
      key: v.string(),
      windowStart: v.number(),
      count: v.number(),
    }),
  ).index("by_orgId_actorUserId_key", byOrg("actorUserId", "key")),
  hrPeriodVersions: defineTable(
    tenantFields({
      periodId: v.id("hrPeriods"),
      warehouseId: v.id("warehouses"),
      version: v.number(),
      startDate: v.string(),
      endDate: v.string(),
      timezone: v.string(),
      siteCode: v.string(),
      siteName: v.string(),
      revisionReason: v.optional(v.string()),
      fingerprint: v.string(),
      totals: v.object({
        employees: v.number(),
        days: v.number(),
        workedMinutes: v.number(),
        outsideShiftMinutes: v.number(),
        absentDays: v.number(),
        leaveDays: v.number(),
        nonworkingDays: v.number(),
      }),
      closedByUserId: v.id("users"),
      closedAt: v.number(),
      /**
       * Present only while a staged close builds this version; every reader
       * of published history ignores it. While building, `totals` and
       * `fingerprint` hold the running totals and fingerprint chain.
       */
      build: v.optional(
        v.object({
          state: v.union(
            v.literal("BUILDING"),
            v.literal("READY"),
            v.literal("CANCELLING"),
          ),
          /** Advances on every applied chunk; a stale step is a no-op. */
          step: v.number(),
          /** Consistent snapshot time and zone every chunk evaluates with. */
          snapshotAt: v.number(),
          offsetMinutes: v.number(),
          /** Code of the last processed employee (index order). */
          cursor: v.optional(v.string()),
          /** The reviewer's complete-preview fingerprint: publish on match. */
          expectedFingerprint: v.optional(v.string()),
          failure: v.optional(
            v.object({
              code: v.string(),
              employeeId: v.optional(v.id("hrEmployees")),
              businessDate: v.optional(v.string()),
            }),
          ),
        }),
      ),
    }),
  )
    .index("by_orgId_periodId_version", byOrg("periodId", "version"))
    .index("by_orgId_closedAt", byOrg("closedAt")),
  /** Frozen output of one closed version. */
  hrPeriodRows: defineTable(
    tenantFields({
      versionId: v.id("hrPeriodVersions"),
      employeeId: v.id("hrEmployees"),
      employeeCode: v.string(),
      employeeName: v.string(),
      businessDate: v.string(),
      plan: hrPlan,
      originalStartAt: v.optional(v.number()),
      originalEndAt: v.optional(v.number()),
      originalCaptured: v.optional(v.boolean()),
      actualStartAt: v.optional(v.number()),
      actualEndAt: v.optional(v.number()),
      workedMinutes: v.number(),
      outsideShiftMinutes: v.number(),
      disposition: hrDisposition,
      correctionReason: v.optional(v.string()),
    }),
  )
    .index("by_orgId_versionId", byOrg("versionId"))
    .index(
      "by_orgId_employeeId_businessDate",
      byOrg("employeeId", "businessDate"),
    )
    .index("by_orgId_versionId_employeeId", byOrg("versionId", "employeeId"))
    .index(
      "by_orgId_versionId_employeeId_businessDate",
      byOrg("versionId", "employeeId", "businessDate"),
    )
    // Frozen rows in export order, read a bounded page at a time.
    .index(
      "by_orgId_versionId_employeeCode_businessDate",
      byOrg("versionId", "employeeCode", "businessDate"),
    ),
  finishedGoodsUnitContributions: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      palletId: v.id("finishedGoodsPallets"),
      productId: v.id("finishedGoodsProducts"),
      count: v.number(),
      quantityMinor: v.number(),
      format: v.union(
        v.literal("PALLET"),
        v.literal("BOX"),
        v.literal("OTHER"),
        v.literal("INHERITED"),
      ),
      stored: v.number(),
      awaitingMeasurement: v.number(),
      awaitingStorage: v.number(),
      moving: v.number(),
    }),
  ).index("by_orgId_palletId", byOrg("palletId")),
  storageCatalogueSignals: defineTable(
    tenantFields({ warehouseId: v.id("warehouses"), generation: v.number() }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  finishedGoodsSummaryReadiness: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      version: v.number(),
      ready: v.boolean(),
      cursor: v.optional(v.string()),
      generation: v.optional(v.number()),
      continuationKey: v.optional(v.string()),
      /** WAREHOUSE_TOTALS_VERSION once finishedGoodsWarehouseTotals is built. */
      totalsVersion: v.optional(v.number()),
      /** The legacy generation when totals were built (rollback guard). */
      totalsGeneration: v.optional(v.number()),
      /** When a build refused (too many products); the sweep retries daily. */
      totalsRefusedAt: v.optional(v.number()),
      /**
       * A resumable totals build. Products are counted in creation order;
       * writes apply deltas only to products already counted (lib/warehouseTotals).
       */
      totalsBuild: v.optional(
        v.object({
          runId: v.string(),
          startedAt: v.number(),
          /** Creation time of the last counted product; absent: none yet. */
          after: v.optional(v.number()),
          /** Counted products created exactly at `after`. */
          afterIds: v.array(v.id("finishedGoodsProducts")),
          /** Invalidated, or a write could not tell whether it was counted. */
          poisoned: v.optional(v.boolean()),
          /** The legacy writer generation when the build started. */
          generation: v.optional(v.number()),
        }),
      ),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  /** Exact catalogue totals, sharded by product (lib/warehouseTotals). */
  finishedGoodsWarehouseTotals: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      shard: v.number(),
      products: v.number(),
      awaitingMeasurement: v.number(),
      awaitingStorage: v.number(),
      stored: v.number(),
      moving: v.number(),
      units: v.array(v.object({ unit: v.string(), count: v.number() })),
    }),
  ).index("by_orgId_warehouseId_shard", byOrg("warehouseId", "shard")),
  /**
   * Sharded change counter for finished-goods writes: each write increments
   * one random shard, readers sum them. Any committed write changes the sum
   * (a late commit included), while concurrent writers rarely share a shard.
   */
  finishedGoodsChangeShards: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      shard: v.number(),
      count: v.number(),
    }),
  ).index("by_orgId_warehouseId_shard", byOrg("warehouseId", "shard")),
  finishedGoodsProductSummaries: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      productId: v.id("finishedGoodsProducts"),
      count: v.number(),
      quantityMinor: v.number(),
      formatCounts: v.object({
        PALLET: v.number(),
        BOX: v.number(),
        OTHER: v.number(),
        INHERITED: v.number(),
      }),
      stored: v.number(),
      awaitingMeasurement: v.number(),
      awaitingStorage: v.number(),
      moving: v.number(),
      version: v.number(),
    }),
  )
    .index("by_orgId_productId", byOrg("productId"))
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  finishedGoodsBatches: defineTable(tenantFields(batchFields))
    .index("by_orgId_productId", byOrg("productId"))
    .index(
      "by_orgId_warehouseId_productId_updatedAt",
      byOrg("warehouseId", "productId", "updatedAt"),
    )
    .index(
      "by_orgId_warehouseId_productId_status_updatedAt",
      byOrg("warehouseId", "productId", "status", "updatedAt"),
    ),
  finishedGoodsBatchRevisions: defineTable(
    tenantFields({
      ...batchFields,
      batchId: v.id("finishedGoodsBatches"),
      requestId: v.string(),
      palletIds: v.array(v.id("finishedGoodsPallets")),
      // Additive provenance for a batch-level same-size measurement (UX-148):
      // the verified default and exactly which current units received it.
      measurementDefault: v.optional(
        v.object({
          lengthMm: v.number(),
          widthMm: v.number(),
          heightMm: v.number(),
          weightKg: v.optional(v.number()),
          appliedUnitIds: v.array(v.id("finishedGoodsPallets")),
          skipped: v.array(
            v.object({
              unitId: v.id("finishedGoodsPallets"),
              reason: v.string(),
            }),
          ),
        }),
      ),
      // Additive provenance for a single-unit in-place correction (UX-148, v1):
      // the replaced values stay recorded with the new verified measurement.
      measurementOverride: v.optional(
        v.object({
          version: v.literal(1),
          unitId: v.id("finishedGoodsPallets"),
          lengthMm: v.number(),
          widthMm: v.number(),
          heightMm: v.number(),
          weightKg: v.optional(v.number()),
          previous: v.object({
            lengthMm: v.optional(v.number()),
            widthMm: v.optional(v.number()),
            heightMm: v.optional(v.number()),
            weightKg: v.optional(v.number()),
            measurementBatchRevision: v.optional(v.number()),
          }),
        }),
      ),
    }),
  ).index("by_orgId_batchId_revision", byOrg("batchId", "revision")),
  organizations: defineTable({
    clerkOrganizationId: v.string(),

    name: v.string(),
    status: organizationStatus,

    clerkLastEventId: v.optional(v.string()),
    /** Object clock, or a retained conservative legacy delivery-clock floor. */
    clerkLastEventAt: v.optional(v.number()),
    /** Signed Clerk event clock; absent on legacy delivery-clock records. */
    clerkLastEventTimestamp: v.optional(v.number()),

    settings: organizationSettings,
  })
    // The only supported way to resolve a tenant from a webhook or token claim.
    // Without this index, provisioning replay would scan every tenant (§5 Q2).
    .index("by_clerkOrganizationId", ["clerkOrganizationId"])
    .index("by_status", ["status"]),
  users: defineTable({
    clerkUserId: v.string(),

    displayName: v.string(),
    status: userStatus,

    clerkLastEventId: v.optional(v.string()),
    /** Object clock, or a retained conservative legacy delivery-clock floor. */
    clerkLastEventAt: v.optional(v.number()),
    /** Signed Clerk event clock; absent on legacy delivery-clock records. */
    clerkLastEventTimestamp: v.optional(v.number()),

    preferredLocale: v.optional(locale),
  })
    // Resolving the actor from a verified Clerk token happens on every request,
    // so it must be a single indexed lookup.
    .index("by_clerkUserId", ["clerkUserId"]),
  permissions: defineTable({
    code: v.string(),
    scope: permissionScope,

    requiresStepUp: v.boolean(),

    requiresMakerChecker: v.boolean(),

    requiresThreshold: v.boolean(),
  })
    // Permission checks resolve by code, never by document ID, because the code
    // is the stable identifier that functions, tests, and audit rows cite.
    .index("by_code", ["code"])
    .index("by_scope_code", ["scope", "code"]),
  warehouses: defineTable(
    tenantFields({
      // Retain optional metadata already stored by production deployments.
      version: v.optional(v.number()),
      updatedAt: v.optional(v.number()),
      updatedByUserId: v.optional(v.id("users")),
      code: v.string(),
      name: v.string(),
      status: warehouseStatus,
    }),
  )
    .index("by_orgId_code", byOrg("code"))
    .index("by_orgId_status_code", byOrg("status", "code")),
  customers: defineTable(
    tenantFields({
      ...customerFields,
      // Decimal length followed by digits sorts sequence codes numerically.
      codeSequenceKey: v.optional(v.string()),
      // Derived newline-joined normalized aliases for zero-extra-read search.
      aliasSearchText: v.optional(v.string()),
    }),
  )
    .index("by_orgId_code", byOrg("code"))
    .index("by_orgId_status_normalizedName", byOrg("status", "normalizedName"))
    .index("by_orgId_normalizedName", byOrg("normalizedName"))
    .index("by_orgId_codeSequenceKey", byOrg("codeSequenceKey")),
  customerCatalogueSignals: defineTable(
    tenantFields({ generation: v.number() }),
  ).index("by_orgId", byOrg()),
  customerAliases: defineTable(tenantFields(customerAliasFields))
    .index("by_orgId_normalizedAlias", byOrg("normalizedAlias"))
    .index(
      "by_orgId_customerId_normalizedAlias",
      byOrg("customerId", "normalizedAlias"),
    ),
  customerWarehouseActivity: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      customerId: v.id("customers"),
      linkedProductCount: v.number(),
      latestJobScanId: v.optional(v.id("finishedGoodsJobScans")),
      latestJobFactoryOrder: v.optional(v.string()),
      latestJobCreatedAt: v.optional(v.number()),
    }),
  )
    .index(
      "by_orgId_customerId_warehouseId",
      byOrg("customerId", "warehouseId"),
    )
    .index(
      "by_orgId_warehouseId_customerId",
      byOrg("warehouseId", "customerId"),
    ),
  memberships: defineTable(
    tenantFields({
      accessRevision: v.optional(v.number()),
      userId: v.id("users"),

      clerkMembershipId: v.string(),
      status: membershipStatus,

      clerkLastEventId: v.optional(v.string()),
      /** Object clock, or a retained conservative legacy delivery-clock floor. */
      clerkLastEventAt: v.optional(v.number()),
      /** Signed Clerk event clock; absent on legacy delivery-clock records. */
      clerkLastEventTimestamp: v.optional(v.number()),
      scopeMode: membershipScopeMode,

      effectiveFrom: v.number(),
      effectiveTo: v.optional(v.number()),
    }),
  )
    // Actor resolution: given the active organization and the mirrored user,
    // find the membership. Bounded, and the pair is unique by contract.
    .index("by_orgId_userId", byOrg("userId"))
    // Idempotent webhook application resolves the organization from the payload
    // first, then the membership within it (`INV-0001-04`).
    .index("by_orgId_clerkMembershipId", byOrg("clerkMembershipId"))
    .index("by_orgId_status_userId", byOrg("status", "userId"))
    // People: org-wide HR administrators found by scope, not by every grant.
    .index("by_orgId_status_scopeMode", byOrg("status", "scopeMode")),
  membershipRoles: defineTable(
    tenantFields({
      membershipId: v.id("memberships"),
      roleId: v.id("roles"),
      grantedAt: v.number(),

      grantedByUserId: v.optional(v.id("users")),
    }),
  )
    // Prefix-serves "roles of this membership" and exact-serves the uniqueness
    // check for the triple.
    .index("by_orgId_membershipId_roleId", byOrg("membershipId", "roleId"))
    // "Which memberships hold this role" — needed before a role is archived.
    .index("by_orgId_roleId", byOrg("roleId")),
  membershipWarehouses: defineTable(
    tenantFields({
      membershipId: v.id("memberships"),
      warehouseId: v.id("warehouses"),
    }),
  )
    .index(
      "by_orgId_membershipId_warehouseId",
      byOrg("membershipId", "warehouseId"),
    )
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  roles: defineTable(
    tenantFields({
      key: v.string(),

      name: v.string(),
      description: v.optional(v.string()),
      status: roleStatus,
      seeded: v.boolean(),
    }),
  )
    .index("by_orgId_key", byOrg("key"))
    .index("by_orgId_status_key", byOrg("status", "key")),
  rolePermissions: defineTable(
    tenantFields({
      roleId: v.id("roles"),
      permissionCode: v.string(),
    }),
  )
    .index("by_orgId_roleId_permissionCode", byOrg("roleId", "permissionCode"))
    // "Who can do X in this tenant" — an administration and audit question.
    .index("by_orgId_permissionCode", byOrg("permissionCode")),
  entitlements: defineTable(
    tenantFields({
      key: v.string(),
      enabled: v.boolean(),

      limit: v.optional(v.number()),

      note: v.optional(v.string()),
    }),
  ).index("by_orgId_key", byOrg("key")),
  auditEvents: defineTable(
    tenantFields({
      occurredAt: v.number(),
      actorKind,

      actorUserId: v.optional(v.id("users")),

      actorPlatformRef: v.optional(v.string()),

      action: v.string(),

      permissionCode: v.optional(v.string()),
      /** Target table name; a string, because targets span every table. */
      entityTable: v.string(),

      entityId: v.optional(v.string()),

      warehouseId: v.optional(v.id("warehouses")),
      outcome: auditOutcome,

      denialReason: v.optional(denialReason),

      requestId: v.string(),
      deviceId: v.optional(v.id("devices")),

      supportGrantId: v.optional(v.id("supportGrants")),

      changes: v.optional(
        v.array(
          v.object({
            field: v.string(),
            from: v.optional(v.string()),
            to: v.optional(v.string()),
          }),
        ),
      ),
    }),
  )
    .index("by_orgId_occurredAt", byOrg("occurredAt"))
    .index(
      "by_orgId_entityTable_entityId_occurredAt",
      byOrg("entityTable", "entityId", "occurredAt"),
    )
    .index(
      "by_orgId_actorUserId_occurredAt",
      byOrg("actorUserId", "occurredAt"),
    )
    .index("by_orgId_requestId", byOrg("requestId"))
    // The tenant's own view of support access under an enabled grant
    // (`INV-0006-09`).
    .index(
      "by_orgId_supportGrantId_occurredAt",
      byOrg("supportGrantId", "occurredAt"),
    ),
  idempotencyRecords: defineTable(
    tenantFields({
      operation: v.string(),

      requestId: v.string(),
      status: idempotencyStatus,

      requestHash: v.string(),

      resultRef: v.optional(v.string()),

      resultHash: v.optional(v.string()),
      actorUserId: v.optional(v.id("users")),
      deviceId: v.optional(v.id("devices")),
      firstSeenAt: v.number(),
      completedAt: v.optional(v.number()),

      expiresAt: v.number(),
    }),
  )
    .index("by_orgId_operation_requestId", byOrg("operation", "requestId"))
    .index("by_orgId_expiresAt", byOrg("expiresAt")),
  devices: defineTable(
    tenantFields({
      label: v.string(),
      deviceType,
      status: deviceStatus,

      warehouseId: v.optional(v.id("warehouses")),

      installationId: v.optional(v.string()),
      lastSeenAt: v.optional(v.number()),

      registeredByUserId: v.optional(v.id("users")),

      retiredAt: v.optional(v.number()),
      retiredByUserId: v.optional(v.id("users")),
    }),
  )
    .index("by_orgId_installationId", byOrg("installationId"))
    .index("by_orgId_label", byOrg("label"))
    .index("by_orgId_status_label", byOrg("status", "label"))
    .index("by_orgId_warehouseId_status", byOrg("warehouseId", "status")),
  sessionsAudit: defineTable(
    tenantFields({
      userId: v.id("users"),
      eventType: sessionsAuditEventType,
      occurredAt: v.number(),
      /** Opaque Clerk session reference for correlation. Cannot authenticate. */
      clerkSessionId: v.optional(v.string()),
      deviceId: v.optional(v.id("devices")),
      requestId: v.optional(v.string()),

      reverifiedAt: v.optional(v.number()),
      outcome: auditOutcome,
    }),
  )
    .index("by_orgId_occurredAt", byOrg("occurredAt"))
    .index("by_orgId_userId_occurredAt", byOrg("userId", "occurredAt"))
    .index("by_orgId_clerkSessionId", byOrg("clerkSessionId"))
    .index("by_orgId_deviceId_occurredAt", byOrg("deviceId", "occurredAt")),
  supportGrants: defineTable(
    tenantFields({
      status: supportGrantStatus,
      accessMode: supportAccessMode,

      reason: v.string(),

      ticketRef: v.string(),

      requestedBy: v.string(),
      requestedAt: v.number(),

      firstApprovalBy: v.optional(v.string()),
      firstApprovalAt: v.optional(v.number()),

      secondApprovalBy: v.optional(v.string()),
      secondApprovalAt: v.optional(v.number()),

      tenantApprovalByUserId: v.optional(v.id("users")),
      tenantApprovalAt: v.optional(v.number()),

      expiresAt: v.number(),
      revokedAt: v.optional(v.number()),
      revokedBy: v.optional(v.string()),
      rejectedAt: v.optional(v.number()),
      rejectedReason: v.optional(v.string()),
    }),
  )
    // Expiry sweep and "is there an active grant right now" both read this.
    .index("by_orgId_status_expiresAt", byOrg("status", "expiresAt"))
    // Ticket history: every grant raised against one ticket, bounded. A lookup
    // index, not a uniqueness index — see `ticketRef` above.
    .index("by_orgId_ticketRef", byOrg("ticketRef"))
    .index("by_orgId_expiresAt", byOrg("expiresAt")),
  locations: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),

      code: v.string(),
      locationType,
      label: v.optional(v.string()),
      buildingId: v.optional(v.id("storageBuildings")),
      floorId: v.optional(v.id("storageFloors")),
      version: v.optional(v.number()),
      createdAt: v.optional(v.number()),
      createdByUserId: v.optional(v.id("users")),
      updatedAt: v.optional(v.number()),
      updatedByUserId: v.optional(v.id("users")),
      status: masterDataStatus,
    }),
  )
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    .index("by_orgId_floorId", byOrg("floorId"))
    .index(
      "by_orgId_buildingId_status_locationType_code",
      byOrg("buildingId", "status", "locationType", "code"),
    )
    .index(
      "by_orgId_warehouseId_status_code",
      byOrg("warehouseId", "status", "code"),
    )
    /**
     * Active locations of one type, in code order.
     *
     * Receiving needs "the docks and staging lanes at this site" and nothing
     * else. Without the type in the prefix that question is a scan of every
     * active location filtered afterwards — and a warehouse with a thousand
     * racks would hide its own dock behind them, which reads to an operator
     * standing on that dock as "this site has no receiving location".
     */
    .index(
      "by_orgId_warehouseId_status_locationType_code",
      byOrg("warehouseId", "status", "locationType", "code"),
    )
    /**
     * Location choices of one building, in code order. Physical rows written
     * before `buildingId` was maintained sort under a missing building; the
     * picker reads that legacy range too, so an unmigrated row is never hidden
     * by a building filter (see `staging/locationBuildingBackfill`).
     */
    .index(
      "by_orgId_warehouseId_status_buildingId_code",
      byOrg("warehouseId", "status", "buildingId", "code"),
    )
    /** Locations created since the picker index's watermark (any writer). */
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  finishedGoodsProducts: defineTable(
    tenantFields({
      archivedAt: v.optional(v.number()),
      archivedByUserId: v.optional(v.id("users")),
      warehouseId: v.id("warehouses"),
      sku: v.string(),
      name: v.string(),
      unit: v.string(),
      storageFormat: v.union(
        v.literal("PALLET"),
        v.literal("BOX"),
        v.literal("OTHER"),
      ),
      defaultQuantity: v.optional(v.number()),
      storageCondition: v.string(),
      notes: v.optional(v.string()),
      customerReference: v.optional(v.string()),
      customerId: v.optional(v.id("customers")),
      customerLinkSource: v.optional(customerLinkSource),
      productReference: v.optional(v.string()),
      status: v.union(
        v.literal("DRAFT"),
        v.literal("ACTIVE"),
        v.literal("ARCHIVED"),
      ),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_warehouseId_sku", byOrg("warehouseId", "sku"))
    .index("by_orgId_warehouseId_updatedAt", byOrg("warehouseId", "updatedAt"))
    // Creation order: the resumable totals build's immutable scan position.
    .index("by_orgId_warehouseId", byOrg("warehouseId"))
    .index(
      "by_orgId_warehouseId_customerId",
      byOrg("warehouseId", "customerId"),
    )
    .index("by_orgId_customerId", byOrg("customerId")),
  finishedGoodsPallets: defineTable(
    tenantFields({
      legacyRecovery: v.optional(
        v.object({
          assignmentId: v.id("finishedGoodsScanAssignments"),
          completedAt: v.number(),
          completedByUserId: v.id("users"),
          heightMm: v.number(),
          lengthMm: v.number(),
          measuredAt: v.number(),
          measuredByUserId: v.id("users"),
          moveId: v.id("finishedGoodsMoves"),
          previous: v.object({
            heightMm: v.optional(v.number()),
            lengthMm: v.optional(v.number()),
            weightKg: v.optional(v.number()),
            widthMm: v.optional(v.number()),
          }),
          sequence: v.number(),
          sourcePlacementId: v.id("finishedGoodsPlacements"),
          weightKg: v.optional(v.number()),
          widthMm: v.number(),
        }),
      ),
      warehouseId: v.id("warehouses"),
      productId: v.id("finishedGoodsProducts"),
      code: v.string(),
      quantity: v.number(),
      packingBatchId: v.optional(v.string()),
      sameSize: v.optional(v.boolean()),
      fillPercent: v.optional(v.number()),
      preparationBatchId: v.optional(v.id("finishedGoodsBatches")),
      batchRevision: v.optional(v.number()),
      // Inherited marker: dimensions came from this batch revision's verified
      // same-size default rather than an individual unit measurement.
      measurementBatchRevision: v.optional(v.number()),
      storageFormat: v.optional(batchFormat),
      retiredAt: v.optional(v.number()),
      retirementReason: v.optional(v.string()),
      lot: v.optional(v.string()),
      lengthMm: v.optional(v.number()),
      widthMm: v.optional(v.number()),
      heightMm: v.optional(v.number()),
      weightKg: v.optional(v.number()),
      stackable: v.optional(v.boolean()),
      maxStackLevels: v.optional(v.number()),
      status: palletStatus,
      placementId: v.optional(v.id("finishedGoodsPlacements")),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    .index("by_orgId_productId", byOrg("productId"))
    .index("by_orgId_productId_status", byOrg("productId", "status"))
    .index("by_orgId_packingBatchId", byOrg("packingBatchId"))
    .index("by_orgId_preparationBatchId", byOrg("preparationBatchId"))
    .index(
      "by_orgId_preparationBatchId_retiredAt",
      byOrg("preparationBatchId", "retiredAt"),
    )
    .index("by_orgId_warehouseId_updatedAt", byOrg("warehouseId", "updatedAt"))
    .index(
      "by_orgId_warehouseId_productId_updatedAt",
      byOrg("warehouseId", "productId", "updatedAt"),
    )
    // Open work queue: unretired units per state, oldest activity first.
    .index(
      "by_orgId_warehouseId_status_retiredAt_updatedAt",
      byOrg("warehouseId", "status", "retiredAt", "updatedAt"),
    ),
  finishedGoodsPlacements: defineTable(
    v.union(
      v.object(tenantFields(geometricPlacementFields)),
      v.object(tenantFields(locationOnlyPlacementFields)),
    ),
  )
    .index("by_orgId_supportPalletId", byOrg("supportPalletId"))
    .index(
      "by_orgId_supportPalletId_status",
      byOrg("supportPalletId", "status"),
    )
    .index("by_orgId_palletId_status", byOrg("palletId", "status"))
    .index("by_orgId_zoneId_status", byOrg("zoneId", "status"))
    .index("by_orgId_buildingId_status", byOrg("buildingId", "status"))
    .index("by_orgId_palletId", byOrg("palletId"))
    .index("by_orgId_assignmentId_sequence", byOrg("assignmentId", "sequence"))
    .index(
      "by_orgId_warehouseId_positionCode",
      byOrg("warehouseId", "positionCode"),
    ),
  /**
   * Derived per-zone summary of held (RESERVED/STORED) placements, maintained
   * in the same transaction by tracked finished-goods writes. Readers use it
   * only when the warehouse's readiness row is ready.
   */
  storageZoneOccupancy: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      buildingId: v.id("storageBuildings"),
      zoneId: v.id("storageZones"),
      version: v.number(),
      /** False when the zone exceeds the entry cap: read its placements directly. */
      complete: v.boolean(),
      held: v.number(),
      unmeasured: v.number(),
      /** A held placement names a building other than its zone's. */
      buildingMismatch: v.boolean(),
      storedFootprintAreaSqMm: v.number(),
      heldFootprintAreaSqMm: v.number(),
    }),
  )
    .index("by_orgId_zoneId", byOrg("zoneId"))
    .index("by_orgId_buildingId", byOrg("buildingId"))
    .index("by_orgId_warehouseId", byOrg("warehouseId"))
    // Exact, self-healing building readiness: is any zone overflowed or mixed?
    .index("by_orgId_warehouseId_complete", byOrg("warehouseId", "complete"))
    .index(
      "by_orgId_warehouseId_buildingMismatch",
      byOrg("warehouseId", "buildingMismatch"),
    ),
  /** Held placements of one zone in by_orgId_zoneId_status order, plus pallet facts. */
  storageZoneOccupancyEntries: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      /** The zone's building (version 2+). */
      buildingId: v.optional(v.id("storageBuildings")),
      zoneId: v.id("storageZones"),
      version: v.number(),
      /** False above the entry cap: placements are omitted, read them directly. */
      complete: v.boolean(),
      /**
       * Version 2+: reader projections (heldEntry). Version 1 rows hold whole
       * document copies; they stay valid until rebuilt, and no reader uses them.
       */
      placements: v.array(
        v.union(
          heldEntry,
          placementCopy(geometricPlacementFields),
          placementCopy(locationOnlyPlacementFields),
        ),
      ),
      pallets: v.array(
        v.object({
          _id: v.id("finishedGoodsPallets"),
          /** Version 2+: absent when it is the row's warehouse. */
          warehouseId: v.optional(v.id("warehouses")),
          productId: v.id("finishedGoodsProducts"),
          code: v.string(),
          quantity: v.number(),
          status: palletStatus,
          placementId: v.optional(v.id("finishedGoodsPlacements")),
          retiredAt: v.optional(v.number()),
          storageFormat: v.optional(batchFormat),
          stackable: v.optional(v.boolean()),
          maxStackLevels: v.optional(v.number()),
          /**
           * Version 2+ stack facts: an active (RESERVED or IN_TRANSIT) move,
           * and the pallets its held placements carry. Absent: none, unless
           * `stackUnknown` (not computed; readers query them).
           */
          activeMove: v.optional(v.literal(true)),
          stackedPalletIds: v.optional(v.array(v.id("finishedGoodsPallets"))),
          stackUnknown: v.optional(v.literal(true)),
        }),
      ),
    }),
  )
    .index("by_orgId_zoneId", byOrg("zoneId"))
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  /** Ready once every zone of the warehouse has been backfilled. */
  storageZoneOccupancyReadiness: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      version: v.number(),
      ready: v.boolean(),
      /**
       * A held placement names a building other than its zone's. Building
       * readers select by placement building, so they cannot use zone rows
       * until a restarted backfill finds no such placement.
       */
      blocked: v.optional(v.boolean()),
      /**
       * Raw writers invalidated rows while a backfill was running; only a
       * restarted backfill may make the warehouse ready again.
       */
      stale: v.optional(v.boolean()),
      /** Some zone exceeded the entry cap: building-scoped readers fall back. */
      overflow: v.optional(v.boolean()),
      /**
       * The finished-goods legacy generation when the backfill finished. Code
       * that predates these rows still bumps it on every write, so a change
       * means writes were not maintained (e.g. rollback then roll-forward).
       */
      summaryGeneration: v.optional(v.number()),
      /** The current backfill run; continuations of any other run are refused. */
      runId: v.optional(v.string()),
      /**
       * The storage layout generation (storageCatalogueSignals) zone surfaces
       * are in step with. Maintaining writes advance both; code that does not
       * maintain surfaces moves only the signal, so readers stop trusting them.
       */
      layoutGeneration: v.optional(v.number()),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  /**
   * Derived per-zone layout for recommendations (convex/lib/zoneSurfaces.ts):
   * the zone's fields, whether it and its location are usable, and its ACTIVE
   * positions with whether each position's location is usable. Maintained by
   * tracked layout writes; read only while recommendationReadiness allows.
   */
  storageZoneSurfaces: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      buildingId: v.id("storageBuildings"),
      floorId: v.id("storageFloors"),
      zoneId: v.id("storageZones"),
      version: v.number(),
      /** The occupancy backfill run current when the row was written. */
      runId: v.string(),
      /** The zone's building is ACTIVE and in the zone's warehouse. */
      buildingActive: v.boolean(),
      /** The zone is ACTIVE and its location is ACTIVE in its warehouse. */
      eligible: v.boolean(),
      /** Trimmed upper-case storage condition ("" when none). */
      conditionKey: v.string(),
      code: v.string(),
      zone: v.object({
        _creationTime: v.number(),
        locationId: v.id("locations"),
        label: v.string(),
        qrValue: v.string(),
        status: masterDataStatus,
        mode: v.optional(
          v.union(
            v.literal("SIMPLE"),
            v.literal("FLOOR_POSITIONS"),
            v.literal("RACK"),
            v.literal("PLATFORM"),
          ),
        ),
        storageCondition: v.optional(v.string()),
        baseElevationMm: v.optional(v.number()),
        xMm: v.number(),
        yMm: v.number(),
        widthMm: v.number(),
        depthMm: v.number(),
        maxStackHeightMm: v.number(),
      }),
      /** False above the position cap: positions are omitted, read them directly. */
      complete: v.boolean(),
      /** ACTIVE positions in by_orgId_zoneId_status_code order. */
      positions: v.array(
        v.object({
          _id: v.id("storagePositions"),
          code: v.string(),
          label: v.string(),
          xMm: v.optional(v.number()),
          yMm: v.optional(v.number()),
          widthMm: v.optional(v.number()),
          depthMm: v.optional(v.number()),
          elevationMm: v.optional(v.number()),
          /** The position's location is ACTIVE in the zone's warehouse. */
          usable: v.boolean(),
        }),
      ),
    }),
  )
    .index("by_orgId_zoneId", byOrg("zoneId"))
    .index(
      "by_orgId_warehouseId_buildingActive_eligible_conditionKey",
      byOrg("warehouseId", "buildingActive", "eligible", "conditionKey"),
    ),
  finishedGoodsScanAssignments: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      requestId: v.string(),
      orderedUnitIds: v.array(v.id("finishedGoodsPallets")),
      placementIds: v.array(v.id("finishedGoodsPlacements")),
      sameSize: v.boolean(),
      fillPercents: v.array(v.number()),
      zoneId: v.id("storageZones"),
      locationId: v.id("locations"),
      buildingId: v.id("storageBuildings"),
      floorId: v.id("storageFloors"),
      supportPositionId: v.optional(v.id("storagePositions")),
      locationCode: v.string(),
      locationName: v.string(),
      locationVersion: v.string(),
      verificationMethod: v.union(v.literal("SCAN"), v.literal("MANUAL")),
      verifiedCode: v.string(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_warehouseId", byOrg("warehouseId"))
    .index("by_orgId_warehouseId_requestId", byOrg("warehouseId", "requestId")),
  /** Job tickets captured by the scan page. Location stays free text until mapped to a zone. */
  jobTicketAssets: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      createdByUserId: v.id("users"),
      state: v.union(
        v.literal("PENDING"),
        v.literal("READY"),
        v.literal("ATTACHED"),
        v.literal("DELETING"),
      ),
      expiresAt: v.number(),
      fileKey: v.optional(v.string()),
      url: v.optional(v.string()),
      size: v.optional(v.number()),
      mimeType: v.optional(v.string()),
      jobScanId: v.optional(v.id("finishedGoodsJobScans")),
    }),
  ).index("by_orgId_state_expiresAt", byOrg("state", "expiresAt")),
  /**
   * Opt-in resumable Job Scan drafts (UX-014): one per actor and warehouse,
   * text only (no photos, previews, AI output or assets). Expire by the
   * tenant's approved retention and are swept by temporary retention.
   */
  jobScanDrafts: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      actorUserId: v.id("users"),
      version: v.number(),
      draftFormat: v.literal(1),
      /** Random per-tab token of the latest writer (not an identity). */
      writerTabId: v.optional(v.string()),
      /**
       * Non-reused token minted by the tab that created this draft. Every
       * write and delete must present it, so a draft recreated after deletion
       * or expiry (versions restart at 1) is never matched by an old fence.
       * Rows without one are legacy and never fenced-deleted or updated.
       */
      generation: v.optional(v.string()),
      /**
       * Tombstone: the draft was discarded or saved. Its row (kept until
       * retention expiry) remembers recently retired generations, so a late
       * or replayed initial write can never resurrect a discarded group.
       */
      retired: v.optional(v.literal(true)),
      retiredGenerations: v.optional(v.array(v.string())),
      location: v.optional(v.string()),
      tickets: v.array(
        v.object({
          key: v.string(),
          source: v.union(
            v.literal("AI"),
            v.literal("BARCODE"),
            v.literal("MANUAL"),
          ),
          storageFormat: v.optional(
            v.union(v.literal("PALLET"), v.literal("BOX"), v.literal("OTHER")),
          ),
          values: v.record(v.string(), v.string()),
          needsPhoto: v.optional(v.literal(true)),
        }),
      ),
      updatedAt: v.number(),
      expiresAt: v.number(),
    }),
  )
    .index(
      "by_orgId_warehouseId_actorUserId",
      byOrg("warehouseId", "actorUserId"),
    )
    .index("by_orgId_expiresAt", byOrg("expiresAt")),
  /**
   * Explicit save receipts: the exact rows one `saveJobScans` command inserted,
   * bound to its request, actor and warehouse. Written in the same transaction
   * as the rows, so a replayed request reads the same receipt.
   */
  finishedGoodsJobScanReceipts: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      requestId: v.string(),
      actorUserId: v.id("users"),
      scanIds: v.array(v.id("finishedGoodsJobScans")),
      /** The resumable draft generation this save consumed, if fenced. */
      draftGeneration: v.optional(v.string()),
      createdAt: v.number(),
    }),
  )
    .index("by_orgId_warehouseId_requestId", byOrg("warehouseId", "requestId"))
    .index(
      "by_orgId_warehouseId_draftGeneration",
      byOrg("warehouseId", "draftGeneration"),
    ),
  finishedGoodsJobScans: defineTable(
    tenantFields({
      version: v.optional(v.number()),
      correctedAt: v.optional(v.number()),
      correctedByUserId: v.optional(v.id("users")),
      voided: v.optional(v.literal(true)),
      voidReason: v.optional(v.string()),
      voidedAt: v.optional(v.number()),
      voidedByUserId: v.optional(v.id("users")),
      warehouseId: v.id("warehouses"),
      factoryOrder: v.string(),
      productBarcodeText: v.string(),
      deliveryDate: v.optional(v.string()),
      partName: v.optional(v.string()),
      customer: v.optional(v.string()),
      customerId: v.optional(v.id("customers")),
      customerLinkSource: v.optional(customerLinkSource),
      /**
       * v2 review classification of an undecided ticket: `true` = named and
       * waiting in "Names to review"; `false` = nothing to review (blank or
       * voided). Missing on decided rows and on legacy rows v2 never saw.
       */
      customerReviewPending: v.optional(v.boolean()),
      manufacturingDate: v.optional(v.string()),
      quantity: v.optional(v.number()),
      factoryQuantity: v.optional(v.number()),
      customerQuantity: v.optional(v.number()),
      source: v.union(
        v.literal("AI"),
        v.literal("BARCODE"),
        v.literal("MANUAL"),
      ),
      imageAssetId: v.optional(v.id("jobTicketAssets")),
      imageUrl: v.optional(v.string()),
      aiRaw: v.optional(v.string()),
      aiUsageOperationId: v.optional(v.string()),
      locationText: v.string(),
      locationId: v.optional(v.id("locations")),
      buildingId: v.optional(v.id("storageBuildings")),
      floorId: v.optional(v.id("storageFloors")),
      storageFormat: v.optional(batchFormat),
      mapped: v.boolean(),
      zoneId: v.optional(v.id("storageZones")),
      supportPositionId: v.optional(v.id("storagePositions")),
      locationCode: v.optional(v.string()),
      locationName: v.optional(v.string()),
      /**
       * Explicit, operator-confirmed link to a finished-goods product (and
       * optionally one of its batches) in the same warehouse. Older rows have
       * none and stay readable; one batch links to at most one ticket.
       */
      linkedProductId: v.optional(v.id("finishedGoodsProducts")),
      linkedBatchId: v.optional(v.id("finishedGoodsBatches")),
      linkedAt: v.optional(v.number()),
      linkedByUserId: v.optional(v.id("users")),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_warehouseId_createdAt", byOrg("warehouseId", "createdAt"))
    /** Reverse lookup batch → ticket, and its one-ticket-per-batch check. */
    .index(
      "by_orgId_warehouseId_linkedBatchId",
      byOrg("warehouseId", "linkedBatchId"),
    )
    .index(
      "by_orgId_warehouseId_mapped_createdAt",
      byOrg("warehouseId", "mapped", "createdAt"),
    )
    /**
     * Search reconciliation (`convex/lib/searchReadiness.ts`): scans changed
     * or created since the search watermark, whoever wrote them.
     */
    .index("by_orgId_warehouseId_updatedAt", byOrg("warehouseId", "updatedAt"))
    .index("by_orgId_warehouseId", byOrg("warehouseId"))
    /**
     * Customer activity reads only live scans: `voided` is fixed as missing so
     * voided rows never consume a bounded read. Legacy scans omit `voided`.
     */
    .index(
      "by_orgId_customerId_voided_createdAt",
      byOrg("customerId", "voided", "createdAt"),
    )
    .index(
      "by_orgId_warehouseId_customerId_voided_createdAt",
      byOrg("warehouseId", "customerId", "voided", "createdAt"),
    )
    /** Customer workspace jobs filter: live scans with or without a mapped location. */
    .index(
      "by_orgId_warehouseId_customerId_voided_mapped_createdAt",
      byOrg("warehouseId", "customerId", "voided", "mapped", "createdAt"),
    )
    /**
     * Legacy review stream: rows with neither a link decision nor a v2 review
     * classification. Backfill drains it; live saves never enter it.
     */
    .index(
      "by_orgId_warehouseId_linkSource_reviewPending_createdAt",
      byOrg(
        "warehouseId",
        "customerLinkSource",
        "customerReviewPending",
        "createdAt",
      ),
    )
    .index(
      "by_orgId_warehouseId_customerReviewPending_createdAt",
      byOrg("warehouseId", "customerReviewPending", "createdAt"),
    ),
  /**
   * Derived substring-search index for saved job scans
   * (`convex/lib/jobScanSearch.ts`). One row per scan: its newest-first key,
   * effective building and the dictionary term of every searchable field.
   * Maintained in the writing transaction; never authorizes anything.
   */
  finishedGoodsJobScanSearchRows: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      scanId: v.id("finishedGoodsJobScans"),
      createdAt: v.number(),
      scanCreationTime: v.number(),
      mapped: v.boolean(),
      buildingId: v.optional(v.id("storageBuildings")),
      t0: v.optional(v.id("finishedGoodsJobScanTerms")),
      t1: v.optional(v.id("finishedGoodsJobScanTerms")),
      t2: v.optional(v.id("finishedGoodsJobScanTerms")),
      t3: v.optional(v.id("finishedGoodsJobScanTerms")),
      t4: v.optional(v.id("finishedGoodsJobScanTerms")),
      t5: v.optional(v.id("finishedGoodsJobScanTerms")),
      t6: v.optional(v.id("finishedGoodsJobScanTerms")),
      /** Digest of the scan fields these rows were built from. */
      sourceHash: v.optional(v.string()),
    }),
  )
    .index("by_orgId_scanId", byOrg("scanId"))
    .index(
      "by_orgId_warehouseId_buildingId_createdAt",
      byOrg("warehouseId", "buildingId", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t0_createdAt",
      byOrg("warehouseId", "t0", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t1_createdAt",
      byOrg("warehouseId", "t1", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t2_createdAt",
      byOrg("warehouseId", "t2", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t3_createdAt",
      byOrg("warehouseId", "t3", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t4_createdAt",
      byOrg("warehouseId", "t4", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t5_createdAt",
      byOrg("warehouseId", "t5", "createdAt", "scanCreationTime"),
    )
    .index(
      "by_orgId_warehouseId_t6_createdAt",
      byOrg("warehouseId", "t6", "createdAt", "scanCreationTime"),
    ),
  /**
   * Distinct normalized field values ("terms") of job scans, per field, plus
   * one term per building name (field 7, key = building ID). A term is
   * `shared` once more than a few scans link it; only shared terms have
   * term-level gram postings, the others are posted per scan.
   */
  finishedGoodsJobScanTerms: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      field: v.number(),
      key: v.string(),
      text: v.string(),
      shared: v.boolean(),
    }),
  ).index(
    "by_orgId_warehouseId_field_key",
    byOrg("warehouseId", "field", "key"),
  ),
  /** Trigram postings of shared terms; gram "" holds terms too long to post. */
  finishedGoodsJobScanTermGrams: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      gram: v.string(),
      termId: v.id("finishedGoodsJobScanTerms"),
      field: v.number(),
      key: v.string(),
      text: v.string(),
    }),
  )
    .index("by_orgId_warehouseId_gram", byOrg("warehouseId", "gram"))
    .index("by_orgId_termId", byOrg("termId")),
  /**
   * Trigram postings of one scan's unshared terms in newest-first key order,
   * with the posted texts inline. Gram "" lists texts not posted gram by gram
   * (too long, or over a transaction's write budget until re-indexed).
   */
  finishedGoodsJobScanGrams: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      gram: v.string(),
      createdAt: v.number(),
      scanCreationTime: v.number(),
      scanId: v.id("finishedGoodsJobScans"),
      texts: v.array(v.string()),
    }),
  )
    .index(
      "by_orgId_warehouseId_gram_createdAt",
      byOrg("warehouseId", "gram", "createdAt", "scanCreationTime"),
    )
    .index("by_orgId_scanId_gram", byOrg("scanId", "gram")),
  /**
   * Bigram postings of each location's picker match texts, in location-code
   * order (`convex/lib/locationSearch.ts`). Gram "" holds locations whose
   * postings did not fit a transaction's write budget yet.
   */
  locationSearchGrams: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      gram: v.string(),
      code: v.string(),
      locationId: v.id("locations"),
      texts: v.array(v.string()),
    }),
  )
    .index(
      "by_orgId_warehouseId_gram_code",
      byOrg("warehouseId", "gram", "code"),
    )
    .index("by_orgId_locationId_gram", byOrg("locationId", "gram")),
  /** Per warehouse and index: ready once a backfill run covered every source row. */
  searchIndexReadiness: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      kind: v.union(v.literal("jobScans"), v.literal("locations")),
      version: v.number(),
      ready: v.boolean(),
      /** Raw writers invalidated the rows; only a restarted run may finish. */
      stale: v.optional(v.boolean()),
      /** The current backfill run; continuations of any other run are refused. */
      runId: v.optional(v.string()),
      /**
       * The warehouse's `storageCatalogueSignals.generation` this index
       * accounts for; only maintained layout writes move it along.
       */
      layoutGeneration: v.optional(v.number()),
    }),
  ).index("by_orgId_warehouseId_kind", byOrg("warehouseId", "kind")),
  /**
   * Reconcile progress of one search index (lib/searchReadiness.ts). Kept
   * apart from the readiness row on purpose: readers never read it, so
   * advancing the watermark re-runs no search subscription.
   */
  searchIndexReconcile: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      kind: v.union(v.literal("jobScans"), v.literal("locations")),
      /** Rows written at or after this time may be unindexed (see reconcile). */
      watermark: v.number(),
      /** An unfinished reconcile pass over [watermark, upper). */
      reconcile: v.optional(
        v.object({
          upper: v.number(),
          phase: v.union(v.literal("updated"), v.literal("created")),
          cursor: v.union(v.string(), v.null()),
          at: v.number(),
        }),
      ),
    }),
  ).index("by_orgId_warehouseId_kind", byOrg("warehouseId", "kind")),
  finishedGoodsMoves: defineTable(
    tenantFields({
      version: v.optional(v.number()),
      kind: v.optional(v.literal("LOCATION_ONLY_RECOVERY")),
      verifiedLayoutVersion: v.optional(v.string()),
      legacySource: v.optional(
        v.object({
          assignmentId: v.id("finishedGoodsScanAssignments"),
          groupSize: v.number(),
          sequence: v.number(),
        }),
      ),
      recovery: v.optional(
        v.object({
          actorUserId: v.id("users"),
          at: v.number(),
          kind: v.union(
            v.literal("CANCEL_RESERVATION"),
            v.literal("RETURN_TO_SOURCE"),
          ),
          previousStatus: v.union(
            v.literal("RESERVED"),
            v.literal("IN_TRANSIT"),
          ),
          previousVersion: v.number(),
          reason: v.string(),
          sourceVerificationMethod: v.optional(
            v.union(v.literal("SCAN"), v.literal("MANUAL")),
          ),
        }),
      ),
      recoveryMeasurement: v.optional(
        v.object({
          heightMm: v.number(),
          lengthMm: v.number(),
          measuredAt: v.number(),
          measuredByUserId: v.id("users"),
          weightKg: v.optional(v.number()),
          widthMm: v.number(),
        }),
      ),
      warehouseId: v.id("warehouses"),
      palletId: v.id("finishedGoodsPallets"),
      sourcePlacementId: v.id("finishedGoodsPlacements"),
      targetPlacementId: v.id("finishedGoodsPlacements"),
      // Optional for rolling deployment; version is set only with both trusted
      // placement building identities. See moveBuildingMigration.
      sourceBuildingId: v.optional(v.id("storageBuildings")),
      targetBuildingId: v.optional(v.id("storageBuildings")),
      buildingIndexVersion: v.optional(v.literal(1)),
      sourceUpdatedAt: v.number(),
      palletUpdatedAt: v.number(),
      targetUpdatedAt: v.number(),
      ownerUserId: v.id("users"),
      status: v.union(
        v.literal("RESERVED"),
        v.literal("IN_TRANSIT"),
        v.literal("COMPLETED"),
        v.literal("CANCELLED"),
        v.literal("RETURNED"),
      ),
      reason: v.optional(v.string()),
      issue: v.optional(v.string()),
      verifiedAt: v.optional(v.number()),
      verifiedByUserId: v.optional(v.id("users")),
      verifiedTargetUpdatedAt: v.optional(v.number()),
      verificationMethod: v.optional(
        v.union(v.literal("SCAN"), v.literal("MANUAL")),
      ),
      pickupConfirmationMethod: v.optional(
        v.union(
          v.literal("ACKNOWLEDGEMENT"),
          v.literal("SCAN"),
          v.literal("MANUAL"),
        ),
      ),
      completionConfirmationMethod: v.optional(
        v.union(
          v.literal("ACKNOWLEDGEMENT"),
          v.literal("SCAN"),
          v.literal("MANUAL"),
        ),
      ),
      pickedUpAt: v.optional(v.number()),
      completedAt: v.optional(v.number()),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_palletId", byOrg("palletId"))
    .index("by_orgId_warehouseId_status", byOrg("warehouseId", "status"))
    .index("by_orgId_palletId_status", byOrg("palletId", "status"))
    .index(
      "by_orgId_sourceBuildingId_status",
      byOrg("sourceBuildingId", "status"),
    )
    .index(
      "by_orgId_targetBuildingId_status",
      byOrg("targetBuildingId", "status"),
    )
    .index(
      "by_orgId_warehouseId_buildingIndexVersion_status",
      byOrg("warehouseId", "buildingIndexVersion", "status"),
    )
    // Open work queue: moves in transit by actual pickup, older records
    // without a pickup time first.
    .index(
      "by_orgId_warehouseId_status_pickedUpAt",
      byOrg("warehouseId", "status", "pickedUpAt"),
    ),
  finishedGoodsCounters: defineTable(
    tenantFields({
      warehouseId: v.id("warehouses"),
      palletSequence: v.number(),
      positionSequence: v.number(),
    }),
  ).index("by_orgId_warehouseId", byOrg("warehouseId")),
  storageBuildings: defineTable(
    tenantFields({
      envelopeHeightMm: v.optional(v.number()),
      kind: v.optional(v.union(v.literal("BUILDING"), v.literal("AREA"))),
      layoutNote: v.optional(v.string()),
      relatedBuildingIds: v.optional(v.array(v.id("storageBuildings"))),
      fg1Import: v.optional(
        v.object({
          revision: v.string(),
          beforeDigest: v.string(),
          importedAt: v.number(),
          coordinateBasis: v.literal("APPROVED_LAYOUT_ENVELOPE"),
          rightAisleWidthEstimated: v.boolean(),
          obstaclePositionEstimated: v.boolean(),
        }),
      ),
      pdImport: v.optional(
        v.object({
          revision: v.string(),
          beforeDigest: v.string(),
          importedAt: v.number(),
        }),
      ),
      warehouseId: v.id("warehouses"),
      code: v.string(),
      name: v.string(),
      approvedSchematic: v.optional(
        v.object({
          revision: v.string(),
          sourcePages: v.array(v.number()),
          blueBayCodes: v.array(v.string()),
          floor1ZoneCount: v.number(),
          floor2ZoneCount: v.number(),
          approvedAt: v.number(),
        }),
      ),
      widthMm: v.number(),
      depthMm: v.number(),
      defaultFloorHeightMm: v.number(),
      floorCount: v.number(),
      totalHeightMm: v.number(),
      grossAreaSqMm: v.number(),
      reservedAreaSqMm: v.number(),
      usableAreaSqMm: v.number(),
      status: storageLayoutStatus,
      version: v.number(),
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
      activatedAt: v.optional(v.number()),
      activatedByUserId: v.optional(v.id("users")),
    }),
  )
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    .index(
      "by_orgId_warehouseId_status_code",
      byOrg("warehouseId", "status", "code"),
    )
    /** Buildings created since the job-scan search watermark (any writer). */
    .index("by_orgId_warehouseId", byOrg("warehouseId")),
  storageFloors: defineTable(
    tenantFields({
      baseElevationMm: v.optional(v.number()),
      maxHandlingUnitHeightMm: v.optional(v.number()),
      mezzanineClearanceMm: v.optional(v.number()),
      buildingId: v.id("storageBuildings"),
      warehouseId: v.id("warehouses"),
      floorNumber: v.number(),
      widthMm: v.optional(v.number()),
      depthMm: v.optional(v.number()),
      heightMm: v.optional(v.number()),
      offsetXMm: v.optional(v.number()),
      offsetYMm: v.optional(v.number()),
      grossAreaSqMm: v.number(),
      reservedAreaSqMm: v.number(),
      usableAreaSqMm: v.number(),
      version: v.number(),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index(
      "by_orgId_buildingId_floorNumber",
      byOrg("buildingId", "floorNumber"),
    )
    .index(
      "by_orgId_warehouseId_buildingId_floorNumber",
      byOrg("warehouseId", "buildingId", "floorNumber"),
    ),
  storageFloorReservedBlocks: defineTable(
    tenantFields({
      areaKind: v.optional(
        v.union(
          v.literal("AISLE"),
          v.literal("PLATFORM"),
          v.literal("STAIRS"),
          v.literal("NO_STORAGE"),
        ),
      ),
      displayHeightMm: v.optional(v.number()),
      buildingId: v.id("storageBuildings"),
      floorId: v.id("storageFloors"),
      warehouseId: v.id("warehouses"),
      label: v.string(),
      color: v.optional(v.string()),
      xMm: v.number(),
      yMm: v.number(),
      widthMm: v.number(),
      depthMm: v.number(),
      createdAt: v.number(),
      updatedAt: v.number(),
    }),
  )
    .index("by_orgId_floorId", byOrg("floorId"))
    .index("by_orgId_buildingId_floorId", byOrg("buildingId", "floorId")),
  storageZones: defineTable(
    tenantFields({
      buildingId: v.id("storageBuildings"),
      floorId: v.id("storageFloors"),
      warehouseId: v.id("warehouses"),
      locationId: v.id("locations"),
      code: v.string(),
      label: v.string(),
      qrValue: v.string(),
      /** Preserve notes already present on imported production locations. */
      importNote: v.optional(v.string()),
      /**
       * Optional for online migration: a missing value is the original SIMPLE
       * one-area/one-position behaviour.
       */
      mode: v.optional(
        v.union(
          v.literal("SIMPLE"),
          v.literal("FLOOR_POSITIONS"),
          v.literal("RACK"),
          v.literal("PLATFORM"),
        ),
      ),
      /** Optional for online migration; a missing value is version 0. */
      version: v.optional(v.number()),
      baseElevationMm: v.optional(v.number()),
      xMm: v.number(),
      yMm: v.number(),
      widthMm: v.number(),
      depthMm: v.number(),
      maxStackHeightMm: v.number(),
      storageCondition: v.optional(v.string()),
      status: masterDataStatus,
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_floorId_status_code", byOrg("floorId", "status", "code"))
    .index("by_orgId_locationId", byOrg("locationId"))
    .index("by_orgId_qrValue", byOrg("qrValue"))
    .index("by_orgId_warehouseId_qrValue", byOrg("warehouseId", "qrValue"))
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    /** A building's areas in code order, so a building filter is index-backed. */
    .index("by_orgId_buildingId_code", byOrg("buildingId", "code")),
  storagePositions: defineTable(
    tenantFields({
      version: v.optional(v.number()),
      usableHeightMm: v.optional(v.number()),
      heightSource: v.optional(
        v.union(
          v.literal("MEASURED"),
          v.literal("ASSUMED"),
          v.literal("UNKNOWN"),
        ),
      ),
      buildingId: v.id("storageBuildings"),
      floorId: v.id("storageFloors"),
      zoneId: v.id("storageZones"),
      warehouseId: v.id("warehouses"),
      locationId: v.id("locations"),
      code: v.string(),
      label: v.string(),
      qrValue: v.string(),
      kind: v.union(
        v.literal("DEFAULT"),
        v.literal("FLOOR"),
        v.literal("RACK_SLOT"),
        v.literal("PLATFORM"),
      ),
      isDefault: v.boolean(),
      xMm: v.optional(v.number()),
      yMm: v.optional(v.number()),
      widthMm: v.optional(v.number()),
      depthMm: v.optional(v.number()),
      fixtureCode: v.optional(v.string()),
      bayIndex: v.optional(v.number()),
      levelIndex: v.optional(v.number()),
      slotIndex: v.optional(v.number()),
      /** Derived from rack level or the platform base, never free-form floor Z. */
      elevationMm: v.optional(v.number()),
      status: masterDataStatus,
      createdAt: v.number(),
      createdByUserId: v.id("users"),
      updatedAt: v.number(),
      updatedByUserId: v.id("users"),
    }),
  )
    .index("by_orgId_zoneId_status_code", byOrg("zoneId", "status", "code"))
    .index("by_orgId_locationId", byOrg("locationId"))
    .index("by_orgId_qrValue", byOrg("qrValue"))
    .index("by_orgId_warehouseId_qrValue", byOrg("warehouseId", "qrValue"))
    .index("by_orgId_warehouseId_code", byOrg("warehouseId", "code"))
    .index(
      "by_orgId_zoneId_fixtureCode_bayIndex_levelIndex_slotIndex",
      byOrg("zoneId", "fixtureCode", "bayIndex", "levelIndex", "slotIndex"),
    ),
});

export default schema;

export type DataModel = DataModelFromSchemaDefinition<typeof schema>;
