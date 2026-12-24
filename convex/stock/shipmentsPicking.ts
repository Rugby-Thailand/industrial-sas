/**
 * Which pallets a shipment books: the ones picked by hand, then what should
 * leave first for every line. Only reads; the commands write the result.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import {
  isExpired,
  leaveOrder,
  leavesAt,
  pickFor,
  roundPieces,
  shortOf,
  type Leaving,
} from "../model/stock/shipping";
import {
  bookingsOf,
  countsAs,
  type Booked,
  type ShipmentLine,
} from "./shipmentsBooking";
import { activeMove, placeIdOf, type OpenPlace, type Places } from "./places";
import {
  dayOf,
  MAX_PALLETS,
  refused,
  rowOf,
  type StockRefusal,
} from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;

/** Pallets one page or command looks at, of one product and of all. */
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
  readonly buildingId: Id<"storageBuildings">;
  readonly shipmentId?: Id<"stockShipments"> | undefined;
  readonly today: IsoDate;
  readonly places: Places;
  /** Fewer places than usual, for a read that does more than this. */
  readonly maxOpened?: number;
}

/**
 * Finds what should leave next, without opening every place of a building: it
 * goes through the pallets by date and stops as soon as nothing that it has
 * not seen could leave earlier.
 */
export function leavingReader(ctx: TenantFunctionContext, scope: Scope) {
  const { buildingId, shipmentId, today, places, warehouseId } = scope;
  const maxOpened = scope.maxOpened ?? MAX_OPENED;
  /** What the products that come first may have read. */
  let read = 0;
  let cut = false;
  /** No more places are opened. */
  let full = false;
  const opened = new Map<Id<"locations">, OpenPlace>();
  /** The place of a pallet in this building; null: it is in another one. */
  const placeOf = new Map<string, Promise<Id<"locations"> | null>>();
  const lookUp = async (placementId: Id<"finishedGoodsPlacements">) => {
    const placement = await ctx.tenantDb.get<Placement>(
      "finishedGoodsPlacements",
      placementId,
    );
    return placement?.buildingId === buildingId
      ? placeIdOf(ctx, placement)
      : null;
  };
  const day = (at: number) => dayOf(ctx, at);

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
      .upTo(Math.max(0, Math.min(MAX_OF_PRODUCT, MAX_READ - read)));
    read += rows.length;
    cut ||= truncated;
    return rows
      .filter(
        (pallet) =>
          pallet.warehouseId === warehouseId &&
          pallet.retiredAt === undefined &&
          pallet.placementId !== undefined &&
          pallet.holdReason === undefined &&
          !isExpired({ expires: pallet.expiresOn }, today) &&
          (pallet.shipmentId === undefined || pallet.shipmentId === shipmentId),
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

  const open = async (pallets: readonly Pallet[]) => {
    for (const { placementId } of pallets) {
      if (!placementId || placeOf.has(placementId)) continue;
      if (placeOf.size >= MAX_PLACED) {
        cut = full = true;
        break;
      }
      placeOf.set(placementId, lookUp(placementId));
    }
    const found = await Promise.all(
      pallets.map(({ placementId }) => placeOf.get(placementId ?? "")),
    );
    for (const id of new Set(found)) {
      if (!id || opened.has(id)) continue;
      if (opened.size >= maxOpened) {
        cut = full = true;
        return;
      }
      const place = await places.open(id);
      if (place) opened.set(id, place);
    }
  };

  return {
    /** Pallets for one line, after `taken` left. */
    async order(
      line: ShipmentLine,
      taken: ReadonlySet<string>,
    ): Promise<Leaving[]> {
      const list = await candidates(line.productId);
      for (let from = 0; ; from += BATCH) {
        await open(list.slice(from, from + BATCH).map(({ pallet }) => pallet));
        const order = leaveOrder([...opened.values()], {
          productId: line.productId,
          shipmentId,
          today,
          dayOf: day,
          taken,
        });
        const next = list[from + BATCH];
        if (!next || full) return order;
        // Something not looked at yet could leave before the rest of these.
        const later = order.findIndex(({ rank }) => rank > next.rank);
        const sure = later < 0 ? order : order.slice(0, later);
        const { picked, short } = pickFor(
          line,
          sure,
          ({ seat }) => seat.pallet.pieces,
        );
        // More than leaves at once is refused, so nobody needs the rest.
        if (short <= 0 || picked.length > MAX_PALLETS) return sure;
      }
    },
    cut: () => cut,
  };
}
type LeavingReader = ReturnType<typeof leavingReader>;

async function pickLines(
  reader: LeavingReader,
  lines: readonly ShipmentLine[],
  taken: Set<string>,
): Promise<Pick[]> {
  const picks: Pick[] = [];
  for (const line of lines) {
    const order = await reader.order(line, taken);
    const { picked } = pickFor(line, order, ({ seat }) => seat.pallet.pieces);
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
  return picks;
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
      hand.every(({ pallet }) => byHand.includes(pallet._id))
    )
      return {
        picks: booked.map(pickOfBooked),
        short: shortOf(lines, booked.map(countsAs)),
        cut: false,
      };
  }
  const picks: Pick[] = [];
  for (const id of byHand) {
    const pick = await handPick(ctx, scope, id);
    if ("written" in pick) return pick;
    picks.push(pick);
  }
  const reader = leavingReader(ctx, scope);
  picks.push(...(await pickLines(reader, lines, new Set<string>(byHand))));
  return tooBig(lines, picks) ?? plan(lines, picks, reader);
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
  const reader = leavingReader(ctx, { ...scope, shipmentId: shipment._id });
  const taken = new Set<string>(booked.map(({ pallet }) => pallet._id));
  const picks = await pickLines(reader, short, taken);
  if (!picks.length && !more.length) return refused("NOTHING_TO_ADD");
  if (booked.length + picks.length > MAX_PALLETS)
    return refused("SHIPMENT_TOO_BIG", { most: MAX_PALLETS });
  return { more, picks };
}

/** Could any of these lines get something now? For the button on a list. */
export async function canFill(
  reader: LeavingReader,
  lines: readonly ShipmentLine[],
  booked: ReadonlySet<string>,
) {
  for (const line of lines) {
    const one = { ...line, unit: "PALLETS" as const, quantity: 1 };
    if ((await reader.order(one, booked)).length) return true;
  }
  return false;
}
