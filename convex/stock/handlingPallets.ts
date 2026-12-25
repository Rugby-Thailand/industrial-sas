/**
 * What the pallet commands of the storage map check before they write: which
 * pallets somebody means, where they stand, what stands on them and whether
 * they fit where they should go. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  palletReturnPatch,
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import { amountOk } from "../model/stock/amounts";
import type { HeldSeat, PalletRow } from "../model/stock/assemble";
import type { BoardProduct, Seat } from "../model/stock/board";
import { freeSeats, hasBoards, roomIn, type Refusal } from "../model/stock/fit";
import { blockedBy } from "../model/stock/leave";
import { palletRowOf, type OpenPlace, type Places } from "./places";
import { stockRules, type productReader } from "./rules";
import type { Seating, StoreOptions } from "./seating";
import {
  buildingOf,
  MAX_PALLETS,
  refused,
  type RefusalValues,
  type StockRefusal,
} from "./shared";

export type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type Warehouse = Id<"warehouses">;
type Building = Id<"storageBuildings">;

export const isRefusal = (value: object): value is StockRefusal =>
  "written" in value;

/** A pallet, and the place it stands on or that is kept free for it. */
export interface PalletHere {
  readonly pallet: Pallet;
  readonly placement: Placement | null;
  readonly open: OpenPlace | null;
}

/** Metres to two decimals, as people read them. */
const metres = (mm: number) => Math.floor(mm / 10) / 100;

const inStockProblem = (pallet: Pallet) => {
  if (pallet.retirementKind === "MISSING" && pallet.retiredAt !== undefined)
    return refused("PALLET_MISSING", { pallet: pallet.code });
  if (pallet.retiredAt !== undefined)
    return refused("PALLET_GONE", { pallet: pallet.code });
  if (pallet.transferId !== undefined)
    return refused("PALLET_ON_THE_WAY", { pallet: pallet.code });
  return null;
};

/** The rows of these pallets, each once and in the order they were given. */
export async function palletRows(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  ids: readonly Id<"finishedGoodsPallets">[],
): Promise<Pallet[] | StockRefusal> {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return refused("NO_PALLETS");
  if (wanted.length > MAX_PALLETS)
    return refused("TOO_MANY_PALLETS", { most: MAX_PALLETS });
  const rows = await Promise.all(
    wanted.map((id) => ctx.tenantDb.get<Pallet>("finishedGoodsPallets", id)),
  );
  const pallets = rows.flatMap((row) =>
    row?.warehouseId === warehouseId ? [row] : [],
  );
  return pallets.length === wanted.length
    ? pallets
    : refused("PALLET_NOT_FOUND");
}

/** Somebody found a missing pallet: it is in stock again, without a place. */
export async function backInStock(
  ctx: TenantFunctionContext,
  pallet: Pallet,
): Promise<Pallet> {
  await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
    missingFromLocationId: undefined,
    expiresOn: await lotDate(ctx, pallet),
    ...palletStatusPatch(unplacedStatus(pallet), Date.now(), pallet),
    ...palletReturnPatch(),
    ...stamp(ctx),
  });
  return ctx.tenantDb.getX<Pallet>("finishedGoodsPallets", pallet._id);
}

/** The date of its lot now: it may have been corrected without this pallet. */
export async function lotDate(
  ctx: TenantFunctionContext,
  pallet: Pick<Pallet, "lotId" | "expiresOn">,
): Promise<Pallet["expiresOn"]> {
  const lot = pallet.lotId
    ? await ctx.tenantDb.get<Doc<"stockLots">>("stockLots", pallet.lotId)
    : null;
  return lot ? lot.expiresOn : pallet.expiresOn;
}

/** The building a pallet stands or waits in. */
export const buildingWith = ({
  pallet,
  placement,
}: Pick<PalletHere, "pallet" | "placement">) =>
  placement?.buildingId ?? pallet.waitingBuildingId;

