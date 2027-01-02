/**
 * The one way stock changes. `stockCommand` runs a change inside the shared
 * write envelope (request id, replay, audit) and records what it wrote. From
 * that it makes the history entry, the pages it shows on, the daily numbers
 * the reports read and what undoing needs.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { batchUnitsChanged, command } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { TenantTableName } from "../lib/tenantDb";
import { ON_PALLET } from "../model/stock/oldSheets";
import { roundPieces } from "../model/stock/shipping";
import { undoRecord } from "../model/stock/undo";
import { byWhom } from "./byWhom";
import { followCodes } from "./driverEnding";
import { followJobs, ordersOf } from "./followJobs";
import { activeCountLines, keptStill, placeIdOf } from "./places";
import { tellOrders } from "./ordersTold";
import { followPlans, type PlanFollowed } from "./plansFollowing";
import { followRoad } from "./question";
import { readOnce } from "./readOnce";
import { changesOf, recordWrites, type RecordedChange } from "./recorder";
import { dayOf, rollBack, type StockRefusal } from "./shared";
import { goneByTruck } from "./shipmentsBooking";

type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type History = Doc<"stockHistory">;
export type HistoryLine = History["lines"][number];
export type HistoryKind = History["kind"];

/** What people read about a change, and which building's book it is in. */
export interface StockEvent {
  readonly buildingId: Id<"storageBuildings">;
  readonly kind: HistoryKind;
  /** `<pallets|flows|counts>.<message>`, see `historyText` in the schema. */
  readonly key: string;
  readonly values?: Readonly<Record<string, string | number>>;
  /** A code of the reason lists, or what somebody typed. */
  readonly reason?: string;
  /** Pallets that each have their own, when `reason` names several. */
  readonly reasonOf?: ReadonlyMap<Id<"finishedGoodsPallets">, string>;
  /** Customer, supplier, team or building. */
  readonly party?: string;
  /** Goods that were not on a pallet here, such as lost on the way. */
  readonly lines?: readonly Omit<HistoryLine, "value">[];
  /** Pallets it is about although it did not write them. */
  readonly about?: readonly Id<"finishedGoodsPallets">[];
  /** The job that is done with this change. */
  readonly endedJob?: History["endedJob"];
  /** The job that was made of its paper sheets with this change. */
  readonly fromSheets?: History["fromSheets"];
  /** Jobs that were done with fewer, and are not with this change. */
  readonly openedJobs?: History["openedJobs"] | undefined;
  /** A customer's order did it, so it is changed there and not undone here. */
  readonly byOrder?: true;
}

export interface StockChange {
  /** The record the command is about; its table is the command's. */
  readonly documentId: string;
  /** Left out for a step nobody looks up later, such as ticking a pallet. */
  readonly event?: StockEvent;
  readonly answer?: ChangeAnswer;
}

/** What some changes answer besides the record they are about. */
export interface ChangeAnswer {
  /** So many could not be done in this change. */
  readonly left?: number;
  /** Fetched straight onto the truck: the waiting area took no more. */
  readonly straight?: number;
  /** So many more fit on this truck. */
  readonly room?: number;
  /** Pallets left as they are, as they changed since they were counted. */
  readonly skipped?: number;
  /** The revision of the record after this change. */
  readonly rev?: number;
  /** Of the settings after this change. */
  readonly version?: number;
  /** Found on a place without room: they wait for another one. */
  readonly waiting?: number;
  /** The delivery note of what left. */
  readonly dispatchId?: string;
  readonly deliveryIds?: string[];
  /** The new pallets, waiting for a place. */
  readonly palletIds?: string[];
}

export type StockOutcome =
  | (ChangeAnswer & {
      readonly written: true;
      readonly documentId: string;
      readonly replayed: boolean;
      /** For "Undo". Left out when the change is in no book. */
      readonly historyId?: string;
    })
  | StockRefusal;

/** An undo row stays far below Convex's 1 MiB per document. */
const MAX_UNDO_LENGTH = 700_000;
const MAX_LISTED = 100;

