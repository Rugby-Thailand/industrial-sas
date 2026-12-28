import { v } from "convex/values";

import { tenantFields } from "./tenantTable";

export const batchFormat = v.union(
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

export const batchFields = {
  sameSize: v.optional(v.boolean()),
  simplePacking: v.optional(v.boolean()),
  warehouseId: v.id("warehouses"),
  productId: v.id("finishedGoodsProducts"),
  revision: v.number(),
  status: v.union(v.literal("DRAFT"), v.literal("CREATED")),
  totalQuantity: v.optional(v.number()),
  /**
   * Part of `totalQuantity` whose units shipped out. Live units carry the
   * rest. Absent: nothing shipped. Set on the batch, not its revisions.
   */
  shippedQuantity: v.optional(v.number()),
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
  /** It left, and was larger than its place takes: undoing may put it back. */
  tooBig: v.optional(v.boolean()),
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

/** The position on the floor of a place, and the level, both from 0. */
export const placementSlot = v.object({ c: v.number(), l: v.number() });

export const geometricPlacementFields = {
  ...placementFields,
  mode: v.optional(v.literal("GEOMETRIC")),
  /** Set by the storage map. Older placements only have their corner. */
  slot: v.optional(placementSlot),
  /** When the pallet was put here. Undoing something else does not renew it. */
  seatedAt: v.optional(v.number()),
  supportPalletId: v.optional(v.id("finishedGoodsPallets")),
  xMm: v.number(),
  yMm: v.number(),
  zMm: v.number(),
  widthMm: v.number(),
  depthMm: v.number(),
  heightMm: v.number(),
  rotation: v.union(v.literal(0), v.literal(90)),
};

export const locationOnlyPlacementFields = {
  ...placementFields,
  mode: v.literal("LOCATION_ONLY"),
  assignmentId: v.id("finishedGoodsScanAssignments"),
  sequence: v.number(),
  supportPalletId: v.optional(v.null()),
};

/** An exact copy of a held placement document, system fields included. */
export const placementCopy = (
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

export const heldEntry = v.union(
  v.object({
    ...heldEntryFields,
    mode: v.optional(v.literal("GEOMETRIC")),
    slot: v.optional(placementSlot),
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

export const palletStatus = v.union(
  v.literal("AWAITING_MEASUREMENT"),
  v.literal("AWAITING_PLACEMENT"),
  v.literal("RESERVED"),
  v.literal("STORED"),
);

/** How many pieces each of the jobs on one pallet has. */
export const jobPieces = v.array(
  v.object({ jobId: v.id("stockPackJobs"), pieces: v.number() }),
);

/** What a pallet that somebody packed here keeps about it. */
export const packedPalletFields = {
  /**
   * Somebody packed it here and tapped Full. It is in the warehouse from
   * then on, before it has a place. Never cleared, not even when it ends.
   */
  packedAt: v.optional(v.number()),
  /** Somebody read its height on the painted pole. Never cleared. */
  poleAt: v.optional(v.number()),
  /**
   * It was packed for a job (`stockPalletLines` says which one), or its
   * pieces came off such a pallet. Never cleared.
   */
  ofJob: v.optional(v.literal(true)),
  /** The last time all of it came back from a customer. Never cleared. */
  cameBackAt: v.optional(v.number()),
  /**
   * It came back weeks after its job was done with it. Its lines still say
   * which job it was made for, but none of its pieces are of that job now.
   */
  noJob: v.optional(v.literal(true)),
  /**
   * The machine it still goes to, in the sign of the wall. Missing: ready.
   * Whether it counts depends on the settings, see `model/stock/nextSigns.ts`.
   */
  next: v.optional(
    v.union(v.literal("PRINT"), v.literal("CUT"), v.literal("MIX")),
  ),
  /**
   * Several jobs share it: the pieces of each, which add up to `quantity`.
   * A job stays in it with 0. Missing: all of it is of its one job.
   */
  jobs: v.optional(jobPieces),
  /** The packing bay it was packed at, one of `stockSettings.bays`. */
  bay: v.optional(v.string()),
  /**
   * When the pieces of a job were packed, where that was not when this pallet
   * was: they came from another one. Of several times it is the first.
   */
  jobsPackedAt: v.optional(
    v.array(v.object({ jobId: v.id("stockPackJobs"), at: v.number() })),
  ),
};