/** Pallets that are in stock in this building, with their places. */
export async function palletsHere(
  ctx: TenantFunctionContext,
  args: { warehouseId: Warehouse; buildingId?: Building | undefined },
  ids: readonly Id<"finishedGoodsPallets">[],
  places: Places,
): Promise<PalletHere[] | StockRefusal> {
  const { warehouseId, buildingId: wanted } = args;
  if (wanted && !(await buildingOf(ctx, { warehouseId, buildingId: wanted })))
    return refused("BUILDING_NOT_FOUND");
  const pallets = await palletRows(ctx, warehouseId, ids);
  if (isRefusal(pallets)) return pallets;
  const here: PalletHere[] = [];
  for (const pallet of pallets) {
    const problem = inStockProblem(pallet);
    if (problem) return problem;
    const placement = pallet.placementId
      ? await ctx.tenantDb.get<Placement>(
          "finishedGoodsPlacements",
          pallet.placementId,
        )
      : null;
    // Older pallets do not say where they wait, so any building may take them.
    const buildingId = buildingWith({ pallet, placement });
    if (wanted && buildingId && buildingId !== wanted)
      return refused("PALLET_ELSEWHERE", { pallet: pallet.code });
    const open = placement ? await places.openFor(placement) : null;
    here.push({ pallet, placement, open });
  }
  return here;
}

export const onlyPallets = (here: readonly PalletHere[]) =>
  here.map(({ pallet }) => pallet);
export const isStored = ({ pallet }: Pick<PalletHere, "pallet">) =>
  pallet.status === "STORED";

/** The places these pallets stand on, each once. */
const standingOn = (here: readonly PalletHere[]) => [
  ...new Set(
    here.flatMap((item) => (isStored(item) && item.open ? [item.open] : [])),
  ),
];

/** The top of a stack first, as pallets are taken down. */
export function topFirst(here: readonly PalletHere[]): PalletHere[] {
  const level = ({ pallet, open }: PalletHere) =>
    open?.seats.find(({ pallet: { id } }) => id === pallet._id)?.l ?? 0;
  return [...here].sort((a, b) => level(b) - level(a));
}

/** Another pallet stands on one of these and is not taken along. */
export function underAnother(
  here: readonly PalletHere[],
  planning = false,
): StockRefusal | null {
  const taken = new Set<string>(here.map(({ pallet }) => pallet._id));
  const blocked = blockedBy(standingOn(here), taken, planning);
  return (
    blocked &&
    refused("ON_TOP", { pallet: blocked.pallet.code, top: blocked.top.code })
  );
}

/** Nothing comes or leaves where everything has to stay until it is counted. */
export function countedPlace(
  here: readonly Pick<PalletHere, "open">[],
): StockRefusal | null {
  const open = here.find((item) => item.open?.counting)?.open;
  return open
    ? refused("PLACE_BEING_COUNTED", { place: open.place.code })
    : null;
}
export const beingCounted = (here: readonly PalletHere[]) =>
  countedPlace(here.filter(isStored));

/** Kept places may have been closed, or are counted, by the time it comes. */
export function cannotArrive(
  here: readonly Pick<PalletHere, "open">[],
): StockRefusal | null {
  for (const { open } of here)
    if (open?.settings.closed !== undefined)
      return refused("PLACE_CLOSED", {
        place: open.place.code,
        reason: open.settings.closed,
      });
  return countedPlace(here);
}

/** The right for a part of a command, on top of the one that let it start. */
export async function mayAlso(ctx: TenantFunctionContext, code: string) {
  return (await grantedPermissionsAmong(ctx, [code])).length > 0;
}

/** The place's label has to be scanned first, when the warehouse wants that. */
export async function scanFirst(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  verified: StoreOptions["verified"],
  place: string,
): Promise<StockRefusal | null> {
  if (verified) return null;
  const { scanLabels } = await stockRules(ctx, warehouseId);
  return scanLabels ? refused("SCAN_FIRST", { place }) : null;
}

type Products = ReturnType<typeof productReader>;

/** "3 × Film roll", or how many pallets when they are of several products. */
export async function namesOf(
  pallets: readonly Pick<Pallet, "productId">[],
  products: Products,
): Promise<RefusalValues> {
  const ids = [...new Set(pallets.map(({ productId }) => productId))];
  const first = ids[0] ? await products(ids[0]) : null;
  return {
    pallets: pallets.length,
    products: ids.length,
    product: first?.name ?? "",
  };
}

