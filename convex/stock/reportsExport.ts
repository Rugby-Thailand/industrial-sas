/**
 * Plain rows for a spreadsheet, a page at a time. A page can be shorter than
 * asked, or empty, while there is still a cursor.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { businessDayStart } from "../model/finishedGoods/dailyHistory";
import { addDays, isIsoDate } from "../model/hr/calendar";
import { roundMoney } from "../model/stock/reporting";
import { hiddenPlaces } from "./countsReads";
import { placeIdOf } from "./places";
import { maySeeCosts, productNamer } from "./reportsReads";
import {
  buildingStock,
  peopleReader,
  placeCodeReader,
  type Building,
} from "./reportsStock";
import type { HistoryKind } from "./command";
import { dayOf } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type History = Doc<"stockHistory">;

interface PageArgs extends Building {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}
export interface ExportArgs extends PageArgs {
  readonly what: "PALLETS" | "PRODUCTS" | "LOTS" | "HISTORY";
  readonly kinds?: readonly HistoryKind[] | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}
export interface ExportPage {
  readonly items: readonly object[];
  readonly cursor: string | null;
  /** Amounts may be too low: the building has more than one read can take. */
  readonly more?: boolean;
}

const sizeOf = ({ limit = 100 }: PageArgs) =>
  Math.min(Math.max(Math.trunc(limit), 1), 100);

export function exportPage(
  ctx: TenantFunctionContext,
  args: ExportArgs,
): Promise<ExportPage> {
  switch (args.what) {
    case "PALLETS":
      return palletRows(ctx, args);
    case "PRODUCTS":
      return productRows(ctx, args);
    case "LOTS":
      return lotRows(ctx, args);
    case "HISTORY":
      return historyRows(ctx, args);
  }
}

/** What stands somewhere, then what has a place kept, then what waits. */
const STEPS = [
  "STORED",
  "RESERVED",
  "AWAITING_PLACEMENT",
  "AWAITING_MEASUREMENT",
] as const;

async function palletRows(ctx: TenantFunctionContext, args: PageArgs) {
  const [name, inner] = (args.cursor ?? `${STEPS[0]}|`).split(/\|(.*)/s);
  const step = STEPS.indexOf(name as (typeof STEPS)[number]);
  if (step < 0) return { items: [], cursor: null };
  const request = { limit: sizeOf(args), cursor: inner || undefined };
  const { found, next } =
    step < 2
      ? await heldPallets(ctx, args, STEPS[step]!, request)
      : await waitingRows(ctx, args, STEPS[step]!, request);
  const cursor =
    next !== null
      ? `${STEPS[step]!}|${next}`
      : step + 1 < STEPS.length
        ? `${STEPS[step + 1]!}|`
        : null;

  const [seesCosts, hidden] = await Promise.all([
    maySeeCosts(ctx),
    hiddenPlaces(ctx, args.buildingId),
  ]);
  const code = placeCodeReader(ctx);
  const named = productNamer(ctx, args.warehouseId);
  const items = await Promise.all(
    found.map(async ({ pallet, placeId }) => {
      const lot = pallet.lotId
        ? await ctx.tenantDb.get<Doc<"stockLots">>("stockLots", pallet.lotId)
        : null;
      const unitCost = seesCosts ? lot?.unitCost : undefined;
      const { product, sku, unit } = await named(pallet);
      return {
        code: pallet.code,
        product,
        sku,
        unit,
        lot: pallet.lot ?? "",
        pieces: pallet.quantity,
        state: STEPS[step]!,
        // Whoever counts this place is not told what should stand there.
        ...(placeId && hidden.has(placeId)
          ? { hidden: true }
          : placeId
            ? { place: await code(placeId) }
            : {}),
        since: dayOf(ctx, pallet.arrivedAt ?? pallet.createdAt),
        ...(pallet.expiresOn ? { expiresOn: pallet.expiresOn } : {}),
        ...(pallet.holdReason ? { holdReason: pallet.holdReason } : {}),
        ...(pallet.widthMm && pallet.lengthMm && pallet.heightMm
          ? {
              widthMm: pallet.widthMm,
              depthMm: pallet.lengthMm,
              heightMm: pallet.heightMm,
            }
          : {}),
        ...(unitCost === undefined
          ? {}
          : { unitCost, value: roundMoney(unitCost * pallet.quantity) }),
      };
    }),
  );
  return { items, cursor };
}

