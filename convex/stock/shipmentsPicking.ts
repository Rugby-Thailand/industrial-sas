/**
 * Which pallets a shipment books: the ones picked by hand, then what should
 * leave first for every line. Only reads; the commands write the result.
 */
import type { Doc, Id } from "../_generated/dataModel";
import {
  MAX_OPEN_PALLET_JOBS,
  openPalletJobs,
  orderedPalletJobs,
  undatedPalletJobs,
} from "../lib/palletJobs";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import { nextSignOf, type NextSign } from "../model/stock/nextSigns";
import {
  isExpired,
  leaveOrder,
  leavesAt,
  pickFor,
  roundPieces,
  shortOf,
  stackOf,
  type Leaving,
} from "../model/stock/shipping";
import {
  bookingsOf,
  countsAs,
  notFinished,
  type Booked,
  type ShipmentLine,
} from "./shipmentsBooking";
import { customerIdOf } from "./customerFloor";
import { stockRules } from "./rules";
import {
  goesWhole,
  isOfOtherOrder,
  keptHere,
  mayHaveJob,
  ownerReader,
  wholeOnly,
} from "./palletJobs";
import { activeMove, placeIdOf, type OpenPlace, type Places } from "./places";
import {
  dayOf,
  MAX_PALLETS,
  refused,
  rowOf,
  type StockRefusal,
} from "./shared";

type Job = Doc<"stockPackJobs">;
type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;

/**
 * Pallets one page or command looks at, of one product and of all. See
 * `products` in `Scope` for how several products share them.
 */
const MAX_OF_PRODUCT = 1_500;
const MAX_READ = 8_000;
const MAX_OPENED = 300;
/** Pallets whose place is looked up: each is a read of its own. */
const MAX_PLACED = 2_000;
const BATCH = 40;

export interface Pick {
  readonly palletId: Id<"finishedGoodsPallets">;
  readonly code: string;
  readonly productId: Id<"finishedGoodsProducts">;
  /** What is on the pallet now. */
  readonly onPallet: number;
  /** Only this many leave; the rest stays. */
  readonly pieces?: number | undefined;
  readonly byHand: boolean;
}
export const piecesOf = (pick: Pick) => pick.pieces ?? pick.onPallet;
export const pickCounts = (pick: Pick) => ({
  productId: pick.productId,
  pieces: piecesOf(pick),
  byHand: pick.byHand,
});
export const pickOfBooked = ({ row, pallet, pieces, part }: Booked): Pick => ({
  palletId: pallet._id,
  code: pallet.code,
  productId: pallet.productId,
  onPallet: pallet.quantity,
  ...(part ? { pieces } : {}),
  byHand: row.byHand,
});

export interface PickPlan {
  readonly picks: readonly Pick[];
  readonly short: readonly ShipmentLine[];
  /** There was more stock than one look can go through. */
  readonly cut: boolean;
}

interface Scope {
  readonly warehouseId: Id<"warehouses">;
  /** Null: wherever it stands in the warehouse. */
  readonly buildingId: Id<"storageBuildings"> | null;
  readonly shipmentId?: Id<"stockShipments"> | undefined;
  readonly today: IsoDate;
  readonly places: Places;
  /**
   * For a customer's order: only what is promised to nobody. A pallet that was
   * packed for a job is that job's, also when the job has a day.
   */
  readonly onlyFree?: boolean | undefined;
  /**
   * So many products are looked for, each once. They share one look, so the
   * first ones leave the last ones their part of it. Left out: who comes first
   * may use all of it.
   */
  readonly products?: number | undefined;
  /** Who gets it. Boxes of another customer's order stay. */
  readonly customerId?: Id<"customers"> | undefined;
  /**
   * It goes to one of our own buildings, where the pieces get a new pallet. No
   * part of a job's pallet may: see `wholeOnly`.
   */
  readonly toBuilding: boolean;
}