/** Which place, or how many when there are several. */
export const placeValues = (codes: readonly string[]): RefusalValues => {
  const different = [...new Set(codes)];
  return { place: different[0] ?? "", places: different.length };
};

export async function conditionsOf(
  pallets: readonly Pick<Pallet, "productId">[],
  products: Products,
) {
  const known = new Map<string, BoardProduct | null>();
  for (const { productId } of pallets)
    if (!known.has(productId)) known.set(productId, await products(productId));
  return (productId: string) => known.get(productId)?.condition ?? "";
}

/** Why a place cannot take pallets, in words the messages know. */
function roomRefusal(refusal: Refusal, place: string): StockRefusal {
  switch (refusal.code) {
    case "CLOSED":
      return refused("PLACE_CLOSED", { place, reason: refusal.reason });
    case "COUNTING":
      return refused("PLACE_BEING_COUNTED", { place });
    case "STAGING_ONLY":
      return refused("PLACE_FOR_BOOKED", { place });
    case "ALREADY_HERE":
      return refused("ALREADY_THERE", { place });
    case "CONDITION":
      return refused("PLACE_CONDITION", {
        place,
        needs: refusal.needs,
        has: refusal.has,
      });
    case "NOT_MEASURED":
      return refused("PALLET_NOT_MEASURED", { pallet: refusal.pallet });
    case "TOO_SMALL":
      return refused("PLACE_TOO_SMALL", { place });
    case "PALLET_TOO_WIDE":
      return refused("PALLET_TOO_WIDE", { place, pallet: refusal.pallet });
    case "PALLET_TOO_HIGH":
      return refused("PALLET_TOO_HIGH", {
        place,
        pallet: refusal.pallet,
        height: refusal.height / 1000,
        level: metres(refusal.level),
      });
    case "FULL":
      return refused("PLACE_FULL", { place });
  }
}

/** A place of this building that is in use. */
export async function placeHere(
  places: Places,
  locationId: Id<"locations">,
  buildingId?: Building,
): Promise<OpenPlace | StockRefusal> {
  const open = await places.open(locationId);
  if (!open) return refused("PLACE_NOT_FOUND");
  const place = open.place.code;
  if (buildingId !== undefined && open.zone.buildingId !== buildingId)
    return refused("PLACE_ELSEWHERE", { place });
  return open.active ? open : refused("PLACE_NOT_IN_USE", { place });
}

/** Would the pallet fit on a level of its place with this size? */
export function tooBigFor(
  open: OpenPlace,
  pallet: PalletRow,
): StockRefusal | null {
  const { place, settings } = open;
  // Only the size counts: it stands here already, closed or booked or not.
  return noRoom(
    {
      ...open,
      seats: [],
      counting: false,
      settings: { ...settings, closed: undefined },
    },
    [{ ...pallet, shipmentId: place.id }],
    () => "",
  );
}

/** Is there room for all of these pallets? Null: yes. */
export function noRoom(
  open: OpenPlace,
  pallets: readonly PalletRow[],
  conditionOf: (productId: string) => string,
): StockRefusal | null {
  const { free, refusal } = roomIn(open, pallets, conditionOf);
  const place = open.place.code;
  if (refusal) return roomRefusal(refusal, place);
  return free < pallets.length
    ? refused("NOT_ENOUGH_ROOM", { place, free, pallets: pallets.length })
    : null;
}

export const rowsOf = (pallets: readonly Pallet[]) =>
  pallets.map((pallet) => palletRowOf(pallet));

/** Positions somebody chose, one for each pallet, counted from 0. */
export type Slots = readonly {
  readonly column: number;
  readonly level: number;
}[];

const sameSeat = (a: Seat, b: Seat) => a.c === b.c && a.l === b.l;

