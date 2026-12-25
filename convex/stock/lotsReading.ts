/** What the pages about lots read. */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addDays, type IsoDate } from "../model/hr/calendar";
import { isExpired, roundPieces } from "../model/stock/shipping";
import { waitingInTotals } from "./board";
import { lotByCode } from "./lotsShared";
import { placeIdOf, zoneStockReader } from "./places";
import { livePallets, type LivePallet } from "./productsLevels";
import { buildingReader, labelReader, nextOf, pageOf } from "./productsShared";
import { MAX_AREAS, rowOf } from "./shared";
import { maySeeCosts, peopleReader } from "./people";

type Lot = Doc<"stockLots">;

const MAX_LISTED = 200;
/** Products whose stock one page of lots looks up. */
const MAX_COUNTED = 20;
const MAX_ENTRIES = 100;

interface ListInput {
  readonly warehouseId: Id<"warehouses">;
  readonly productId?: Id<"finishedGoodsProducts"> | undefined;
  readonly buildingId?: Id<"storageBuildings"> | undefined;
  readonly expiringWithin?: number | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

const lotView = async (
  lot: Lot,
  label: ReturnType<typeof labelReader>,
  costs: boolean,
) => ({
  id: lot._id,
  code: lot.code,
  product: await label(lot.productId),
  receivedOn: lot.receivedOn,
  expiresOn: lot.expiresOn ?? null,
  supplierName: lot.supplierName ?? null,
  supplierLot: lot.supplierLot ?? null,
  ...(costs ? { unitCost: lot.unitCost ?? null } : {}),
});

interface Sum {
  pieces: number;
  pallets: number;
  onHold: number;
}
const add = (
  sums: Map<string, Sum>,
  key: string,
  pieces: number,
  hold: boolean,
) => {
  const sum = sums.get(key) ?? { pieces: 0, pallets: 0, onHold: 0 };
  sum.pieces = roundPieces(sum.pieces + pieces);
  sum.pallets++;
  if (hold) sum.onHold++;
  sums.set(key, sum);
};

/** The lots that are in one building now, what expires first on top. */
async function lotsHere(
  ctx: TenantFunctionContext,
  input: ListInput & { readonly buildingId: Id<"storageBuildings"> },
  until: IsoDate | undefined,
) {
  const { warehouseId, buildingId, productId } = input;
  const zones = await ctx.tenantDb
    .byIndex<Doc<"storageZones">>("storageZones", "by_orgId_buildingId_code", [
      { field: "buildingId", value: buildingId },
    ])
    .all(MAX_AREAS);
  const read = zoneStockReader(ctx, warehouseId);
  const sums = new Map<string, Sum>();
  const seen = new Map<
    string,
    { code: string; expires?: string | undefined }
  >();
  const count = (pallet: {
    readonly productId: string;
    readonly lot: string;
    readonly pieces: number;
    readonly expires?: string | undefined;
    readonly hold?: string | undefined;
  }) => {
    if (!pallet.lot || (productId && pallet.productId !== productId)) return;
    if (until && !(pallet.expires && pallet.expires <= until)) return;
    const key = `${pallet.productId}|${pallet.lot}`;
    seen.set(key, { code: pallet.lot, expires: pallet.expires });
    add(sums, key, pallet.pieces, pallet.hold !== undefined);
  };
  for (const { holds, pallets } of await Promise.all(
    zones.map(({ _id }) => read(_id)),
  ))
    for (const hold of holds) {
      const pallet = pallets.get(hold.palletId);
      if (pallet?.holdId === hold.id) count(pallet);
    }
  const { waiting, truncated } = await waitingInTotals(
    ctx,
    warehouseId,
    buildingId,
  );
  for (const pallet of waiting)
    count({
      productId: pallet.productId,
      lot: pallet.lot ?? "",
      pieces: pallet.quantity,
      expires: pallet.expiresOn,
      hold: pallet.holdReason,
    });
  const order = [...seen].sort(([, a], [, b]) => {
    const [x, y] = [a.expires ?? "9999", b.expires ?? "9999"];
    return x < y ? -1 : x > y ? 1 : a.code < b.code ? -1 : 1;
  });
  const label = labelReader(ctx, warehouseId);
  const costs = await maySeeCosts(ctx);
  const items = await Promise.all(
    order.slice(0, MAX_LISTED).map(async ([key, { code }]) => {
      const lot = await lotByCode(ctx, warehouseId, code);
      // Pallets made before lots were kept only have the code.
      return lot && key.startsWith(lot.productId)
        ? [{ ...(await lotView(lot, label, costs)), ...sums.get(key)! }]
        : [];
    }),
  );
  return {
    items: items.flat(),
    cursor: null,
    more: truncated || order.length > MAX_LISTED,
  };
}

/**
 * Lots: with a building all that are there now, else every lot a page at a
 * time. A page can hold fewer than `limit`; go on while there is a cursor.
 */
export async function listLots(
  ctx: TenantFunctionContext,
  input: ListInput,
  today: IsoDate,
) {
  const { warehouseId, buildingId, productId, expiringWithin } = input;
  const until =
    expiringWithin === undefined
      ? undefined
      : addDays(
          today,
          Math.max(0, Math.min(3_650, Math.floor(expiringWithin))),
        );
  if (buildingId) return lotsHere(ctx, { ...input, buildingId }, until);
  const page = await (
    productId
      ? ctx.tenantDb.byIndex<Lot>(
          "stockLots",
          "by_orgId_productId_receivedOn",
          [{ field: "productId", value: productId }],
        )
      : ctx.tenantDb.byIndex<Lot>("stockLots", "by_orgId_warehouseId_codeKey", [
          { field: "warehouseId", value: warehouseId },
        ])
  ).page({ ...pageOf(input), order: productId ? "desc" : "asc" });
  const rows = page.page.filter(
    (lot) =>
      lot.warehouseId === warehouseId &&
      (!until || (lot.expiresOn !== undefined && lot.expiresOn <= until)),
  );
  const sums = new Map<string, Sum>();
  const products = [...new Set(rows.map((lot) => lot.productId))];
  // Pallets made before lots were kept only have the code.
  const keyOf = (id: string, code: string) => `${id}|${code}`;
  const byCode = new Map(
    rows.map((lot) => [keyOf(lot.productId, lot.code), lot._id]),
  );
  const counted = new Set<string>();
  for (const id of products.slice(0, MAX_COUNTED)) {
    const live = await livePallets(ctx, warehouseId, id);
    if (live.more) continue;
    counted.add(id);
    for (const { pallet } of live.items) {
      const lot = pallet.lotId ?? byCode.get(keyOf(id, pallet.lot ?? ""));
      if (lot) add(sums, lot, pallet.quantity, pallet.holdReason !== undefined);
    }
  }
  const label = labelReader(ctx, warehouseId);
  const costs = await maySeeCosts(ctx);
  return {
    items: await Promise.all(
      rows.map(async (lot) => ({
        ...(await lotView(lot, label, costs)),
        // Null: not looked up for this page, its own page has them.
        ...(counted.has(lot.productId)
          ? (sums.get(lot._id) ?? { pieces: 0, pallets: 0, onHold: 0 })
          : { pieces: null, pallets: null, onHold: null }),
      })),
    ),
    cursor: nextOf(page),
    more: !page.isDone,
  };
}

/** A change of a whole lot has to see all of it. */
const MAX_TO_SEARCH = 4_000;

/** The live pallets of a lot, also the ones on the way. */
export async function palletsOfLot(
  ctx: TenantFunctionContext,
  lot: Pick<Lot, "_id" | "warehouseId" | "productId" | "code">,
): Promise<{ readonly items: LivePallet[]; readonly more: boolean }> {
  return livePallets(ctx, lot.warehouseId, lot.productId, {
    only: (pallet) =>
      pallet.lotId ? pallet.lotId === lot._id : pallet.lot === lot.code,
    most: MAX_TO_SEARCH,
  });
}

export async function readLot(
  ctx: TenantFunctionContext,
  args: {
    readonly warehouseId: Id<"warehouses">;
    readonly lotId?: Id<"stockLots"> | undefined;
    readonly code?: string | undefined;
  },
  today: IsoDate,
) {
  const { warehouseId } = args;
  const lot = args.lotId
    ? await rowOf<Lot>(ctx, "stockLots", warehouseId, args.lotId)
    : await lotByCode(ctx, warehouseId, args.code ?? "");
  if (!lot) return null;
  const building = buildingReader(ctx);
  const costs = await maySeeCosts(ctx);
  const { items, more } = await palletsOfLot(ctx, lot);
  const pallets = await Promise.all(
    items.map(async ({ pallet, placement, buildingId }) => {
      const locationId = placement && (await placeIdOf(ctx, placement));
      const place =
        locationId &&
        (await ctx.tenantDb.get<Doc<"locations">>("locations", locationId));
      return {
        id: pallet._id,
        code: pallet.code,
        pieces: pallet.quantity,
        expiresOn: pallet.expiresOn ?? null,
        building: buildingId && (await building(buildingId)),
        onTheWay: pallet.transferId !== undefined,
        /** Reserved places have the pallet on the way to them. */
        stored: pallet.status === "STORED",
        locationId,
        place: place ? place.code : null,
        hold: pallet.holdReason ?? null,
        shipmentId: pallet.shipmentId ?? null,
      };
    }),
  );
  const left = roundPieces(pallets.reduce((sum, p) => sum + p.pieces, 0));
  return {
    ...(await lotView(lot, labelReader(ctx, warehouseId), costs)),
    expired: isExpired({ expires: lot.expiresOn }, today),
    pallets,
    left,
    /** There are more pallets than one answer can look through. */
    more,
    ...(costs
      ? {
          value:
            lot.unitCost === undefined
              ? null
              : Math.round(left * lot.unitCost * 100) / 100,
        }
      : {}),
    ...(await goneOf(ctx, lot)),
    by: await peopleReader(ctx)(lot.createdByUserId),
    /** What happened to it: `stockHistorySubjects.subject`. */
    subject: lot._id,
  };
}

/** Pieces that left stock, by kind of change, from the lot's history. */
async function goneOf(ctx: TenantFunctionContext, lot: Lot) {
  const db = ctx.tenantDb;
  const subjects = await db
    .byIndex<Doc<"stockHistorySubjects">>(
      "stockHistorySubjects",
      "by_orgId_subject_at",
      [{ field: "subject", value: lot._id }],
    )
    .take(MAX_ENTRIES, "desc");
  const gone = new Map<string, number>();
  for (const entry of await Promise.all(
    subjects.map(({ historyId }) =>
      db.get<Doc<"stockHistory">>("stockHistory", historyId),
    ),
  )) {
    if (!entry || entry.undoneAt !== undefined) continue;
    for (const line of entry.lines)
      if (
        line.lot === lot.code &&
        line.productId === lot.productId &&
        line.pieces < 0
      )
        gone.set(
          entry.kind,
          roundPieces((gone.get(entry.kind) ?? 0) - line.pieces),
        );
  }
  return {
    gone: [...gone].map(([kind, pieces]) => ({ kind, pieces })),
    /** There is more history than these sums went through. */
    goneMore: subjects.length === MAX_ENTRIES,
  };
}