/**
 * Finds what should leave next, without opening every place of a building: it
 * goes through the pallets by date and stops as soon as nothing that it has
 * not seen could leave earlier.
 */
export function leavingReader(ctx: TenantFunctionContext, scope: Scope) {
  const {
    buildingId,
    shipmentId,
    today,
    places,
    warehouseId,
    toBuilding,
    onlyFree = false,
    customerId,
    products,
  } = scope;
  /** What the products that come first may have read. */
  let read = 0;
  /** Products of which there was more than was looked at. */
  const cut = new Set<string>();
  /** Those of which a pallet counts as kept because not all jobs are known. */
  const unsure = new Set<string>();
  /** No more places are opened. */
  let full = false;
  let begun = 0;
  const most = { read: MAX_READ, placed: MAX_PLACED, opened: MAX_OPENED };
  /** What this product may use of the look, with what is used already. */
  const begin = () => {
    if (products === undefined) return;
    const others = Math.max(1, products - begun);
    begun += 1;
    full = false;
    const upTo = (all: number, used: number) =>
      used + Math.floor((all - used) / others);
    most.read = upTo(MAX_READ, read);
    most.placed = upTo(MAX_PLACED, placeOf.size);
    most.opened = upTo(MAX_OPENED, opened.size);
  };
  const opened = new Map<Id<"locations">, OpenPlace>();
  interface Spot {
    readonly id: Id<"locations">;
    readonly zoneId: Id<"storageZones">;
  }
  /** The place of a pallet in this building; null: it is in another one. */
  const placeOf = new Map<string, Promise<Spot | null>>();
  const lookUp = async (placementId: Id<"finishedGoodsPlacements">) => {
    const placement = await ctx.tenantDb.get<Placement>(
      "finishedGoodsPlacements",
      placementId,
    );
    return placement &&
      (buildingId === null || placement.buildingId === buildingId)
      ? { id: await placeIdOf(ctx, placement), zoneId: placement.zoneId }
      : null;
  };
  const day = (at: number) => dayOf(ctx, at);
  let signs: Promise<readonly NextSign[]> | undefined;
  /** A customer gets no pallet that still goes to a machine. */
  const holding = () =>
    (signs ??= toBuilding
      ? Promise.resolve([])
      : stockRules(ctx, warehouseId).then(({ nextSigns }) => nextSigns));

  /**
   * Pallets kept for a job without a day or for somebody else's order: none of
   * them is picked by itself, and nothing below them either.
   */
  const kept = new Set<string>();
  let undated: Promise<readonly Job[]> | undefined;
  /** There are more jobs than one read holds, so not all are known. */
  let otherJobs = false;
  /** Products with more jobs that have a day than one read holds. */
  const moreOrders = new Set<string>();
  const keeping = async () => {
    const jobs = onlyFree
      ? await openPalletJobs(ctx.tenantDb, warehouseId)
      : await undatedPalletJobs(ctx.tenantDb, warehouseId).upTo(
          MAX_OPEN_PALLET_JOBS,
        );
    otherJobs = jobs.truncated;
    return jobs.rows;
  };
  /** The pallets of these jobs that are here. */
  const palletsOf = async (jobs: readonly Job[]) => {
    const lines = await Promise.all(
      jobs
        .filter(({ palletsHere }) => palletsHere > 0)
        .map(({ _id }) =>
          ctx.tenantDb
            .byIndex<Doc<"stockPalletLines">>(
              "stockPalletLines",
              "by_orgId_jobId_here_no",
              [
                { field: "jobId", value: _id },
                { field: "here", value: true },
              ],
            )
            .upTo(MAX_OF_PRODUCT),
        ),
    );
    return lines.flatMap(({ rows }) => rows.map(({ palletId }) => palletId));
  };
  const markKept = async (productId: string, rows: readonly Pallet[]) => {
    if (toBuilding || !rows.length) return;
    undated ??= keeping();
    const jobs = (await undated).filter((job) => job.productId === productId);
    for (const id of await palletsOf(jobs)) kept.add(id);
    if (onlyFree) {
      // Then every packed pallet may be somebody's, and none is promised.
      if (otherJobs)
        for (const pallet of rows)
          if (mayHaveJob(pallet) && !kept.has(pallet._id)) {
            kept.add(pallet._id);
            unsure.add(productId);
          }
      return;
    }
    // One that it shares with a job that has a day leaves with that one.
    const owner = ownerReader(ctx);
    for (const pallet of rows)
      if (pallet.jobs && kept.has(pallet._id))
        if ((await owner(pallet))?.day) kept.delete(pallet._id);
    const ordered = await orderedPalletJobs(
      ctx.tenantDb,
      warehouseId,
      productId,
    ).upTo(MAX_OPEN_PALLET_JOBS);
    if (ordered.truncated) moreOrders.add(productId);
    const others = ordered.rows.filter((job) => job.customerId !== customerId);
    for (const id of await palletsOf(others)) kept.add(id);
  };

  /** Pallets whose jobs were looked at one by one. */
  const asked = new Set<string>();
  const ownerOf = ownerReader(ctx);
  /**
   * With more jobs than one read holds, a pallet says itself if it is kept.
   * Only asked of those that would leave. Whether one of these is.
   */
  const markOthers = async (productId: string, order: readonly Leaving[]) => {
    if (onlyFree || toBuilding || (!otherJobs && !moreOrders.has(productId)))
      return false;
    const found = await Promise.all(
      order.map(async ({ seat: { pallet } }) => {
        if (asked.has(pallet.id) || kept.has(pallet.id)) return false;
        asked.add(pallet.id);
        const owner = await ownerOf(
          await ctx.tenantDb.getX<Pallet>("finishedGoodsPallets", pallet.id),
        );
        const stays =
          isOfOtherOrder(owner, customerId) ||
          (owner?.day === null &&
            owner.all.some(({ job }) => job.status === "OPEN"));
        if (stays) kept.add(pallet.id);
        return stays;
      }),
    );
    return found.includes(true);
  };

  const known = new Map<string, ReturnType<typeof readCandidates>>();
  const candidates = (productId: string) => {
    const list = known.get(productId) ?? readCandidates(productId);
    known.set(productId, list);
    return list;
  };
  const readCandidates = async (productId: string) => {
    const { rows, truncated } = await ctx.tenantDb
      .byIndex<Pallet>("finishedGoodsPallets", "by_orgId_productId_status", [
        { field: "productId", value: productId },
        { field: "status", value: "STORED" },
      ])
      .upTo(Math.max(0, Math.min(MAX_OF_PRODUCT, most.read - read)));
    read += rows.length;
    if (truncated) cut.add(productId);
    const unfinished = await holding();
    await markKept(productId, rows);
    return rows
      .filter(
        (pallet) =>
          !kept.has(pallet._id) &&
          pallet.warehouseId === warehouseId &&
          pallet.retiredAt === undefined &&
          pallet.placementId !== undefined &&
          pallet.holdReason === undefined &&
          !isExpired({ expires: pallet.expiresOn }, today) &&
          (pallet.shipmentId === undefined
            ? !nextSignOf(unfinished, pallet)
            : pallet.shipmentId === shipmentId),
      )
      .map((pallet) => ({
        pallet,
        rank: leavesAt(
          {
            expires: pallet.expiresOn,
            since: pallet.arrivedAt ?? pallet.createdAt,
          },
          day,
        ),
      }))
      .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
  };

  const open = async (productId: string, pallets: readonly Pallet[]) => {
    const stop = () => {
      cut.add(productId);
      full = true;
    };
    for (const { placementId } of pallets) {
      if (!placementId || placeOf.has(placementId)) continue;
      if (placeOf.size >= most.placed) {
        stop();
        break;
      }
      placeOf.set(placementId, lookUp(placementId));
    }
    const found = await Promise.all(
      pallets.map(({ placementId }) => placeOf.get(placementId ?? "")),
    );
    for (const spot of found) {
      if (!spot || opened.has(spot.id)) continue;
      const { id, zoneId } = spot;
      if (opened.size >= most.opened) {
        stop();
        return;
      }
      const place = await places.open(id, zoneId);
      if (place) opened.set(id, place);
    }
  };

  /** Pallets among what was opened of which no part may go. */
  const whole = new Set<string>();
  const markWhole = async (pallets: readonly Pallet[]) => {
    const found = await Promise.all(
      pallets.map((pallet) => wholeOnly(ctx, [pallet], toBuilding)),
    );
    for (const pallet of found) if (pallet) whole.add(pallet._id);
  };
  const pick = (line: ShipmentLine, order: readonly Leaving[]) =>
    pickFor(line, order, ({ seat }) => seat.pallet.pieces, {
      is: ({ seat }) => whole.has(seat.pallet.id),
      stack: stackOf,
    });

  return {
    pick,
    /** Pallets for one line, after `taken` left. `all`: not only enough. */
    async order(
      line: ShipmentLine,
      taken: ReadonlySet<string>,
      { all = false }: { readonly all?: boolean } = {},
    ): Promise<Leaving[]> {
      begin();
      const list = await candidates(line.productId);
      for (let from = 0; ; from += BATCH) {
        const batch = list.slice(from, from + BATCH);
        await open(
          line.productId,
          batch.map(({ pallet }) => pallet),
        );
        if (line.unit === "PIECES")
          await markWhole(batch.map(({ pallet }) => pallet));
        const unfinished = await holding();
        const look = () =>
          leaveOrder([...opened.values()], {
            productId: line.productId,
            shipmentId,
            today,
            dayOf: day,
            taken,
            stays: kept,
            unfinished,
          });
        let order = look();
        while (await markOthers(line.productId, order)) order = look();
        const next = list[from + BATCH];
        if (!next || full) return order;
        if (all) continue;
        // Something not looked at yet could leave before the rest of these.
        const later = order.findIndex(({ rank }) => rank > next.rank);
        const sure = later < 0 ? order : order.slice(0, later);
        const { picked, short } = pick(line, sure);
        // More than leaves at once is refused, so nobody needs the rest.
        if (short <= 0 || picked.length > MAX_PALLETS) return sure;
      }
    },
    /** The pallets of a product that are in a spot, as they were read. */
    stored: async (productId: string) =>
      (await candidates(productId)).map(({ pallet }) => pallet),
    cut: () => cut.size > 0,
    /** There may be more of this product than what was found. */
    mayBeMore: (productId: string) =>
      cut.has(productId) || unsure.has(productId),
  };
}
type LeavingReader = ReturnType<typeof leavingReader>;