/** Every chosen position has to be free, and nothing may float. */
export function slotsTaken(
  open: OpenPlace,
  pallets: readonly PalletRow[],
  slots: Slots | undefined,
): StockRefusal | null {
  if (!slots) return null;
  const place = open.place.code;
  if (slots.length !== pallets.length)
    return refused("SLOTS_DO_NOT_MATCH", { place }, "slots");
  let seats = open.seats;
  for (const [i, { column, level }] of slots.entries()) {
    const seat = { c: column, l: level };
    const free = freeSeats({ ...open, seats });
    const reachable =
      free.some((other) => sameSeat(other, seat)) &&
      (hasBoards(open.place) ||
        !free.some((other) => other.c === seat.c && other.l < seat.l));
    if (!reachable) return refused("SLOT_TAKEN", { place }, "slots");
    seats = [...seats, seatAt(pallets[i]!, seat)];
  }
  return null;
}
const seatAt = (pallet: PalletRow, seat: Seat): HeldSeat => ({
  ...seat,
  pallet,
  holdId: "",
  boxed: false,
  state: "stored",
});

/**
 * Somebody chooses positions in a place that is kept for the same pallets: the
 * kept ones are free for them.
 */
export function letKeptGo(open: OpenPlace, pallets: readonly Pallet[]) {
  const ids = new Set<string>(pallets.map(({ _id }) => _id));
  open.seats = open.seats.filter(
    (seat) => seat.state === "stored" || !ids.has(seat.pallet.id),
  );
}

/** The place as if only this position were free. */
function onlySeat(open: OpenPlace, seat: Seat, pallet: PalletRow): OpenPlace {
  const others = freeSeats(open)
    .filter((other) =>
      hasBoards(open.place) ? !sameSeat(other, seat) : other.c !== seat.c,
    )
    .map((other): HeldSeat => ({ ...seatAt(pallet, other), state: "target" }));
  return { ...open, seats: [...open.seats, ...others] };
}

/**
 * Puts pallets on a place: on the chosen positions, or else on the free ones
 * in order. Call it only after `noRoom` and `slotsTaken` found nothing.
 */
export async function putOn(
  seats: Seating,
  open: OpenPlace,
  pallets: readonly Pallet[],
  how: "PLACE" | "RESERVE",
  options: StoreOptions & { readonly slots?: Slots | undefined } = {},
) {
  const put = (some: readonly Pallet[], place: OpenPlace) =>
    how === "PLACE"
      ? seats.store(some, place, options)
      : seats.reserve(some, place);
  if (!options.slots) return put(pallets, open);
  const done = new Set<string>();
  for (const [i, pallet] of pallets.entries()) {
    const { column, level } = options.slots[i]!;
    // The next one may go on top of one whose place was only kept just now.
    const now = open.seats.map((seat) =>
      done.has(seat.holdId) ? { ...seat, state: "stored" as const } : seat,
    );
    const only = onlySeat(
      { ...open, seats: now },
      { c: column, l: level },
      palletRowOf(pallet),
    );
    await put([pallet], only);
    // The seating wrote it to the copy; later steps look at the real one.
    const written = only.seats.at(-1)!;
    done.add(written.holdId);
    open.seats = [...open.seats, written];
  }
}

const MAX_REASON = 120;
/** What somebody typed, in one line. Null: nothing, or too much. */
export function typed(text: string | undefined, max = MAX_REASON) {
  const line = text?.trim().replace(/\s+/g, " ") ?? "";
  return line.length > 0 && line.length <= max ? line : null;
}

const MAX_PIECES = 999_999;
/** Pieces on one pallet, as fine as the unit of the product allows. */
export const piecesOk = (pieces: number, unit = "") =>
  amountOk(pieces, unit, MAX_PIECES);
export const lessPieces = (from: number, pieces: number) =>
  (Math.round(from * 1000) - Math.round(pieces * 1000)) / 1000;

export interface LoadSize {
  readonly widthMm: number;
  readonly depthMm: number;
  readonly heightMm: number;
}
const within = (mm: number, least: number, most: number) =>
  Number.isInteger(mm) && mm >= least && mm <= most;
export const sideOk = (mm: number) => within(mm, 300, 3000);
export const heightOk = (mm: number) => within(mm, 100, 3000);
/** A pallet with its load, as somebody could measure it. */
export const sizeOk = (size: LoadSize) =>
  sideOk(size.widthMm) && sideOk(size.depthMm) && heightOk(size.heightMm);
/** Depth is the pallet's length in the shared pallet table. */
export const sizeFields = (size: LoadSize) => ({
  widthMm: size.widthMm,
  lengthMm: size.depthMm,
  heightMm: size.heightMm,
});
