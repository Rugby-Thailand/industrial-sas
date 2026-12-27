/**
 * What one scan on the floor's start screen means: the pallet and what comes
 * next for it, or what else the code is. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import { MAX_WITHOUT_KEY } from "../lib/palletJobs";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { nextSignOf } from "../model/stock/nextSigns";
import { numberKey } from "../model/stock/packJobs";
import { palletByCode, placeByCode } from "./board";
import { palletState, placeOf } from "./handlingPages";
import { pageAbout } from "./historyEntries";
import { MAX_OPEN } from "./jobs";
import { signedCustomerReader } from "./jobsReading";
import { palletsEndingIn } from "./packing";
import { ownerReader } from "./palletJobs";
import { peopleReader } from "./people";
import { buildingReader, labelReader } from "./productsShared";
import { stockRules } from "./rules";

type Pallet = Doc<"finishedGoodsPallets">;
type Job = Doc<"stockPackJobs">;
type Warehouse = Id<"warehouses">;

const PALLET_LABEL = "ISAS:PALLET:1:";
const MAX_CODE = 500;
/** Changes of one pallet read to find who held it. */
const MAX_BACK = 20;
/** A pallet leaves, comes back and leaves again. */
const MAX_BOOKINGS = 5;
const MAX_SENDINGS = 20;

interface SeenArgs {
  readonly warehouseId: Warehouse;
  readonly code: string;
}

/** A number that was typed, with or without "P-". */
const NUMBER = /^(?:P-?)?\d{1,6}$/i;

const withDigits = (text: string) =>
  text.replace(/[๐-๙]/g, (digit) => String(digit.charCodeAt(0) - 0x0e50));

export async function seenBy(ctx: TenantFunctionContext, args: SeenArgs) {
  const code = withDigits(args.code.trim());
  if (!code || code.length > MAX_CODE) return { kind: "unknown" as const };
  if (code.startsWith(PALLET_LABEL)) {
    // Only the square code names a pallet of another warehouse: the numbers
    // start again in each one.
    const pallet = await ctx.tenantDb.get<Pallet>(
      "finishedGoodsPallets",
      code.slice(PALLET_LABEL.length),
    );
    if (pallet?.warehouseId === args.warehouseId)
      return seenPallet(ctx, pallet);
    return pallet ? elsewhere(ctx, pallet) : { kind: "unknown" as const };
  }
  const pallet = await palletByCode(ctx, args.warehouseId, code);
  if (pallet) return seenPallet(ctx, pallet);
  const place = await placeByCode(ctx, args.warehouseId, code);
  if (place?.kind === "place")
    return { kind: "shelf" as const, place: place.code };
  return (
    (await seenSheet(ctx, args.warehouseId, code)) ??
    (await seenProduct(ctx, args.warehouseId, code)) ??
    (await choices(ctx, args.warehouseId, code)) ?? {
      kind: "unknown" as const,
    }
  );
}

/**
 * Several pallets may end in a short number, and none of them is it: somebody
 * chooses.
 */
async function choices(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  code: string,
) {
  if (!NUMBER.test(code)) return null;
  const items = await palletsEndingIn(ctx, { warehouseId }, code);
  return items.length ? { kind: "choose" as const, items } : null;
}

/** A pallet of a warehouse that this person may see, but is not looking at. */
async function elsewhere(ctx: TenantFunctionContext, pallet: Pallet) {
  if (!(await canAccessWarehouse(ctx, pallet.warehouseId)))
    return { kind: "unknown" as const };
  const warehouse = await ctx.tenantDb.getX<Doc<"warehouses">>(
    "warehouses",
    pallet.warehouseId,
  );
  const buildingId = await buildingIdOf(ctx, pallet);
  return {
    kind: "elsewhere" as const,
    id: pallet._id,
    code: pallet.code,
    warehouse: { id: warehouse._id, name: warehouse.name },
    building: buildingId ? await buildingReader(ctx)(buildingId) : null,
  };
}

async function buildingIdOf(ctx: TenantFunctionContext, pallet: Pallet) {
  if (pallet.retiredAt !== undefined) return undefined;
  const placement = pallet.placementId
    ? await ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
        "finishedGoodsPlacements",
        pallet.placementId,
      )
    : null;
  return placement?.buildingId ?? pallet.waitingBuildingId;
}