async function pickLines(
  reader: LeavingReader,
  lines: readonly ShipmentLine[],
  taken: Set<string>,
  toBuilding: boolean,
): Promise<{ readonly picks: Pick[]; readonly problem: StockRefusal | null }> {
  const picks: Pick[] = [];
  let problem: StockRefusal | null = null;
  for (const line of lines) {
    const order = await reader.order(line, taken);
    const { picked, short, tooMuch } = reader.pick(line, order);
    // Not short of goods: only a part of this one would have been enough.
    if (short > 0 && tooMuch)
      problem ??= goesWhole(tooMuch.seat.pallet, toBuilding, "lines");
    for (const { item, pieces } of picked) {
      const { id, code, pieces: onPallet } = item.seat.pallet;
      taken.add(id);
      picks.push({
        palletId: id as Id<"finishedGoodsPallets">,
        code,
        productId: line.productId,
        onPallet,
        ...(pieces === undefined ? {} : { pieces }),
        byHand: false,
      });
    }
  }
  return { picks, problem };
}

/** Why a pallet cannot be picked by hand for this shipment. */
async function handPick(
  ctx: TenantFunctionContext,
  scope: Scope,
  palletId: Id<"finishedGoodsPallets">,
): Promise<Pick | StockRefusal> {
  const pallet = await rowOf<Pallet>(
    ctx,
    "finishedGoodsPallets",
    scope.warehouseId,
    palletId,
  );
  if (!pallet || pallet.retiredAt !== undefined)
    return refused("PALLET_GONE", { pallet: pallet?.code ?? "" }, "byHand");
  const values = { pallet: pallet.code };
  const placement =
    pallet.status === "STORED" && pallet.placementId
      ? await ctx.tenantDb.get<Placement>(
          "finishedGoodsPlacements",
          pallet.placementId,
        )
      : null;
  if (placement?.buildingId !== scope.buildingId)
    return refused("PALLET_NOT_IN_A_SPOT", values, "byHand");
  if (pallet.holdReason !== undefined)
    return refused("PALLET_ON_HOLD", values, "byHand");
  if (isExpired({ expires: pallet.expiresOn }, scope.today))
    return refused("PALLET_EXPIRED", values, "byHand");
  const own =
    pallet.shipmentId !== undefined && pallet.shipmentId === scope.shipmentId;
  if (pallet.shipmentId !== undefined && !own)
    return refused("PALLET_BOOKED", values, "byHand");
  if (!own && (await activeMove(ctx, pallet._id)))
    return refused("PALLET_BEING_MOVED", values, "byHand");
  const unfinished =
    !own && !scope.toBuilding && (await notFinished(ctx, pallet));
  if (unfinished)
    return refused(unfinished.error.code, unfinished.error.values, "byHand");
  if (!scope.toBuilding) {
    const owner = await ownerReader(ctx)(pallet);
    // It counts for its order by its job already.
    if (scope.onlyFree && owner)
      return refused("PALLET_HAS_JOB", values, "byHand");
    if (isOfOtherOrder(owner, scope.customerId))
      return refused("ORDER_SHIPMENT_CUSTOMER", undefined, "byHand");
    const waits = !own && (await keptHere(ctx, owner, "byHand"));
    if (waits) return waits;
  }
  return {
    palletId: pallet._id,
    code: pallet.code,
    productId: pallet.productId,
    onPallet: pallet.quantity,
    byHand: true,
  };
}

