/**
 * The warehouse "Open work" queue: a read-only projection of unfinished
 * finished-goods work, oldest first, so supervisors see stuck units and
 * spaces held by stale reservations or moves.
 *
 * Each group reads a bounded index range and reports truncation instead of
 * scanning the warehouse. Resuming always goes through the existing pallet,
 * storage and move screens, which keep their own owner, revision and
 * physical-confirmation checks; this module writes nothing.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";

const READ = "masterData.storageLayout.read";
/** Oldest rows shown per group; one more row is read to detect truncation. */
export const OPEN_WORK_GROUP_LIMIT = 50;

type Pallet = Doc<"finishedGoodsPallets">;
type Move = Doc<"finishedGoodsMoves">;
type Placement = Doc<"finishedGoodsPlacements">;

export type OpenWorkState =
  | "AWAITING_MEASUREMENT"
  | "AWAITING_PLACEMENT"
  | "RESERVED"
  | "MOVE_RESERVED"
  | "IN_TRANSIT";
export interface OpenWorkLocation {
  readonly role: "SOURCE" | "TARGET" | "RESERVED";
  readonly buildingId: Id<"storageBuildings">;
  readonly buildingCode: string;
  readonly floorId: Id<"storageFloors">;
  readonly floorNumber: number;
  readonly zoneLabel: string | null;
  readonly positionCode: string;
}
export interface OpenWorkRow {
  readonly key: string;
  readonly state: OpenWorkState;
  readonly palletId: Id<"finishedGoodsPallets">;
  readonly palletCode: string;
  readonly quantity: number;
  readonly storageFormat?: NonNullable<Pallet["storageFormat"]>;
  readonly sameSize?: boolean;
  readonly simplePacking?: boolean;
  readonly batchId?: Id<"finishedGoodsBatches">;
  readonly product: {
    readonly _id: Id<"finishedGoodsProducts">;
    readonly sku: string;
    readonly name: string;
  } | null;
  /** When the row entered its current state (or last changed, for units). */
  readonly since: number;
  /** Who holds the space: the move owner, or who reserved the position. */
  readonly owner: {
    readonly name: string | null;
    readonly mine: boolean;
  } | null;
  readonly moveId?: Id<"finishedGoodsMoves">;
  readonly issue?: string;
  /**
   * An in-transit move with no recorded pickup time (older records): its
   * age and order come from when the move was prepared.
   */
  readonly pickupUnknown?: true;
  readonly locations: readonly OpenWorkLocation[];
}

/** Cached, warehouse-checked reads for the queue. */
function readScope(ctx: TenantFunctionContext, warehouseId: Id<"warehouses">) {
  const cache = new Map<string, Promise<unknown>>();
  const get = <T>(table: string, id: string): Promise<T | null> => {
    const key = `${table}:${id}`;
    if (!cache.has(key))
      cache.set(key, ctx.tenantDb.get<never>(table as never, id));
    return cache.get(key) as Promise<T | null>;
  };
  const names = new Map<string, Promise<string | null>>();
  const nameOf = (userId: string) => {
    if (!names.has(userId)) names.set(userId, ctx.members.displayName(userId));
    return names.get(userId)!;
  };
  const product = async (pallet: Pallet) => {
    const row = await get<Doc<"finishedGoodsProducts">>(
      "finishedGoodsProducts",
      pallet.productId,
    );
    return row && row.warehouseId === warehouseId
      ? { _id: row._id, sku: row.sku, name: row.name }
      : null;
  };
  const placementPacking = async (pallet: Pallet) => {
    if (!pallet.preparationBatchId) return {};
    const batch = await get<Doc<"finishedGoodsBatches">>(
      "finishedGoodsBatches",
      pallet.preparationBatchId,
    );
    return batch?.warehouseId === warehouseId &&
      batch.simplePacking !== undefined
      ? { simplePacking: batch.simplePacking }
      : {};
  };
  /** A held placement's building/floor/zone labels, within this warehouse. */
  const location = async (
    placement: Placement | null,
    role: OpenWorkLocation["role"],
  ): Promise<OpenWorkLocation | null> => {
    if (!placement || placement.warehouseId !== warehouseId) return null;
    const [building, floor, zone] = await Promise.all([
      get<Doc<"storageBuildings">>("storageBuildings", placement.buildingId),
      get<Doc<"storageFloors">>("storageFloors", placement.floorId),
      get<Doc<"storageZones">>("storageZones", placement.zoneId),
    ]);
    if (
      !building ||
      building.warehouseId !== warehouseId ||
      !floor ||
      floor.buildingId !== building._id
    )
      return null;
    return {
      role,
      buildingId: building._id,
      buildingCode: building.code,
      floorId: floor._id,
      floorNumber: floor.floorNumber,
      zoneLabel: zone?.warehouseId === warehouseId ? zone.label : null,
      positionCode: placement.positionCode,
    };
  };
  return { get, nameOf, product, location, placementPacking };
}