async function seenPallet(ctx: TenantFunctionContext, pallet: Pallet) {
  const owner = await ownerReader(ctx)(pallet);
  const label = labelReader(ctx, pallet.warehouseId);
  const state = palletState(pallet);
  const buildingId = await buildingIdOf(ctx, pallet);
  const job = owner?.job;
  const card = {
    kind: "pallet" as const,
    id: pallet._id,
    code: pallet.code,
    pieces: pallet.quantity,
    product: await label(pallet.productId),
    building: buildingId ? await buildingReader(ctx)(buildingId) : null,
    job: job
      ? {
          number: job.number,
          no: owner.no,
          /** So many other jobs share it. */
          more: owner.all.length - 1,
          deliveryOn: owner.day,
          customer: await signedCustomerReader(ctx)(job.customerId),
        }
      : null,
  };
  const { flow, nextSigns } = await stockRules(ctx, pallet.warehouseId);
  const comes = await nextFor(ctx, pallet, state);
  const sign = nextSignOf(nextSigns, pallet);
  return {
    ...card,
    /** Whether this business stores pallets on a spot at all. */
    storing: flow.store !== "off",
    /** Its sign. Null: the business uses none, or the pallet is gone. */
    sign:
      nextSigns.length && pallet.retiredAt === undefined
        ? (sign ?? ("READY" as const))
        : null,
    // Before anything else is done with it, it goes to its machine.
    ...(sign && (comes.next === "store" || comes.next === "stored")
      ? {
          ...comes,
          next: "machine" as const,
          stored: comes.next === "stored",
        }
      : comes),
  };
}

/** The one thing that comes next, in the order that matters on the floor. */
async function nextFor(
  ctx: TenantFunctionContext,
  pallet: Pallet,
  state: ReturnType<typeof palletState>,
) {
  if (state === "gone" || state === "missing") {
    if (pallet.retirementKind === "SHIPPED")
      return {
        next: "left" as const,
        left: await leftWith(ctx, pallet),
      };
    return state === "missing"
      ? { next: "missing" as const }
      : { next: "gone" as const, ended: pallet.retirementKind ?? "OTHER" };
  }
  if (state === "travelling")
    return {
      next: "travelling" as const,
      to: await destinationOf(ctx, pallet),
    };
  // On hold goes before everything else: nobody may move it on.
  const shipment = pallet.shipmentId
    ? await ctx.tenantDb.get<Doc<"stockShipments">>(
        "stockShipments",
        pallet.shipmentId,
      )
    : null;
  if (pallet.holdReason !== undefined)
    return {
      next: "hold" as const,
      hold: await heldBy(ctx, pallet),
      /** Still on a truck that is being filled: it has to come off there. */
      truck:
        shipment?.status === "LOADING"
          ? { id: shipment._id, number: shipment.number }
          : null,
    };
  if (shipment) {
    if (shipment?.status === "LOADING")
      return {
        next: "truck" as const,
        truck: { id: shipment._id, number: shipment.number },
      };
    if (shipment?.status === "PLANNED")
      return {
        next: "planned" as const,
        truck: { id: shipment._id, number: shipment.number },
      };
  }
  const placement = pallet.placementId
    ? await placeOf(ctx, pallet.placementId)
    : null;
  if (state === "waiting" || state === "reserved")
    return {
      next: "store" as const,
      /** The spot that is kept for it. */
      place: state === "reserved" ? (placement?.code ?? null) : null,
    };
  return { next: "stored" as const, place: placement?.code ?? "" };
}

async function destinationOf(ctx: TenantFunctionContext, pallet: Pallet) {
  const transfer = pallet.transferId
    ? await ctx.tenantDb.get<Doc<"stockTransfers">>(
        "stockTransfers",
        pallet.transferId,
      )
    : null;
  return transfer
    ? (await buildingReader(ctx)(transfer.toBuildingId)).name
    : null;
}

/** Why, and who put it on hold, and when. */
async function heldBy(ctx: TenantFunctionContext, pallet: Pallet) {
  const { items } = await pageAbout(ctx, pallet.warehouseId, pallet._id, {
    limit: MAX_BACK,
  });
  const entry = items.find(
    ({ text, undoneAt }: Doc<"stockHistory">) =>
      text.key === "pallets.held" && undoneAt === undefined,
  );
  return {
    reason: pallet.holdReason ?? "",
    at: entry?.at ?? null,
    by: entry ? (await peopleReader(ctx)(entry.byUserId)).name : null,
  };
}