const sameLines = (a: readonly ShipmentLine[], b: readonly ShipmentLine[]) =>
  a.length === b.length &&
  a.every((line, i) => {
    const other = b[i]!;
    return (
      line.productId === other.productId &&
      line.unit === other.unit &&
      line.quantity === other.quantity
    );
  });

/**
 * What a shipment with these lines and hand-picked pallets would book. One
 * that asks for the same as before keeps its pallets: some may be loaded.
 */
export async function planPicks(
  ctx: TenantFunctionContext,
  scope: Scope & {
    readonly lines: readonly ShipmentLine[];
    readonly byHand: readonly Id<"finishedGoodsPallets">[];
    readonly was?: Doc<"stockShipments"> | undefined;
  },
): Promise<PickPlan | StockRefusal> {
  const { lines, was } = scope;
  const byHand = [...new Set(scope.byHand)];
  if (byHand.length > MAX_PALLETS)
    return refused("SHIPMENT_TOO_BIG", { most: MAX_PALLETS }, "byHand");
  if (was) {
    const booked = await bookingsOf(ctx, was._id);
    const hand = booked.filter(({ row }) => row.byHand);
    if (
      sameLines(lines, was.lines) &&
      hand.length === byHand.length &&
      hand.every(({ pallet }) => byHand.includes(pallet._id)) &&
      // It went to a customer until now, who can get a part of most pallets.
      !(await splitsWhole(ctx, booked, scope.toBuilding)) &&
      !(await someOfOtherOrder(ctx, booked, scope, was))
    )
      return {
        picks: booked.map(pickOfBooked),
        short: shortOf(lines, booked.map(countsAs)),
        cut: false,
      };
  }
  const picking = { ...scope, onlyFree: was?.orderId !== undefined };
  const picks: Pick[] = [];
  for (const id of byHand) {
    const pick = await handPick(ctx, picking, id);
    if ("written" in pick) return pick;
    picks.push(pick);
  }
  const reader = leavingReader(ctx, picking);
  const found = await pickLines(
    reader,
    lines,
    new Set<string>(byHand),
    scope.toBuilding,
  );
  picks.push(...found.picks);
  return found.problem ?? tooBig(lines, picks) ?? plan(lines, picks, reader);
}