const unitFields = (pallet: Pallet) => ({
  palletId: pallet._id,
  palletCode: pallet.code,
  quantity: pallet.quantity,
  ...(pallet.storageFormat ? { storageFormat: pallet.storageFormat } : {}),
  ...(pallet.sameSize !== undefined ? { sameSize: pallet.sameSize } : {}),
  ...(pallet.preparationBatchId ? { batchId: pallet.preparationBatchId } : {}),
});

export const openWork = queryWithOrg({
  args: { warehouseId: v.id("warehouses") },
  returns: v.any(),
  permissionCode: READ,
  target: { table: "finishedGoodsPallets" },
  warehouseId: (a) => a.warehouseId,
  handler: async (ctx, args) => {
    const { warehouseId } = args;
    const actor = ctx.tenant.actor._id;
    const scope = readScope(ctx, warehouseId);
    const owner = async (userId: Id<"users">) => ({
      name: await scope.nameOf(userId),
      mine: userId === actor,
    });
    const units = (status: Pallet["status"]) =>
      ctx.tenantDb
        .byIndex<Pallet>(
          "finishedGoodsPallets",
          "by_orgId_warehouseId_status_retiredAt_updatedAt",
          [
            { field: "warehouseId", value: warehouseId },
            { field: "status", value: status },
            { field: "retiredAt", value: undefined, missing: true },
          ],
        )
        .take(OPEN_WORK_GROUP_LIMIT + 1, "asc");
    // Prepared moves are oldest by preparation (creation); moves in transit
    // by actual pickup time, older records without one first.
    const moves = (status: "RESERVED" | "IN_TRANSIT") =>
      ctx.tenantDb
        .byIndex<Move>(
          "finishedGoodsMoves",
          status === "IN_TRANSIT"
            ? "by_orgId_warehouseId_status_pickedUpAt"
            : "by_orgId_warehouseId_status",
          [
            { field: "warehouseId", value: warehouseId },
            { field: "status", value: status },
          ],
        )
        .take(OPEN_WORK_GROUP_LIMIT + 1, "asc");
    const [measuring, placing, reserving, moveReserved, moving] =
      await Promise.all([
        units("AWAITING_MEASUREMENT"),
        units("AWAITING_PLACEMENT"),
        units("RESERVED"),
        moves("RESERVED"),
        moves("IN_TRANSIT"),
      ]);
    const awaiting = (
      rows: readonly Pallet[],
      state: OpenWorkState,
    ): Promise<OpenWorkRow[]> =>
      Promise.all(
        rows.slice(0, OPEN_WORK_GROUP_LIMIT).map(async (pallet) => {
          const [product, packing] = await Promise.all([
            scope.product(pallet),
            state === "AWAITING_PLACEMENT"
              ? scope.placementPacking(pallet)
              : {},
          ]);
          return {
            key: `unit:${pallet._id}`,
            state,
            ...unitFields(pallet),
            ...packing,
            product,
            since: pallet.updatedAt,
            owner: null,
            locations: [],
          };
        }),
      );
    const reserved: Promise<OpenWorkRow[]> = Promise.all(
      reserving.slice(0, OPEN_WORK_GROUP_LIMIT).map(async (pallet) => {
        const placement = pallet.placementId
          ? await scope.get<Placement>(
              "finishedGoodsPlacements",
              pallet.placementId,
            )
          : null;
        const held =
          placement?.palletId === pallet._id && placement.status === "RESERVED"
            ? placement
            : null;
        const where = await scope.location(held, "RESERVED");
        return {
          key: `unit:${pallet._id}`,
          state: "RESERVED" satisfies OpenWorkState,
          ...unitFields(pallet),
          product: await scope.product(pallet),
          since: held?.createdAt ?? pallet.updatedAt,
          owner: held ? await owner(held.createdByUserId) : null,
          locations: where ? [where] : [],
        };
      }),
    );
    const moveRows = async (rows: readonly Move[]): Promise<OpenWorkRow[]> =>
      (
        await Promise.all(
          rows.map(async (move): Promise<OpenWorkRow | null> => {
            const pallet = await scope.get<Pallet>(
              "finishedGoodsPallets",
              move.palletId,
            );
            if (
              !pallet ||
              pallet.warehouseId !== warehouseId ||
              pallet.retiredAt
            )
              return null;
            const [source, target] = await Promise.all([
              scope.get<Placement>(
                "finishedGoodsPlacements",
                move.sourcePlacementId,
              ),
              scope.get<Placement>(
                "finishedGoodsPlacements",
                move.targetPlacementId,
              ),
            ]);
            const locations = (
              await Promise.all([
                scope.location(
                  source?.palletId === pallet._id ? source : null,
                  "SOURCE",
                ),
                scope.location(
                  target?.palletId === pallet._id ? target : null,
                  "TARGET",
                ),
              ])
            ).filter((where) => where !== null);
            const inTransit = move.status === "IN_TRANSIT";
            return {
              key: `move:${move._id}`,
              state: inTransit ? "IN_TRANSIT" : "MOVE_RESERVED",
              ...unitFields(pallet),
              product: await scope.product(pallet),
              moveId: move._id,
              since: inTransit
                ? (move.pickedUpAt ?? move.createdAt)
                : move.createdAt,
              ...(inTransit && move.pickedUpAt === undefined
                ? { pickupUnknown: true as const }
                : {}),
              owner: await owner(move.ownerUserId),
              ...(move.issue ? { issue: move.issue } : {}),
              locations,
            };
          }),
        )
      ).filter((row): row is OpenWorkRow => row !== null);
    const [measure, place, reservedRows, reservedMoves, movingRows] =
      await Promise.all([
        awaiting(measuring, "AWAITING_MEASUREMENT"),
        awaiting(placing, "AWAITING_PLACEMENT"),
        reserved,
        moveRows(moveReserved.slice(0, OPEN_WORK_GROUP_LIMIT)),
        moveRows(moving.slice(0, OPEN_WORK_GROUP_LIMIT)),
      ]);
    // Moves with a reported issue are listed under Issues, not their state.
    // Issues are found only among the moves read, so a cut-off move window
    // also makes Issues partial.
    const withIssue = [...reservedMoves, ...movingRows]
      .filter((row) => row.issue !== undefined)
      .sort((a, b) => a.since - b.since);
    const windowTruncated =
      moveReserved.length > OPEN_WORK_GROUP_LIMIT ||
      moving.length > OPEN_WORK_GROUP_LIMIT;
    return {
      groups: {
        measure,
        place,
        reserved: [
          ...reservedRows,
          ...reservedMoves.filter((row) => row.issue === undefined),
        ].sort((a, b) => a.since - b.since),
        moving: movingRows.filter((row) => row.issue === undefined),
        issue: withIssue,
      },
      /** Each kind is read oldest first, at most this many per kind. */
      limit: OPEN_WORK_GROUP_LIMIT,
      truncated: {
        measure: measuring.length > OPEN_WORK_GROUP_LIMIT,
        place: placing.length > OPEN_WORK_GROUP_LIMIT,
        reserved:
          reserving.length > OPEN_WORK_GROUP_LIMIT ||
          moveReserved.length > OPEN_WORK_GROUP_LIMIT,
        moving: moving.length > OPEN_WORK_GROUP_LIMIT,
        issue: windowTruncated,
      },
    };
  },
});