export async function stockCommand(
  ctx: TenantFunctionContext,
  args: { warehouseId: Id<"warehouses">; requestId: string },
  operation: `stock.${string}`,
  table: TenantTableName,
  run: (ctx: TenantFunctionContext) => Promise<StockRefusal | StockChange>,
): Promise<StockOutcome> {
  return answered(
    await command(ctx, args, operation, table, () =>
      recordedChange(
        { ...ctx, tenantDb: readOnce(ctx.tenantDb) },
        args.warehouseId,
        run,
      ),
    ),
  );
}

/** What a command answers, with what its change says at the top. */
export function answered(
  outcome: Awaited<ReturnType<typeof command>>,
): StockOutcome {
  if (!outcome.written) return outcome;
  const { documentId, replayed, answer } = outcome;
  return { written: true, documentId, replayed, ...answer };
}

/**
 * One change with its entry in the book, inside a command. `stockCommand` is
 * one of these; a command that does several things that can each be undone
 * runs one for each.
 */
export async function recordedChange(
  own: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  run: (ctx: TenantFunctionContext) => Promise<StockRefusal | StockChange>,
) {
  const recorder = recordWrites(own.tenantDb);
  const result = await run({ ...own, tenantDb: recorder.db });
  if ("written" in result) {
    // A refusal says that nothing was done, so it never keeps a write.
    const { code, values, field } = result.error;
    return recorder.wrote() ? rollBack(code, values, field) : result;
  }
  const changes = recorder.changes();
  const places = await placesOf(own, changes);
  await refuseCountedPlaces(own, places);
  const { documentId, event } = result;
  await followBatches(own, changes);
  const turned = await followJobs(own, changes, {
    kind: event?.kind,
    orders: ordersOf(event),
  });
  const byHand = await Promise.all(
    [...recorder.jobIds()].map((id) =>
      own.tenantDb.getX<Doc<"stockPackJobs">>("stockPackJobs", id),
    ),
  );
  await tellOrders(
    own,
    byHand.flatMap(({ orderId }) => orderId ?? []),
  );
  const plans = await followPlans(own, warehouseId, {
    jobIds: [...recorder.jobIds(), ...turned],
  });
  await followCodes(own, warehouseId, changes, { plans: plans.length > 0 });
  await followRoad(own, changes);
  const historyId =
    event &&
    (await writeHistory(own, warehouseId, documentId, event, changes, [
      ...places.keys(),
    ]));
  await tellPlans(own, warehouseId, plans);
  const answer = { ...result.answer, ...(historyId ? { historyId } : {}) };
  return { documentId, answer };
}

/** Plans that changed by themselves are in the book, right after the reason. */
export async function tellPlans(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  plans: readonly PlanFollowed[],
) {
  for (const { planId, event } of plans)
    await writeHistory(ctx, warehouseId, planId, event, [], []);
}

/** Every place a change touched, and whether pallets came or left there. */
async function placesOf(
  ctx: TenantFunctionContext,
  changes: readonly RecordedChange[],
) {
  const places = new Map<Id<"locations">, boolean>();
  const gone = await goneByTruck(ctx, changes);
  for (const { before, after } of changesOf<Placement>(
    changes,
    "finishedGoodsPlacements",
  )) {
    const id = await placeIdOf(ctx, after);
    const stood = before?.status === "STORED";
    const moved =
      stood !== (after.status === "STORED") && !gone.has(after.palletId);
    places.set(id, places.get(id) || moved);
  }
  return places;
}

/**
 * Nothing moves in or out of a place that somebody asked to keep still until
 * it is counted. Commands check places they put something on; this catches
 * every other way in or out.
 */
export async function refuseCountedPlaces(
  ctx: TenantFunctionContext,
  places: ReadonlyMap<Id<"locations">, boolean>,
) {
  for (const [id, moved] of places) {
    if (!moved || !(await activeCountLines(ctx, id)).some(keptStill)) continue;
    const location = await ctx.tenantDb.get<Doc<"locations">>("locations", id);
    rollBack("PLACE_BEING_COUNTED", { place: location?.code ?? "" });
  }
}