const splitsWhole = (
  ctx: TenantFunctionContext,
  booked: readonly Booked[],
  toBuilding: boolean,
) =>
  wholeOnly(
    ctx,
    booked.flatMap(({ part, pallet }) => (part ? [pallet] : [])),
    toBuilding,
  );

/** It went to somebody else until now, and has boxes of their order. */
async function someOfOtherOrder(
  ctx: TenantFunctionContext,
  booked: readonly Booked[],
  { toBuilding, customerId }: Scope,
  was: Doc<"stockShipments">,
) {
  if (toBuilding || customerIdOf(was.to) === customerId) return false;
  const owner = ownerReader(ctx);
  const owners = await Promise.all(booked.map(({ pallet }) => owner(pallet)));
  return owners.some((one) => isOfOtherOrder(one, customerId));
}

const plan = (
  lines: readonly ShipmentLine[],
  picks: readonly Pick[],
  reader: LeavingReader,
): PickPlan => ({
  picks,
  short: shortOf(lines, picks.map(pickCounts)),
  cut: reader.cut(),
});

/**
 * Everything a shipment asks for has to fit in one change, also what is short
 * now: otherwise it could be filled later but never leave in one go.
 */
function tooBig(lines: readonly ShipmentLine[], picks: readonly Pick[]) {
  const short = shortOf(lines, picks.map(pickCounts));
  const missing = short.reduce(
    (sum, line) => sum + (line.unit === "PALLETS" ? line.quantity : 1),
    0,
  );
  return picks.length + missing > MAX_PALLETS
    ? refused("SHIPMENT_TOO_BIG", { most: MAX_PALLETS }, "lines")
    : null;
}

