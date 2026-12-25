/** Moving pallets: checked first, then planned, carried and put down. */
import type { Doc, Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { fitOf } from "../model/stock/fit";
import type { StockChange } from "./command";
import {
  beingCounted,
  buildingWith,
  cannotArrive,
  conditionsOf,
  isRefusal,
  isStored,
  letKeptGo,
  namesOf,
  noRoom,
  onlyPallets,
  palletsHere,
  placeHere,
  placeValues,
  putOn,
  rowsOf,
  scanFirst,
  slotsTaken,
  topFirst,
  typed,
  underAnother,
  type Pallet,
  type PalletHere,
  type Slots,
} from "./handlingPallets";
import { activeMove, type OpenPlace } from "./places";
import { productReader } from "./rules";
import { seating, type StoreOptions } from "./seating";
import { MAX_NOTE, refused, type StockRefusal } from "./shared";

type Move = Doc<"finishedGoodsMoves">;
type Change = Promise<StockRefusal | StockChange>;
interface InBuilding {
  readonly warehouseId: Id<"warehouses">;
  readonly buildingId: Id<"storageBuildings">;
}
interface Some extends InBuilding {
  readonly palletIds: readonly Id<"finishedGoodsPallets">[];
}
type Verified = StoreOptions["verified"];

const allStored = (here: readonly PalletHere[]) => {
  const other = here.find((item) => !isStored(item));
  return other
    ? refused("PALLET_NOT_PLACED", { pallet: other.pallet.code })
    : null;
};
const codesOf = (here: readonly Pick<PalletHere, "open">[]) =>
  here.flatMap(({ open }) => (open ? [open.place.code] : []));
/** "from A01" beside "to B02", for the book. */
const fromValues = (here: readonly PalletHere[]) => {
  const { place, places } = placeValues(codesOf(here));
  return { from: place!, froms: places! };
};

export async function planMoves(
  ctx: TenantFunctionContext,
  args: InBuilding & {
    readonly moves: readonly {
      readonly palletId: Id<"finishedGoodsPallets">;
      readonly locationId: Id<"locations">;
    }[];
  },
): Change {
  const wanted = new Map(
    args.moves.map(({ palletId, locationId }) => [palletId, locationId]),
  );
  const products = productReader(ctx, args.warehouseId);
  const seats = seating(ctx, args.warehouseId);
  const found = await palletsHere(ctx, args, [...wanted.keys()], seats.places);
  if (isRefusal(found)) return found;
  const wrong = allStored(found) ?? underAnother(found, true);
  if (wrong) return wrong;
  // The first to be taken down goes to the bottom of its new place.
  const here = topFirst(found);
  const groups = new Map<OpenPlace, Pallet[]>();
  for (const { pallet } of here) {
    const open = await placeHere(
      seats.places,
      wanted.get(pallet._id)!,
      args.buildingId,
    );
    if (isRefusal(open)) return open;
    groups.set(open, [...(groups.get(open) ?? []), pallet]);
  }
  // Nothing may be planned on top of a pallet that is about to leave.
  for (const { pallet, open } of here)
    if (open)
      open.seats = open.seats.map((seat) =>
        seat.pallet.id === pallet._id && seat.state === "stored" && !seat.move
          ? { ...seat, move: "planned" }
          : seat,
      );
  const pallets = onlyPallets(here);
  const conditionOf = await conditionsOf(pallets, products);
  for (const [open, group] of groups) {
    const refusal = noRoom(open, rowsOf(group), conditionOf);
    if (refusal) return refusal;
  }
  for (const [open, group] of groups) await seats.plan(group, open);
  await seats.settle();
  return {
    documentId: pallets[0]!._id,
    event: {
      buildingId: args.buildingId,
      kind: "PLANNED",
      key: "pallets.planned",
      values: {
        ...(await namesOf(pallets, products)),
        ...fromValues(here),
        ...placeValues([...groups.keys()].map((open) => open.place.code)),
      },
    },
  };
}

/** The moves of these pallets. `state`: what each has to be in. */
async function movesOf(
  ctx: TenantFunctionContext,
  pallets: readonly Pallet[],
  state?: "RESERVED" | "IN_TRANSIT",
): Promise<Move[] | StockRefusal> {
  const moves: Move[] = [];
  for (const { _id, code } of pallets) {
    const move = await activeMove(ctx, _id);
    if (!move)
      return refused(state === "IN_TRANSIT" ? "NOT_PICKED_UP" : "NOT_PLANNED", {
        pallet: code,
      });
    if (state && move.status !== state)
      return refused(
        state === "RESERVED" ? "ALREADY_PICKED_UP" : "NOT_PICKED_UP",
        { pallet: code },
      );
    moves.push(move);
  }
  return moves;
}

export async function pickUpPallets(
  ctx: TenantFunctionContext,
  args: Some,
): Change {
  const seats = seating(ctx, args.warehouseId);
  const here = await palletsHere(ctx, args, args.palletIds, seats.places);
  if (isRefusal(here)) return here;
  const pallets = onlyPallets(here);
  const moves = await movesOf(ctx, pallets, "RESERVED");
  if (isRefusal(moves)) return moves;
  const refusal = beingCounted(here) ?? underAnother(here);
  if (refusal) return refusal;
  await seats.pickUp(moves);
  return {
    documentId: pallets[0]!._id,
    event: {
      buildingId: args.buildingId,
      kind: "MOVED",
      key: "pallets.pickedUp",
      values: {
        ...(await namesOf(pallets, productReader(ctx, args.warehouseId))),
        ...fromValues(here),
      },
    },
  };
}

/** A planned move is dropped, or a pallet goes back where it was. */
export async function endMoves(
  ctx: TenantFunctionContext,
  args: Some,
  how: "CANCEL" | "PUT_BACK",
): Change {
  const seats = seating(ctx, args.warehouseId);
  const here = await palletsHere(ctx, args, args.palletIds, seats.places);
  if (isRefusal(here)) return here;
  const pallets = onlyPallets(here);
  const moves = await movesOf(
    ctx,
    pallets,
    how === "CANCEL" ? "RESERVED" : "IN_TRANSIT",
  );
  if (isRefusal(moves)) return moves;
  await seats.cancel(moves);
  await seats.settle();
  return {
    documentId: pallets[0]!._id,
    event: {
      buildingId: args.buildingId,
      kind: "PLANNED",
      key: how === "CANCEL" ? "pallets.moveCancelled" : "pallets.putBack",
      values: {
        ...(await namesOf(pallets, productReader(ctx, args.warehouseId))),
        ...placeValues(codesOf(here)),
      },
    },
  };
}

/** Pallets stand on this place now, planned or not. */
export async function putDown(
  ctx: TenantFunctionContext,
  args: Some & {
    readonly locationId: Id<"locations">;
    readonly scanned?: Verified;
    readonly slots?: Slots | undefined;
  },
  onlyMoving = false,
): Change {
  const { scanned: verified, slots } = args;
  const products = productReader(ctx, args.warehouseId);
  const seats = seating(ctx, args.warehouseId);
  const found = await palletsHere(ctx, args, args.palletIds, seats.places);
  if (isRefusal(found)) return found;
  const wrong = allStored(found) ?? beingCounted(found) ?? underAnother(found);
  if (wrong) return wrong;
  const open = await placeHere(seats.places, args.locationId, args.buildingId);
  if (isRefusal(open)) return open;
  if (onlyMoving) {
    const moves = await movesOf(ctx, onlyPallets(found));
    if (isRefusal(moves)) return moves;
  }
  const here = slots ? found : topFirst(found);
  if (slots) letKeptGo(open, onlyPallets(found));
  // A place is kept for these already.
  const kept = slots
    ? []
    : here.filter(({ pallet }) =>
        open.seats.some(
          (seat) => seat.state === "target" && seat.pallet.id === pallet._id,
        ),
      );
  const coming = onlyPallets(here.filter((item) => !kept.includes(item)));
  const place = open.place.code;
  const refusal =
    cannotArrive([{ open }]) ??
    (coming.length
      ? noRoom(open, rowsOf(coming), await conditionsOf(coming, products))
      : null) ??
    slotsTaken(open, rowsOf(coming), slots) ??
    (await scanFirst(ctx, args.warehouseId, verified, place));
  if (refusal) return refusal;
  const arriving = await movesOf(ctx, onlyPallets(kept));
  if (isRefusal(arriving)) return arriving;
  const full = aboveTheTop(
    arriving.map((move) => ({ open, holdId: move.targetPlacementId })),
  );
  if (full) return full;
  await seats.arrive(arriving, { verified });
  await putOn(seats, open, coming, "PLACE", { verified, slots });
  await seats.settle();
  return {
    documentId: here[0]!.pallet._id,
    event: {
      buildingId: args.buildingId,
      kind: "MOVED",
      key: "pallets.moved",
      values: {
        ...(await namesOf(onlyPallets(here), products)),
        ...fromValues(here),
        ...placeValues([place]),
      },
    },
  };
}

/** Others took the levels of the place since the move was planned. */
const aboveTheTop = (
  targets: readonly { readonly open: OpenPlace | null; holdId: string }[],
) => {
  for (const { open, holdId } of targets) {
    const seat = open?.seats.find((s) => s.holdId === holdId);
    if (open && seat && seat.l >= fitOf(open.place, open.settings).up)
      return refused("PLACE_FULL", { place: open.place.code });
  }
  return null;
};

/** Pallets reached the places their moves go to. */
export async function arriveAsPlanned(
  ctx: TenantFunctionContext,
  args: Some & { readonly scanned?: Verified },
): Change {
  const seats = seating(ctx, args.warehouseId);
  const here = await palletsHere(ctx, args, args.palletIds, seats.places);
  if (isRefusal(here)) return here;
  const pallets = onlyPallets(here);
  const moves = await movesOf(ctx, pallets);
  if (isRefusal(moves)) return moves;
  const targets = await Promise.all(
    moves.map(async (move) => ({
      holdId: move.targetPlacementId,
      open: await seats.places.openFor(
        await ctx.tenantDb.getX<Doc<"finishedGoodsPlacements">>(
          "finishedGoodsPlacements",
          move.targetPlacementId,
        ),
      ),
    })),
  );
  const codes = codesOf(targets);
  const refusal =
    beingCounted(here) ??
    underAnother(here) ??
    cannotArrive(targets) ??
    aboveTheTop(targets) ??
    (await scanFirst(ctx, args.warehouseId, args.scanned, codes[0] ?? ""));
  if (refusal) return refusal;
  await seats.arrive(moves, { verified: args.scanned });
  await seats.settle();
  return {
    documentId: pallets[0]!._id,
    event: {
      buildingId: args.buildingId,
      kind: "MOVED",
      key: "pallets.moved",
      values: {
        ...(await namesOf(pallets, productReader(ctx, args.warehouseId))),
        ...fromValues(here),
        ...placeValues(codes),
      },
    },
  };
}

/** Something is wrong with a move: whoever looks at it next should know. */
export async function noteOnMove(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly palletIds: readonly Id<"finishedGoodsPallets">[];
    readonly text: string;
  },
): Change {
  const { places } = seating(ctx, args.warehouseId);
  const here = await palletsHere(ctx, args, args.palletIds, places);
  if (isRefusal(here)) return here;
  const pallets = onlyPallets(here);
  const moves = await movesOf(ctx, pallets);
  if (isRefusal(moves)) return moves;
  const text = typed(args.text, MAX_NOTE);
  if (!text)
    return refused(
      args.text.trim() ? "TEXT_TOO_LONG" : "TEXT_NEEDED",
      undefined,
      "text",
    );
  for (const move of moves)
    await ctx.tenantDb.patch("finishedGoodsMoves", move._id, {
      issue: text,
      ...stamp(ctx),
    });
  const pallet = pallets[0]!;
  return {
    documentId: pallet._id,
    event: {
      // A pallet that moves stands somewhere, so it has a building.
      buildingId: buildingWith(here[0]!)!,
      kind: "PLANNED",
      key: "pallets.moveNote",
      values: { pallets: pallets.length, pallet: pallet.code, note: text },
    },
  };
}