/** Packing batches keep describing the units that are still here. */
export async function followBatches(
  ctx: TenantFunctionContext,
  changes: readonly RecordedChange[],
) {
  const left = new Map<Id<"finishedGoodsBatches">, number>();
  const live = (pallet: Pallet | null) =>
    pallet && pallet.retiredAt === undefined ? pallet.quantity : 0;
  for (const { before, after } of changesOf<Pallet>(
    changes,
    "finishedGoodsPallets",
  )) {
    const batchId = after.preparationBatchId;
    const gone = live(before) - live(after);
    if (batchId && gone) left.set(batchId, (left.get(batchId) ?? 0) + gone);
  }
  for (const [batchId, quantity] of left)
    if (quantity) await batchUnitsChanged(ctx, batchId, quantity);
}

export const inStock = (pallet: Pallet | null): pallet is Pallet =>
  pallet !== null &&
  pallet.retiredAt === undefined &&
  pallet.transferId === undefined;

/** What a change did to the stock, by product, lot and reason. */
function linesOf(
  changes: readonly RecordedChange[],
  event: StockEvent,
): (Omit<HistoryLine, "value"> & { lotId?: Id<"stockLots"> })[] {
  const sums = new Map<string, ReturnType<typeof linesOf>[number]>();
  const add = (
    line: Omit<HistoryLine, "value"> & { lotId?: Id<"stockLots"> },
  ) => {
    // A count can miss and find the same lot; both have to stay visible.
    const side = event.kind === "COUNTED" ? Math.sign(line.pieces) : 0;
    const key = `${line.productId}|${line.lot ?? ""}|${side}|${line.reason ?? ""}`;
    const sum = sums.get(key);
    sums.set(
      key,
      sum
        ? {
            ...sum,
            pallets: sum.pallets + line.pallets,
            pieces: roundPieces(sum.pieces + line.pieces),
          }
        : line,
    );
  };
  for (const { before, after } of changesOf<Pallet>(
    changes,
    "finishedGoodsPallets",
  )) {
    const had = inStock(before) ? before.quantity : 0;
    const has = inStock(after) ? after.quantity : 0;
    const pallets = Number(inStock(after)) - Number(inStock(before));
    if (had === has && !pallets) continue;
    const reason = event.reasonOf?.get(after._id);
    add({
      productId: after.productId,
      ...(after.lot === undefined ? {} : { lot: after.lot }),
      ...(after.lotId === undefined ? {} : { lotId: after.lotId }),
      ...(reason === undefined ? {} : { reason }),
      pallets,
      pieces: roundPieces(has - had),
    });
  }
  for (const line of event.lines ?? []) add(line);
  return [...sums.values()].filter((line) => line.pieces || line.pallets);
}

/** Baht per piece: the lot's cost, else the product's usual one, else 0. */
export async function unitCostOf(
  ctx: TenantFunctionContext,
  productId: string,
  lotId?: string,
) {
  const lot = lotId
    ? await ctx.tenantDb.get<Doc<"stockLots">>("stockLots", lotId)
    : null;
  if (lot?.unitCost !== undefined) return lot.unitCost;
  const product = await ctx.tenantDb
    .byIndex<Doc<"stockProducts">>("stockProducts", "by_orgId_productId", [
      { field: "productId", value: productId },
    ])
    .unique();
  return product?.unitCost ?? 0;
}

