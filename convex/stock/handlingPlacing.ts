/** Pallets that wait get a place: put there now, or the place is kept. */
import type { Id } from "../_generated/dataModel";
import { stamp } from "../finishedGoods";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  palletStatusPatch,
  unplacedStatus,
} from "../model/finishedGoods/palletLifecycle";
import type { PoleHeight } from "../model/stock/areas";
import { flowRules } from "../model/stock/flow";
import { DEFAULT_LOAD } from "../model/storageMap/language";
import type { StockChange } from "./command";
import { leaveForSpot } from "./fetchArea";
import {
  backInStock,
  cannotArrive,
  conditionsOf,
  isRefusal,
  isStored,
  letKeptGo,
  namesOf,
  noRoom,
  onlyPallets,
  palletRows,
  palletsHere,
  placeHere,
  placeValues,
  putOn,
  rowsOf,
  scanFirst,
  sizeFields,
  sizeOk,
  slotsTaken,
  type LoadSize,
  type Pallet,
  type PalletHere,
  type Slots,
} from "./handlingPallets";
import { loadOf } from "./loadsShared";
import type { OpenPlace } from "./places";
import { isTooBig, palletRowOf } from "./places";
import {
  poleOf,
  productReader,
  stockProductRow,
  stockSettingsRow,
} from "./rules";
import { keepRowsFree } from "./rowOrder";
import { seating, type StoreOptions } from "./seating";
import { refused, type StockRefusal } from "./shared";
import { countFirst, heightFirst } from "./storingRules";

type Verified = StoreOptions["verified"];
type PalletIds = readonly Id<"finishedGoodsPallets">[];
interface InBuilding {
  readonly warehouseId: Id<"warehouses">;
  readonly buildingId: Id<"storageBuildings">;
}
type Change = Promise<StockRefusal | StockChange>;

const notPlaced = (here: readonly PalletHere[]) => {
  const stored = here.find(isStored);
  return stored
    ? refused("ALREADY_PLACED", {
        pallet: stored.pallet.code,
        place: stored.open?.place.code ?? "",
      })
    : null;
};
const onlyReserved = (here: readonly PalletHere[]) => {
  const other = here.find(({ pallet }) => pallet.status !== "RESERVED");
  return other ? refused("NOT_RESERVED", { pallet: other.pallet.code }) : null;
};

export async function putAwayPallets(
  ctx: TenantFunctionContext,
  args: InBuilding & {
    readonly locationId: Id<"locations">;
    readonly palletIds: PalletIds;
    readonly how: "PLACE" | "RESERVE";
    readonly scanned?: Verified;
    readonly slots?: Slots | undefined;
    /** How many pieces somebody says are on it, see `countFirst`. */
    readonly counted?: number | undefined;
  },
): Change {
  const { how, scanned: verified, slots } = args;
  const products = productReader(ctx, args.warehouseId);
  const seats = seating(ctx, args.warehouseId);
  let here = await palletsHere(ctx, args, args.palletIds, seats.places);
  if (isRefusal(here)) return here;
  if (await leaveForSpot(here, seats, args.buildingId)) {
    here = await palletsHere(ctx, args, args.palletIds, seats.places);
    if (isRefusal(here)) return here;
  }
  const open = await placeHere(seats.places, args.locationId, args.buildingId);
  if (isRefusal(open)) return open;
  const pallets = onlyPallets(here);
  if (slots) letKeptGo(open, pallets);
  // Its place was kept here, and now it is put there.
  const kept =
    how === "PLACE" && !slots
      ? here.filter((item) => !isStored(item) && item.open === open)
      : [];
  const coming = onlyPallets(here.filter((item) => !kept.includes(item)));
  const place = open.place.code;
  const noPlace =
    notPlaced(here) ??
    cannotArrive(kept) ??
    (coming.length
      ? noRoom(open, rowsOf(coming), await conditionsOf(coming, products))
      : null) ??
    slotsTaken(open, rowsOf(coming), slots);
  const onto: Awaited<ReturnType<typeof keepRowsFree>> =
    noPlace || how !== "PLACE"
      ? { pallets: coming, slots }
      : await keepRowsFree(
          ctx,
          args.warehouseId,
          open,
          coming,
          slots,
          onlyPallets(kept),
        );
  const refusal =
    noPlace ??
    onto.refusal ??
    (how === "PLACE"
      ? ((await scanFirst(ctx, args.warehouseId, verified, place)) ??
        (await heightFirst(ctx, args.warehouseId, pallets)) ??
        (await countFirst(ctx, args.warehouseId, pallets, args.counted)))
      : null);
  if (refusal) return refusal;
  await seats.confirm(onlyPallets(kept), { verified });
  await putOn(seats, open, onto.pallets, how, {
    ...{ verified, slots: onto.slots },
  });
  await seats.settle();
  return {
    documentId: pallets[0]!._id,
    event: {
      buildingId: args.buildingId,
      kind: how === "PLACE" ? "PUT_AWAY" : "PLANNED",
      key: how === "PLACE" ? "pallets.placed" : "pallets.reserved",
      values: {
        ...(await namesOf(pallets, products)),
        ...placeValues([place]),
        ...countedValue(args.counted),
      },
    },
  };
}