/** When it left, with which truck and for whom. */
async function leftWith(ctx: TenantFunctionContext, pallet: Pallet) {
  const bookings = await ctx.tenantDb
    .byIndex<Doc<"stockShipmentPallets">>(
      "stockShipmentPallets",
      "by_orgId_palletId_active",
      [
        { field: "palletId", value: pallet._id },
        { field: "active", value: false },
      ],
    )
    .take(MAX_BOOKINGS, "desc");
  for (const { shipmentId } of bookings) {
    const sendings = await ctx.tenantDb
      .byIndex<Doc<"stockDispatches">>(
        "stockDispatches",
        "by_orgId_shipmentId",
        [{ field: "shipmentId", value: shipmentId }],
      )
      .take(MAX_SENDINGS, "desc");
    const sent = sendings.find(
      (row) =>
        row.undoneAt === undefined &&
        row.pallets.some(({ palletId }) => palletId === pallet._id),
    );
    if (!sent) continue;
    const shipment = await ctx.tenantDb.get<Doc<"stockShipments">>(
      "stockShipments",
      shipmentId,
    );
    const to =
      sent.to?.kind === "CUSTOMER" && sent.to.customerId
        ? await signedCustomerReader(ctx)(sent.to.customerId)
        : null;
    return {
      at: sent.sentAt,
      truck: shipment?.number ?? sent.number,
      to: to ?? null,
      name: sent.to?.name ?? null,
    };
  }
  return {
    at: pallet.retiredAt ?? null,
    truck: null,
    to: null,
    name: null,
  };
}

/** The code is a job's number: that is its paper sheet. */
async function seenSheet(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  code: string,
) {
  const key = numberKey(code);
  const job = await ctx.tenantDb
    .byIndex<Job>("stockPackJobs", "by_orgId_warehouseId_numberKey", [
      { field: "warehouseId", value: warehouseId },
      { field: "numberKey", value: key },
    ])
    .first();
  if (job) return { kind: "sheet" as const, number: job.number };
  const inStock = (numberKeyIs: { value: string } | "MISSING") =>
    ctx.tenantDb.byIndex<Doc<"finishedGoodsJobScans">>(
      "finishedGoodsJobScans",
      "by_orgId_warehouseId_voided_shippedAt_numberKey",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "voided", value: undefined, missing: true },
        { field: "shippedAt", value: undefined, missing: true },
        numberKeyIs === "MISSING"
          ? { field: "numberKey", value: undefined, missing: true }
          : { field: "numberKey", ...numberKeyIs },
      ],
    );
  let sheet = await inStock({ value: key }).first();
  // As `sheetsInStock`: sheets from before the key are compared one by one.
  sheet ??=
    (await inStock("MISSING").upTo(MAX_WITHOUT_KEY)).rows.find(
      ({ factoryOrder }) => numberKey(factoryOrder) === key,
    ) ?? null;
  return sheet ? { kind: "sheet" as const, number: sheet.factoryOrder } : null;
}

/** The bars on a sticker say the product, not the pallet. */
async function seenProduct(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  code: string,
) {
  const [product] = await ctx.tenantDb
    .byIndex<Doc<"finishedGoodsProducts">>(
      "finishedGoodsProducts",
      "by_orgId_warehouseId_sku",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "sku", value: code.toUpperCase() },
      ],
    )
    .take(1);
  if (product) return { kind: "product" as const, name: product.name };
  // The customer's own code, as it is written on a job.
  const { rows } = await ctx.tenantDb
    .byIndex<Job>("stockPackJobs", "by_orgId_warehouseId_status_deliveryOn", [
      { field: "warehouseId", value: warehouseId },
      { field: "status", value: "OPEN" },
    ])
    .upTo(MAX_OPEN);
  const job = rows.find(
    ({ productBarcode }) =>
      productBarcode?.trim().toUpperCase() === code.toUpperCase(),
  );
  return job
    ? {
        kind: "product" as const,
        name: job.productId
          ? (await labelReader(ctx, warehouseId)(job.productId)).name
          : (job.productText ?? "—"),
      }
    : null;
}