async function writeHistory(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  documentId: string,
  event: StockEvent,
  changes: readonly RecordedChange[],
  places: readonly Id<"locations">[],
) {
  const db = ctx.tenantDb;
  const now = Date.now();
  const lines: HistoryLine[] = [];
  const lots = new Set<string>();
  for (const { lotId, ...line } of linesOf(changes, event)) {
    if (lotId) lots.add(lotId);
    const cost = await unitCostOf(ctx, line.productId, lotId);
    lines.push({
      ...line,
      // Adding 0 turns -0 into 0.
      value: Math.round(line.pieces * cost * 100) / 100 + 0,
    });
  }
  const pallets = changesOf<Pallet>(changes, "finishedGoodsPallets");
  const touched = new Set<Id<"finishedGoodsPallets">>([
    ...pallets.map(({ after }) => after._id),
    ...changesOf<Placement>(changes, "finishedGoodsPlacements").map(
      ({ after }) => after.palletId,
    ),
    ...(event.about ?? []),
  ]);
  const undoId = await writeUndo(ctx, warehouseId, changes);
  const historyId = await db.insert("stockHistory", {
    warehouseId,
    buildingId: event.buildingId,
    kind: event.kind,
    text: { key: event.key, values: { ...event.values } },
    ...(event.reason === undefined ? {} : { reason: event.reason }),
    ...(event.party === undefined ? {} : { party: event.party }),
    at: now,
    ...byWhom(ctx),
    lines,
    palletIds: [...touched].slice(0, MAX_LISTED),
    locationIds: places.slice(0, MAX_LISTED),
    ...(undoId ? { undoId } : {}),
    ...(event.endedJob ? { endedJob: event.endedJob } : {}),
    ...(event.fromSheets ? { fromSheets: event.fromSheets } : {}),
    ...(event.openedJobs?.length ? { openedJobs: event.openedJobs } : {}),
    ...(event.byOrder ? { byOrder: event.byOrder } : {}),
  });
  const subjects = new Set<string>([
    documentId,
    ...places.slice(0, MAX_LISTED),
    ...[...touched].slice(0, MAX_LISTED),
    ...pallets.map(({ after }) => after.productId),
    ...lines.map((line) => line.productId),
    ...lots,
  ]);
  for (const subject of subjects)
    await db.insert("stockHistorySubjects", {
      warehouseId,
      historyId,
      subject,
      at: now,
    });
  await addToDays(ctx, { ...event, warehouseId, at: now, lines }, 1);
  return historyId;
}

async function writeUndo(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  changes: readonly RecordedChange[],
) {
  const records = changes.flatMap(({ table, id, before, after }) => {
    const record = undoRecord(table, id, before, after);
    return record ? [record] : [];
  });
  const length = records.reduce((sum, r) => sum + r.before.length + 120, 0);
  if (!records.length || length > MAX_UNDO_LENGTH) return undefined;
  return ctx.tenantDb.insert("stockHistoryUndo", { warehouseId, records });
}

/** Adds an entry to its day's numbers, or takes it off again (-1). */
export async function addToDays(
  ctx: TenantFunctionContext,
  entry: Pick<History, "warehouseId" | "buildingId" | "kind" | "at" | "lines"> &
    Partial<Record<"reason" | "fromSheets", string | undefined>>,
  sign: 1 | -1,
) {
  const db = ctx.tenantDb;
  const day = dayOf(ctx, entry.at);
  // Old sheets that became pallets were here before: reports tell them apart.
  const shared = entry.reason ?? (entry.fromSheets ? ON_PALLET : "");
  for (const line of entry.lines) {
    const reason = line.reason ?? shared;
    // Pieces a count found are not less of a loss: they get their own row.
    const kind: HistoryKind =
      entry.kind === "COUNTED" && line.pieces > 0 ? "FOUND" : entry.kind;
    const row = await db
      .byIndex<Doc<"stockDailyFlow">>(
        "stockDailyFlow",
        "by_orgId_buildingId_productId_day_kind_reason",
        [
          { field: "buildingId", value: entry.buildingId },
          { field: "productId", value: line.productId },
          { field: "day", value: day },
          { field: "kind", value: kind },
          { field: "reason", value: reason },
        ],
      )
      .unique();
    const sums = {
      pallets: (row?.pallets ?? 0) + sign * line.pallets,
      pieces: roundPieces((row?.pieces ?? 0) + sign * line.pieces),
      value:
        Math.round(((row?.value ?? 0) + sign * (line.value ?? 0)) * 100) / 100,
    };
    if (row) await db.patch("stockDailyFlow", row._id, sums);
    else
      await db.insert("stockDailyFlow", {
        warehouseId: entry.warehouseId,
        buildingId: entry.buildingId,
        day,
        productId: line.productId,
        kind,
        reason,
        ...sums,
      });
  }
}