/** Kept in the history: the number somebody checked when storing. */
const countedValue = (
  counted: number | undefined,
): Readonly<Record<string, number>> =>
  counted === undefined ? {} : { counted };

/** Places are kept for many pallets at once, each group at its own place. */
export async function reserveInGroups(
  ctx: TenantFunctionContext,
  args: InBuilding & {
    readonly groups: readonly {
      readonly locationId: Id<"locations">;
      readonly palletIds: PalletIds;
    }[];
  },
): Change {
  const wanted = new Map<Id<"finishedGoodsPallets">, Id<"locations">>();
  for (const { locationId, palletIds } of args.groups)
    for (const id of palletIds) wanted.set(id, locationId);
  const products = productReader(ctx, args.warehouseId);
  const seats = seating(ctx, args.warehouseId);
  const ids = [...wanted.keys()];
  let here = await palletsHere(ctx, args, ids, seats.places);
  if (isRefusal(here)) return here;
  if (await leaveForSpot(here, seats, args.buildingId)) {
    here = await palletsHere(ctx, args, ids, seats.places);
    if (isRefusal(here)) return here;
  }
  const placed = notPlaced(here);
  if (placed) return placed;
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
  const pallets = onlyPallets(here);
  const conditionOf = await conditionsOf(pallets, products);
  for (const [open, group] of groups) {
    const refusal = noRoom(open, rowsOf(group), conditionOf);
    if (refusal) return refusal;
  }
  for (const [open, group] of groups) await seats.reserve(group, open);
  await seats.settle();
  return {
    documentId: pallets[0]!._id,
    event: {
      buildingId: args.buildingId,
      kind: "PLANNED",
      key: "pallets.reserved",
      values: {
        ...(await namesOf(pallets, products)),
        ...placeValues([...groups.keys()].map((open) => open.place.code)),
      },
    },
  };
}

/** Reserved pallets were put on their place, or wait again. */
export async function endReservation(
  ctx: TenantFunctionContext,
  args: InBuilding & {
    readonly palletIds: PalletIds;
    readonly scanned?: Verified;
    readonly counted?: number | undefined;
  },
  how: "CONFIRM" | "RELEASE",
): Change {
  const seats = seating(ctx, args.warehouseId);
  const here = await palletsHere(ctx, args, args.palletIds, seats.places);
  if (isRefusal(here)) return here;
  const codes = here.flatMap(({ open }) => (open ? [open.place.code] : []));
  const refusal =
    onlyReserved(here) ??
    (how === "CONFIRM"
      ? (cannotArrive(here) ??
        (await scanFirst(
          ctx,
          args.warehouseId,
          args.scanned,
          codes[0] ?? "",
        )) ??
        (await heightFirst(ctx, args.warehouseId, onlyPallets(here))) ??
        (await countFirst(
          ctx,
          args.warehouseId,
          onlyPallets(here),
          args.counted,
        )))
      : null);
  if (refusal) return refusal;
  const pallets = onlyPallets(here);
  if (how === "CONFIRM")
    await seats.confirm(pallets, { verified: args.scanned });
  else await seats.unplace(pallets, args.buildingId);
  await seats.settle();
  return {
    documentId: pallets[0]!._id,
    event: {
      buildingId: args.buildingId,
      kind: how === "CONFIRM" ? "PUT_AWAY" : "PLANNED",
      key: how === "CONFIRM" ? "pallets.placed" : "pallets.released",
      values: {
        ...(await namesOf(pallets, productReader(ctx, args.warehouseId))),
        ...placeValues(codes),
        ...countedValue(how === "CONFIRM" ? args.counted : undefined),
      },
    },
  };
}

/** Pallets that wait without a size get one, so a place can be found. */
export async function measurePallets(
  ctx: TenantFunctionContext,
  args: InBuilding & { readonly palletIds: PalletIds } & LoadSize,
): Change {
  const { places } = seating(ctx, args.warehouseId);
  const here = await palletsHere(ctx, args, args.palletIds, places);
  if (isRefusal(here)) return here;
  const placed = notPlaced(here);
  if (placed) return placed;
  const known = here.find(
    ({ pallet: { widthMm, lengthMm, heightMm } }) =>
      widthMm !== undefined && lengthMm !== undefined && heightMm !== undefined,
  );
  if (known) return refused("ALREADY_MEASURED", { pallet: known.pallet.code });
  if (!sizeOk(args)) return refused("SIZE_INVALID", undefined, "size");
  const pallets = onlyPallets(here);
  await sizePallets(ctx, pallets, args);
  return measuredChange(ctx, args, pallets, args);
}