type Request = { limit: number; cursor: string | undefined };
interface Found {
  readonly found: readonly {
    readonly pallet: Pallet;
    readonly placeId?: Id<"locations">;
  }[];
  readonly next: string | null;
}

async function heldPallets(
  ctx: TenantFunctionContext,
  at: Building,
  status: string,
  request: Request,
): Promise<Found> {
  const page = await ctx.tenantDb
    .byIndex<Placement>(
      "finishedGoodsPlacements",
      "by_orgId_buildingId_status",
      [
        { field: "buildingId", value: at.buildingId },
        { field: "status", value: status },
      ],
    )
    .page(request);
  const found = await Promise.all(
    page.page.map(async (placement) => {
      const pallet = await ctx.tenantDb.get<Pallet>(
        "finishedGoodsPallets",
        placement.palletId,
      );
      // The new place of a pallet that still stands elsewhere is no stock.
      return pallet && pallet.placementId === placement._id
        ? [{ pallet, placeId: await placeIdOf(ctx, placement) }]
        : [];
    }),
  );
  return {
    found: found.flat(),
    next: page.isDone ? null : page.continueCursor,
  };
}

async function waitingRows(
  ctx: TenantFunctionContext,
  at: Building,
  status: string,
  request: Request,
): Promise<Found> {
  const page = await ctx.tenantDb
    .byIndex<Pallet>(
      "finishedGoodsPallets",
      "by_orgId_warehouseId_retiredAt_status_statusChangedAt",
      [
        { field: "warehouseId", value: at.warehouseId },
        { field: "retiredAt", value: undefined, missing: true },
        { field: "status", value: status },
      ],
    )
    .page(request);
  return {
    found: page.page
      .filter(
        (pallet) =>
          pallet.transferId === undefined &&
          // Older pallets do not say where they wait.
          (pallet.waitingBuildingId ?? at.buildingId) === at.buildingId,
      )
      .map((pallet) => ({ pallet })),
    next: page.isDone ? null : page.continueCursor,
  };
}

interface Amount {
  readonly pallets: number;
  readonly pieces: number;
}
/** Pallets and pieces here, by product or by lot. */
async function amountsBy(
  ctx: TenantFunctionContext,
  at: Building,
  keyOf: (pallet: { productId: string; lot: string }) => string,
) {
  const stock = await buildingStock(ctx, at);
  const amounts = new Map<string, Amount>();
  for (const pallet of stock.pallets) {
    const key = keyOf(pallet);
    const { pallets, pieces } = amounts.get(key) ?? { pallets: 0, pieces: 0 };
    amounts.set(key, { pallets: pallets + 1, pieces: pieces + pallet.pieces });
  }
  return {
    of: (key: string) => amounts.get(key) ?? { pallets: 0, pieces: 0 },
    more: stock.more,
  };
}

async function productRows(ctx: TenantFunctionContext, args: PageArgs) {
  const db = ctx.tenantDb;
  const [here, seesCosts, page] = await Promise.all([
    amountsBy(ctx, args, ({ productId }) => productId),
    maySeeCosts(ctx),
    db
      .byIndex<Doc<"finishedGoodsProducts">>(
        "finishedGoodsProducts",
        "by_orgId_warehouseId_sku",
        [{ field: "warehouseId", value: args.warehouseId }],
      )
      .page({ limit: sizeOf(args), cursor: args.cursor }),
  ]);
  const items = await Promise.all(
    page.page
      .filter(({ status }) => status === "ACTIVE")
      .map(async (product) => {
        const [more, least] = await Promise.all([
          db
            .byIndex<Doc<"stockProducts">>(
              "stockProducts",
              "by_orgId_productId",
              [{ field: "productId", value: product._id }],
            )
            .unique(),
          db
            .byIndex<Doc<"stockMinimums">>(
              "stockMinimums",
              "by_orgId_buildingId_productId",
              [
                { field: "buildingId", value: args.buildingId },
                { field: "productId", value: product._id },
              ],
            )
            .unique(),
        ]);
        const perPallet = more?.piecesPerPallet ?? product.defaultQuantity;
        return {
          product: product.name,
          sku: product.sku,
          unit: product.unit,
          condition: product.storageCondition,
          ...here.of(product._id),
          ...(perPallet === undefined ? {} : { perPallet }),
          ...(least ? { least: least.least } : {}),
          ...(least?.orderUpTo === undefined
            ? {}
            : { orderUpTo: least.orderUpTo }),
          ...(more?.supplierName ? { supplier: more.supplierName } : {}),
          ...(seesCosts && more?.unitCost !== undefined
            ? { unitCost: more.unitCost }
            : {}),
        };
      }),
  );
  return {
    items,
    cursor: page.isDone ? null : page.continueCursor,
    more: here.more,
  };
}

