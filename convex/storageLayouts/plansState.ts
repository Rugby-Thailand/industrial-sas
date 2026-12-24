/**
 * What a layout in code would change in the stored building, and what stops
 * it. The settings screen shows this and `apply` runs it again before every
 * write, so both always agree.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { palletFacts } from "../lib/zoneOccupancy";
import type { HoldRow } from "../model/stock/assemble";
import type { PlaceSettings } from "../model/stock/board";
import type { ClashReason } from "../model/stock/fit";
import { layoutProblems, type LayoutProblem } from "../model/storageMap/checks";
import type { CompiledLayout } from "../model/storageMap/language";
import {
  mayNotFit,
  mustBeEmpty,
  newClash,
  oldCode,
  planChange,
  stoppingProblems,
  type PlaceStock,
  type PlanChange,
  type StoredPlace,
} from "../model/storageMap/planChange";
import {
  compilePlan,
  planRows,
  plansFor,
  type LayoutPlan,
  type MeasuredSizes,
  type PlanRows,
} from "../model/storageMap/plans";

type Db = Pick<TenantDocumentAccess, "get" | "byIndex">;
type Building = Doc<"storageBuildings">;
type Floor = Doc<"storageFloors">;
type Zone = Doc<"storageZones">;
type Position = Doc<"storagePositions">;
type Location = Doc<"locations">;
type Placement = Doc<"finishedGoodsPlacements">;

/** Everything of one kind in a warehouse; more than this refuses the read. */
const MAX_ROWS = 10_000;
const MAX_FLOORS = 50;
/** A place's tickets are counted up to here: the number only informs. */
const MAX_TICKETS = 100;

/** A place of another building that uses a code of the plan. */
export interface CodeClash {
  readonly code: string;
  readonly location: Location;
  /** Null for a place that was only registered by name. */
  readonly building: string | null;
  readonly newCode: string;
}

export type PlanBlock =
  | {
      readonly kind: "HOLDS_PALLETS";
      readonly code: string;
      readonly pallets: number;
    }
  | {
      readonly kind: "HOLDS_TICKETS";
      readonly code: string;
      readonly tickets: number;
    }
  | {
      readonly kind: "PALLETS_DO_NOT_FIT";
      readonly code: string;
      readonly pallets: number;
      readonly reason: ClashReason;
    }
  | {
      readonly kind: "CODE_USED";
      readonly code: string;
      readonly building: string | null;
      readonly newCode: string;
    }
  | { readonly kind: "CODE_ON_OLD_SPOT"; readonly code: string }
  | { readonly kind: "FLOOR_REMOVED"; readonly floor: number }
  | { readonly kind: "LAYOUT_PROBLEM"; readonly problem: LayoutProblem }
  | { readonly kind: "CANNOT_DRAW" };

const STOCK_BLOCKS: ReadonlySet<PlanBlock["kind"]> = new Set([
  "HOLDS_PALLETS",
  "HOLDS_TICKETS",
  "PALLETS_DO_NOT_FIT",
]);
export const isStockBlock = ({ kind }: PlanBlock) => STOCK_BLOCKS.has(kind);

/** The stored building of a plan, with the documents the writer patches. */
export interface StoredRows {
  readonly building: Building | null;
  readonly floors: readonly Floor[];
  readonly zones: ReadonlyMap<string, Zone>;
  readonly locations: ReadonlyMap<string, Location>;
  readonly drawing: Doc<"storageLayoutDrawings"> | null;
  readonly measurements: readonly Doc<"storageMeasurements">[];
}

export interface PlanAssessment {
  readonly plan: LayoutPlan;
  readonly stored: StoredRows;
  readonly measured: MeasuredSizes;
  /** Null when the plan cannot be drawn with the measured sizes. */
  readonly drawn: {
    readonly layout: CompiledLayout;
    readonly rows: PlanRows;
    readonly change: PlanChange;
    readonly problems: readonly LayoutProblem[];
  } | null;
  readonly blocks: readonly PlanBlock[];
  readonly clashes: readonly CodeClash[];
  /** Places registered by name in this building that the plan now draws. */
  readonly registered: ReadonlyMap<string, Location>;
}

const equals = (field: string, value: unknown) => ({ field, value });

/** The plans of the active warehouse. */
export function warehousePlans(ctx: TenantFunctionContext) {
  const { organization, warehouse } = ctx.tenant;
  return plansFor({
    clerkOrganizationId: organization.clerkOrganizationId,
    warehouseCode: warehouse?.code ?? "",
    localSeed: process.env.ALLOW_LOCAL_TEST_SEED === "true",
  });
}