async function sizePallets(
  ctx: TenantFunctionContext,
  pallets: readonly Pallet[],
  measured: LoadSize,
  poleAt?: number,
) {
  const size = sizeFields(measured);
  for (const pallet of pallets)
    await ctx.tenantDb.patch("finishedGoodsPallets", pallet._id, {
      widthMm: size.widthMm,
      lengthMm: size.lengthMm,
      heightMm: size.heightMm,
      ...(poleAt === undefined ? {} : { poleAt }),
      // One that a place is kept for stays as it is.
      ...(pallet.placementId
        ? {}
        : palletStatusPatch(
            unplacedStatus({ ...pallet, ...size }),
            Date.now(),
            pallet,
          )),
      ...stamp(ctx),
    });
}

async function measuredChange(
  ctx: TenantFunctionContext,
  args: InBuilding,
  pallets: readonly Pallet[],
  size: LoadSize,
): Change {
  return {
    documentId: pallets[0]!._id,
    event: {
      buildingId: args.buildingId,
      kind: "CORRECTED",
      key: "pallets.measured",
      values: {
        ...(await namesOf(pallets, productReader(ctx, args.warehouseId))),
        width: size.widthMm / 1000,
        depth: size.depthMm / 1000,
        height: size.heightMm / 1000,
      },
    },
  };
}

/**
 * Somebody read the height of a pallet on the painted pole. A place that was
 * kept for it is free again when it is too low, so another one is offered.
 */
export async function measureOnPole(
  ctx: TenantFunctionContext,
  args: InBuilding & {
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly height: PoleHeight;
  },
): Change {
  const { warehouseId, buildingId } = args;
  const settings = await stockSettingsRow(ctx, warehouseId);
  if (flowRules(settings).height === "off") return refused("HEIGHT_OFF");
  const seats = seating(ctx, warehouseId);
  const here = await palletsHere(ctx, args, [args.palletId], seats.places);
  if (isRefusal(here)) return here;
  const placed = notPlaced(here);
  if (placed) return placed;
  const { pallet, open } = here[0]!;
  const { shipmentId, code } = pallet;
  // Another phone put it on a truck meanwhile.
  if (
    shipmentId &&
    (await loadOf(ctx, { warehouseId, shipmentId }))?.status === "LOADING"
  )
    return refused("PALLET_BOOKED", { pallet: code });
  const usual = await stockProductRow(ctx, pallet.productId);
  const size: LoadSize = {
    widthMm: pallet.widthMm ?? usual?.palletWidthMm ?? DEFAULT_LOAD.w,
    depthMm: pallet.lengthMm ?? usual?.palletDepthMm ?? DEFAULT_LOAD.d,
    heightMm: poleOf(settings)[args.height],
  };
  if (
    pallet.poleAt !== undefined &&
    pallet.widthMm === size.widthMm &&
    pallet.lengthMm === size.depthMm &&
    pallet.heightMm === size.heightMm
  )
    return refused("NOTHING_CHANGED");
  await sizePallets(ctx, [pallet], size, Date.now());
  const now = await ctx.tenantDb.getX<Pallet>(
    "finishedGoodsPallets",
    pallet._id,
  );
  if (open && isTooBig(open, palletRowOf(now))) {
    await seats.unplace([now], buildingId);
    await seats.settle();
  }
  return measuredChange(ctx, args, [pallet], size);
}

/** A pallet that a count did not find is back, on this place. */
export async function foundPallet(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly palletId: Id<"finishedGoodsPallets">;
    readonly locationId: Id<"locations">;
    readonly scanned?: Verified;
  },
): Change {
  const rows = await palletRows(ctx, args.warehouseId, [args.palletId]);
  if (isRefusal(rows)) return rows;
  const pallet = rows[0]!;
  if (pallet.retiredAt === undefined || pallet.retirementKind !== "MISSING")
    return refused("NOT_MISSING", { pallet: pallet.code });
  const products = productReader(ctx, args.warehouseId);
  const seats = seating(ctx, args.warehouseId);
  const open = await placeHere(seats.places, args.locationId);
  if (isRefusal(open)) return open;
  const place = open.place.code;
  const refusal =
    noRoom(open, rowsOf(rows), await conditionsOf(rows, products)) ??
    (await scanFirst(ctx, args.warehouseId, args.scanned, place));
  if (refusal) return refusal;
  await seats.store([await backInStock(ctx, pallet)], open, {
    verified: args.scanned,
  });
  return {
    documentId: pallet._id,
    event: {
      buildingId: open.zone.buildingId,
      kind: "FOUND",
      key: "pallets.found",
      values: { pallet: pallet.code, place },
    },
  };
}