/** Every lot of the warehouse, with what is left of it in this building. */
async function lotRows(ctx: TenantFunctionContext, args: PageArgs) {
  const [here, seesCosts, page] = await Promise.all([
    amountsBy(ctx, args, ({ lot }) => lot.toUpperCase()),
    maySeeCosts(ctx),
    ctx.tenantDb
      .byIndex<Doc<"stockLots">>("stockLots", "by_orgId_warehouseId_codeKey", [
        { field: "warehouseId", value: args.warehouseId },
      ])
      .page({ limit: sizeOf(args), cursor: args.cursor }),
  ]);
  const named = productNamer(ctx, args.warehouseId);
  const items = await Promise.all(
    page.page.map(async (lot) => {
      const { product, sku, unit } = await named(lot);
      const amount = here.of(lot.codeKey);
      const unitCost = seesCosts ? lot.unitCost : undefined;
      return {
        lot: lot.code,
        product,
        sku,
        unit,
        ...amount,
        receivedOn: lot.receivedOn,
        ...(lot.expiresOn ? { expiresOn: lot.expiresOn } : {}),
        ...(lot.supplierName ? { supplier: lot.supplierName } : {}),
        ...(lot.supplierLot ? { supplierLot: lot.supplierLot } : {}),
        ...(unitCost === undefined
          ? {}
          : { unitCost, value: roundMoney(unitCost * amount.pieces) }),
      };
    }),
  );
  return {
    items,
    cursor: page.isDone ? null : page.continueCursor,
    more: here.more,
  };
}

/** Changes that still count, the newest first, one row for each product. */
async function historyRows(ctx: TenantFunctionContext, args: ExportArgs) {
  const timezone = ctx.tenant.organization.settings.timezone;
  const startOf = (day: string | undefined) =>
    day !== undefined && isIsoDate(day)
      ? businessDayStart(timezone, day)
      : undefined;
  const from = startOf(args.from);
  const until =
    args.to !== undefined && isIsoDate(args.to)
      ? startOf(addDays(args.to, 1))
      : undefined;
  const page = await ctx.tenantDb
    .byIndex<History>(
      "stockHistory",
      "by_orgId_buildingId_at",
      [{ field: "buildingId", value: args.buildingId }],
      from === undefined && until === undefined
        ? undefined
        : {
            field: "at",
            ...(from === undefined
              ? {}
              : { lower: { value: from, inclusive: true } }),
            ...(until === undefined
              ? {}
              : { upper: { value: until, inclusive: false } }),
          },
    )
    .page({ limit: sizeOf(args), cursor: args.cursor, order: "desc" });
  const seesCosts = await maySeeCosts(ctx);
  const person = peopleReader(ctx);
  const named = productNamer(ctx, args.warehouseId);
  const items = await Promise.all(
    page.page
      .filter(
        ({ kind, undoneAt }) =>
          undoneAt === undefined && (!args.kinds || args.kinds.includes(kind)),
      )
      .map(async (entry) => ({
        at: entry.at,
        kind: entry.kind,
        by: await person(entry.byUserId),
        text: entry.text,
        ...(entry.reason ? { reason: entry.reason } : {}),
        ...(entry.party ? { party: entry.party } : {}),
        lines: await Promise.all(
          entry.lines.map(async ({ value, ...line }) => ({
            ...(await named(line)),
            ...(seesCosts && value !== undefined ? { value } : {}),
          })),
        ),
      })),
  );
  return { items, cursor: page.isDone ? null : page.continueCursor };
}