/** Every `locations` row of the warehouse: any of them may use a code. */
export const warehouseLocations = (db: Db, warehouseId: string) =>
  db
    .byIndex<Location>("locations", "by_orgId_warehouseId_code", [
      equals("warehouseId", warehouseId),
    ])
    .all(MAX_ROWS);

/** The exact positions in use inside an area from before layouts were code. */
export const exactPositions = async (db: Db, zoneId: string) =>
  (
    await db
      .byIndex<Position>("storagePositions", "by_orgId_zoneId_status_code", [
        equals("zoneId", zoneId),
        equals("status", "ACTIVE"),
      ])
      .all(MAX_ROWS)
  ).filter((position) => !position.isDefault);

async function storedRows(
  db: Db,
  warehouseId: string,
  code: string,
  locations: readonly Location[],
): Promise<StoredRows> {
  const building = await db
    .byIndex<Building>("storageBuildings", "by_orgId_warehouseId_code", [
      equals("warehouseId", warehouseId),
      equals("code", code),
    ])
    .unique();
  if (!building)
    return {
      building,
      floors: [],
      zones: new Map(),
      locations: new Map(),
      drawing: null,
      measurements: [],
    };
  const own = [equals("buildingId", building._id)];
  const [floors, zones, drawing, measurements] = await Promise.all([
    db
      .byIndex<Floor>("storageFloors", "by_orgId_buildingId_floorNumber", own)
      .all(MAX_FLOORS),
    db
      .byIndex<Zone>("storageZones", "by_orgId_buildingId_code", own)
      .all(MAX_ROWS),
    db
      .byIndex<Doc<"storageLayoutDrawings">>(
        "storageLayoutDrawings",
        "by_orgId_buildingId",
        own,
      )
      .unique(),
    db
      .byIndex<Doc<"storageMeasurements">>(
        "storageMeasurements",
        "by_orgId_buildingId_measureId",
        own,
      )
      .all(MAX_ROWS),
  ]);
  const used = new Set<string>(zones.map((zone) => zone.locationId));
  return {
    building,
    floors,
    zones: new Map(zones.map((zone) => [zone._id, zone])),
    locations: new Map(
      locations.filter((l) => used.has(l._id)).map((l) => [l._id, l]),
    ),
    drawing,
    measurements,
  };
}

async function storedPlaces(
  db: Db,
  stored: StoredRows,
): Promise<StoredPlace[]> {
  const floors = new Map(stored.floors.map((f) => [f._id, f.floorNumber]));
  return Promise.all(
    [...stored.zones.values()].map(async (zone) => {
      const location = stored.locations.get(zone.locationId);
      const simple = zone.mode === undefined || zone.mode === "SIMPLE";
      const active = zone.status === "ACTIVE";
      return {
        zoneId: zone._id,
        locationId: zone.locationId,
        code: zone.code,
        floor: floors.get(zone.floorId) ?? null,
        active,
        located:
          location?.status === "ACTIVE" &&
          location.buildingId === zone.buildingId &&
          location.floorId === zone.floorId,
        simple,
        spots:
          simple || !active ? 0 : (await exactPositions(db, zone._id)).length,
        row: zone,
      };
    }),
  );
}

/** Pallets that stand on a place or have it reserved. */
async function heldPlacements(db: Db, zoneId: string) {
  const [reserved, stored] = await Promise.all(
    ["RESERVED", "STORED"].map((status) =>
      db
        .byIndex<Placement>(
          "finishedGoodsPlacements",
          "by_orgId_zoneId_status",
          [equals("zoneId", zoneId), equals("status", status)],
        )
        .all(MAX_ROWS),
    ),
  );
  return [...reserved!, ...stored!];
}

const LIVE = { field: "voided", value: undefined, missing: true } as const;
const IN_STOCK = {
  field: "shippedAt",
  value: undefined,
  missing: true,
} as const;