/** What came in since for a shipment that is short, besides what it has. */
export async function planFill(
  ctx: TenantFunctionContext,
  scope: Omit<Scope, "shipmentId">,
  shipment: Doc<"stockShipments">,
): Promise<
  | {
      /** Bookings of a part of a pallet that can give more. */
      readonly more: readonly { booked: Booked; pieces: number }[];
      readonly picks: readonly Pick[];
    }
  | StockRefusal
> {
  const booked = await bookingsOf(ctx, shipment._id);
  let short = shortOf(shipment.lines, booked.map(countsAs));
  const more: { booked: Booked; pieces: number }[] = [];
  for (const item of booked) {
    const line = short.find(
      ({ productId, unit }) =>
        item.part && unit === "PIECES" && productId === item.pallet.productId,
    );
    if (!line) continue;
    const extra = Math.min(line.quantity, item.pallet.quantity - item.pieces);
    more.push({ booked: item, pieces: roundPieces(item.pieces + extra) });
    short = short.flatMap((other) =>
      other === line
        ? line.quantity > extra
          ? [{ ...line, quantity: roundPieces(line.quantity - extra) }]
          : []
        : [other],
    );
  }
  const reader = leavingReader(ctx, {
    ...scope,
    shipmentId: shipment._id,
    onlyFree: shipment.orderId !== undefined,
  });
  const taken = new Set<string>(booked.map(({ pallet }) => pallet._id));
  const { picks, problem } = await pickLines(
    reader,
    short,
    taken,
    scope.toBuilding,
  );
  if (!picks.length && !more.length)
    return problem ?? refused("NOTHING_TO_ADD");
  if (booked.length + picks.length > MAX_PALLETS)
    return refused("SHIPMENT_TOO_BIG", { most: MAX_PALLETS });
  return { more, picks };
}