/** Job tickets in stock on each of these places. */
async function ticketCounts(
  db: Db,
  warehouseId: string,
  places: readonly StoredPlace[],
  stored: StoredRows,
) {
  type Scan = Doc<"finishedGoodsJobScans">;
  const counts = new Map(
    await Promise.all(
      places.map(async ({ zoneId, locationId }) => {
        const { rows } = await db
          .byIndex<Scan>(
            "finishedGoodsJobScans",
            "by_orgId_zoneId_voided_shippedAt_createdAt",
            [equals("zoneId", zoneId), LIVE, IN_STOCK],
          )
          .upTo(MAX_TICKETS);
        return [locationId, rows.length] as const;
      }),
    ),
  );
  // A place that was first registered by name (only those rows carry a
  // version) may still have tickets from before it was drawn: they name its
  // location and no zone.
  const registered = new Set(
    places
      .map(({ locationId }) => locationId)
      .filter((id) => stored.locations.get(id)?.version !== undefined),
  );
  if (registered.size) {
    const scans = await db
      .byIndex<Scan>(
        "finishedGoodsJobScans",
        "by_orgId_warehouseId_voided_shippedAt_createdAt",
        [equals("warehouseId", warehouseId), LIVE, IN_STOCK],
      )
      .all(MAX_ROWS);
    for (const { zoneId, locationId } of scans)
      if (!zoneId && locationId && registered.has(locationId))
        counts.set(locationId, (counts.get(locationId) ?? 0) + 1);
  }
  return counts;
}

async function placeSettings(db: Db, buildingId: string) {
  const rows = await db
    .byIndex<Doc<"stockPlaceSettings">>(
      "stockPlaceSettings",
      "by_orgId_buildingId",
      [equals("buildingId", buildingId)],
    )
    .all(MAX_ROWS);
  return new Map(
    rows.map((row): [string, PlaceSettings] => [
      row.locationId,
      {
        pw: row.palletWidthMm,
        pd: row.palletDepthMm,
        ph: row.palletHeightMm,
        high: row.stackHigh,
      },
    ]),
  );
}

const holdOf = (row: Placement): HoldRow => ({
  id: row._id,
  palletId: row.palletId,
  zoneId: row.zoneId,
  stored: row.status === "STORED",
  ...(row.mode === "LOCATION_ONLY"
    ? {}
    : {
        slot: row.slot,
        x: row.xMm,
        y: row.yMm,
        z: row.zMm,
        onPalletId: row.supportPalletId,
      }),
});

async function placeStock(
  db: Db,
  placements: readonly Placement[],
): Promise<PlaceStock> {
  const pallets = await Promise.all(
    [...new Set(placements.map(({ palletId }) => palletId))].map((id) =>
      db.get<Doc<"finishedGoodsPallets">>("finishedGoodsPallets", id),
    ),
  );
  return {
    holds: placements.map(holdOf),
    pallets: new Map(
      pallets
        .filter((pallet) => pallet !== null)
        .map((pallet) => {
          const { sizeMm, since, rev } = palletFacts(pallet);
          return [
            pallet._id,
            {
              id: pallet._id,
              code: pallet.code,
              productId: pallet.productId,
              lot: pallet.lot ?? "",
              pieces: pallet.quantity,
              w: sizeMm?.w ?? null,
              d: sizeMm?.d ?? null,
              h: sizeMm?.h ?? null,
              since: since ?? 0,
              rev: rev ?? 0,
            },
          ];
        }),
    ),
  };
}

/** Places whose stock does not allow the change. */
async function stockBlocks(
  db: Db,
  warehouseId: string,
  stored: StoredRows,
  change: PlanChange,
): Promise<PlanBlock[]> {
  const blocks: PlanBlock[] = [];
  const empty = mustBeEmpty(change);
  if (empty.length) {
    const [held, tickets] = await Promise.all([
      Promise.all(empty.map(({ zoneId }) => heldPlacements(db, zoneId))),
      ticketCounts(db, warehouseId, empty, stored),
    ]);
    empty.forEach(({ code, locationId }, i) => {
      if (held[i]!.length)
        blocks.push({ kind: "HOLDS_PALLETS", code, pallets: held[i]!.length });
      const waiting = tickets.get(locationId) ?? 0;
      if (waiting)
        blocks.push({ kind: "HOLDS_TICKETS", code, tickets: waiting });
    });
  }
  const skip = new Set(empty.map(({ zoneId }) => zoneId));
  const tight = mayNotFit(change).filter(
    ({ stored: p }) => !skip.has(p.zoneId),
  );
  if (tight.length && stored.building) {
    const settings = await placeSettings(db, stored.building._id);
    const found = await Promise.all(
      tight.map(async (place): Promise<PlanBlock | null> => {
        const placements = await heldPlacements(db, place.stored.zoneId);
        if (!placements.length) return null;
        const reason = newClash(
          place,
          settings.get(place.stored.locationId) ?? {},
          await placeStock(db, placements),
        );
        return reason
          ? {
              kind: "PALLETS_DO_NOT_FIT",
              code: place.stored.code,
              pallets: placements.length,
              reason,
            }
          : null;
      }),
    );
    blocks.push(...found.filter((block) => block !== null));
  }
  return blocks;
}

/** Codes of new places that some other row of the warehouse already uses. */
async function codeClashes(
  db: Db,
  stored: StoredRows,
  change: PlanChange,
  locations: readonly Location[],
) {
  const byCode = new Map<string, Location[]>();
  for (const location of locations)
    byCode.set(location.code, [...(byCode.get(location.code) ?? []), location]);
  const floors = new Map(stored.floors.map((f) => [f._id, f.floorNumber]));
  const registered = new Map<string, Location>();
  const blocks: PlanBlock[] = [];
  const clashes: CodeClash[] = [];
  const given = new Set<string>();
  for (const { plan } of change.added)
    for (const location of byCode.get(plan.code) ?? []) {
      if (stored.locations.has(location._id)) continue;
      if (
        location.locationType === "NAMED_STORAGE" &&
        stored.building &&
        location.buildingId === stored.building._id &&
        (location.floorId === undefined ||
          floors.get(location.floorId) === plan.floor)
      ) {
        registered.set(plan.code, location);
        continue;
      }
      const at = [equals("locationId", location._id)];
      const zone = await db
        .byIndex<Zone>("storageZones", "by_orgId_locationId", at)
        .first();
      const position = zone
        ? null
        : await db
            .byIndex<Position>("storagePositions", "by_orgId_locationId", at)
            .first();
      const buildingId =
        zone?.buildingId ?? position?.buildingId ?? location.buildingId;
      if (buildingId && buildingId === stored.building?._id) {
        blocks.push({ kind: "CODE_ON_OLD_SPOT", code: plan.code });
        continue;
      }
      const other = buildingId
        ? await db.get<Building>("storageBuildings", buildingId)
        : null;
      const newCode = oldCode(
        plan.code,
        (code) => byCode.has(code) || given.has(code),
      );
      given.add(newCode);
      clashes.push({
        code: plan.code,
        location,
        building: other?.code ?? null,
        newCode,
      });
    }
  blocks.push(
    ...clashes.map(({ code, building, newCode }): PlanBlock => ({
      kind: "CODE_USED",
      code,
      building,
      newCode,
    })),
  );
  return { blocks, clashes, registered };
}

/**
 * Compares one plan with its stored building. `given` replaces the sizes
 * measured on site, to try them before they are saved.
 */
export async function assessPlan(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  plan: LayoutPlan,
  locations: readonly Location[],
  given?: (saved: MeasuredSizes) => MeasuredSizes,
): Promise<PlanAssessment> {
  const db = ctx.tenantDb;
  const stored = await storedRows(
    db,
    warehouseId,
    plan.buildingCode,
    locations,
  );
  const saved: MeasuredSizes = Object.fromEntries(
    stored.measurements.map((row) => [row.measureId, row.value]),
  );
  const measured = given ? given(saved) : saved;
  const base = { plan, stored, measured };
  const layout = compilePlan(plan, measured);
  if (!layout)
    return {
      ...base,
      drawn: null,
      blocks: [{ kind: "CANNOT_DRAW" }],
      clashes: [],
      registered: new Map(),
    };
  const rows = planRows(layout);
  const { building } = stored;
  const change = planChange(
    rows,
    building && {
      active: building.status === "ACTIVE",
      row: building,
      floors: stored.floors,
      places: await storedPlaces(db, stored),
      appliedRevision:
        building.layoutPlan?.key === plan.key
          ? building.layoutPlan.revision
          : undefined,
      drawingRevision: stored.drawing?.revision,
    },
  );
  const problems = layoutProblems(layout);
  const drawn = { layout, rows, change, problems };
  if (change.upToDate)
    return { ...base, drawn, blocks: [], clashes: [], registered: new Map() };
  const [stock, codes] = await Promise.all([
    stockBlocks(db, warehouseId, stored, change),
    codeClashes(db, stored, change, locations),
  ]);
  return {
    ...base,
    drawn,
    clashes: codes.clashes,
    registered: codes.registered,
    blocks: [
      ...stoppingProblems(
        problems,
        layout.measures.some(({ id }) => measured[id] !== undefined),
      ).map((problem): PlanBlock => ({ kind: "LAYOUT_PROBLEM", problem })),
      ...change.floors.removed.map((floor): PlanBlock => ({
        kind: "FLOOR_REMOVED",
        floor,
      })),
      ...stock,
      ...codes.blocks,
    ],
  };
}
