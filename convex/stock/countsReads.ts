/**
 * What a count shows. While the number is hidden, a person who counts a place
 * is not told which pallets the system has there, unless they may approve.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { dueOf, expectedIn, toApprove } from "../model/stock/counting";
import { differencesNow } from "./countsPosting";
import { openPlaces, placeIdOf } from "./places";
import {
  peopleReader,
  placeCodeReader,
  type Building,
  type BuildingStock,
} from "./reportsStock";
import { stockRules } from "./rules";
import { dayOf, rowOf } from "./shared";

export type Count = Doc<"stockCounts">;
export type CountLine = Doc<"stockCountLines">;
type Pallet = Doc<"finishedGoodsPallets">;

/**
 * Most places of one count. Closing it writes each of its lines, and undoing
 * that writes them again, which has to fit in one change.
 */
export const MAX_COUNT_PLACES = 600;
/** Places whose pallets come with one answer. */
const MAX_WITH_PALLETS = 60;
/** Places whose differences come with one answer. */
const MAX_DIFFERENCES = 200;
const MAX_SETTINGS = 5_000;

export async function countOf(
  ctx: TenantFunctionContext,
  args: { warehouseId: string; countId: string },
) {
  return rowOf<Count>(ctx, "stockCounts", args.warehouseId, args.countId);
}

/** Every line of a count, in the order of the walk. */
export async function linesOf(ctx: TenantFunctionContext, countId: string) {
  return ctx.tenantDb
    .byIndex<CountLine>("stockCountLines", "by_orgId_countId_order", [
      { field: "countId", value: countId },
    ])
    .all(MAX_COUNT_PLACES);
}

export async function mayApprove(ctx: TenantFunctionContext) {
  const held = await grantedPermissionsAmong(ctx, [CODE.stock.approveStock]);
  return held.length > 0;
}

/** Organisation admins may approve what they counted themselves. */
async function isAdmin(ctx: TenantFunctionContext) {
  const held = await grantedPermissionsAmong(ctx, [
    CODE.accessAdministration.update,
  ]);
  return held.length > 0;
}

/** Is the number of this place still a secret for whoever counts it? */
export const numberHidden = (
  count: Pick<Count, "blind">,
  line: Pick<CountLine, "status" | "firstNumber">,
) => count.blind && line.status !== "COUNTED" && line.firstNumber === undefined;

/**
 * Whose count is it to approve? `own`: they counted some of it themselves;
 * `allowed`: they may approve it all the same.
 */
export async function ownCount(
  ctx: TenantFunctionContext,
  count: Pick<Count, "warehouseId">,
  lines: readonly CountLine[],
) {
  const me = ctx.tenant.actor._id;
  const own = lines.some((line) => line.countedByUserId === me);
  if (!own) return { own, allowed: true };
  const { secondApprover } = await stockRules(ctx, count.warehouseId);
  return { own, allowed: !secondApprover || (await isAdmin(ctx)) };
}

/** Places with stock that are due, and the ones that waited longest. */
export async function duePlaces(
  ctx: TenantFunctionContext,
  at: Building,
  stock: BuildingStock,
) {
  const [settings, rules] = await Promise.all([
    ctx.tenantDb
      .byIndex<Doc<"stockPlaceSettings">>(
        "stockPlaceSettings",
        "by_orgId_buildingId",
        [{ field: "buildingId", value: at.buildingId }],
      )
      .upTo(MAX_SETTINGS),
    stockRules(ctx, at.warehouseId),
  ]);
  const countedOn = new Map(
    settings.rows.flatMap(({ locationId, countedAt }) =>
      countedAt === undefined ? [] : [[locationId, dayOf(ctx, countedAt)]],
    ),
  );
  const used = new Set(
    stock.pallets.flatMap(({ placeId }) =>
      placeId && stock.places.has(placeId) ? [placeId] : [],
    ),
  );
  return {
    ...dueOf(
      [...used].map((placeId) => {
        const on = countedOn.get(placeId);
        return { placeId, ...(on === undefined ? {} : { countedOn: on }) };
      }),
      dayOf(ctx),
      rules.countEveryDays,
    ),
    /** Places with stock. */
    inUse: used.size,
    never: [...used].filter((placeId) => !countedOn.has(placeId)),
    more: stock.more || settings.truncated,
  };
}

/** A count as every list shows it. */
export async function countCard(
  count: Count,
  person: ReturnType<typeof peopleReader>,
) {
  return {
    id: count._id,
    number: count.number,
    buildingId: count.buildingId,
    status: count.status,
    scope: count.scope,
    blind: count.blind,
    still: count.still,
    places: count.places,
    counted: count.counted,
    startedAt: count.createdAt,
    /** Who counted it; while it runs, who started it. */
    by: await person(count.endedByUserId ?? count.createdByUserId),
    ...(count.endedAt === undefined ? {} : { endedAt: count.endedAt }),
    ...(count.approvedByUserId
      ? { approvedBy: await person(count.approvedByUserId) }
      : {}),
    ...(count.missing === undefined ? {} : { missing: count.missing }),
    ...(count.found === undefined ? {} : { found: count.found }),
  };
}

/** A count with its places, or with only one of them. */
export async function countPage(
  ctx: TenantFunctionContext,
  count: Count,
  locationId?: Id<"locations">,
) {
  const all = await linesOf(ctx, count._id);
  const lines = locationId
    ? all.filter((line) => line.locationId === locationId)
    : all;
  const approver = await mayApprove(ctx);
  const person = peopleReader(ctx);
  const code = placeCodeReader(ctx);
  const places = openPlaces(ctx, count.warehouseId);
  const pallet = palletReader(ctx, code);
  const withPallets = lines.length <= MAX_WITH_PALLETS;
  const pending = new Set(
    count.status === "REVIEW" ? toApprove(lines).slice(0, MAX_DIFFERENCES) : [],
  );
  let differences = 0;

  const expectedOf = async (line: CountLine) => {
    if (line.status === "COUNTED") return line.expected;
    const open = await places.open(line.locationId);
    return open
      ? expectedIn(open).map(({ id }) => id as Id<"finishedGoodsPallets">)
      : [];
  };
  const view = async (line: CountLine) => {
    const hidden = numberHidden(count, line) && !approver;
    const differs = line.missing.length + line.found.length > 0;
    const shown = differs && differences++ < MAX_DIFFERENCES;
    // After the count somebody may have moved what it is about.
    const left = pending.has(line)
      ? new Set((await differencesNow(ctx, places, line)).changed)
      : undefined;
    const marked = async (id: Id<"finishedGoodsPallets">) => ({
      ...(await pallet(id)),
      ...(left?.has(id) ? { changed: true as const } : {}),
    });
    return {
      locationId: line.locationId,
      place: await code(line.locationId),
      status: line.status,
      /** Nothing is left to do here. */
      done: !line.active,
      ...(line.countedByUserId
        ? { by: await person(line.countedByUserId) }
        : {}),
      ...(line.countedAt === undefined ? {} : { countedAt: line.countedAt }),
      ...(line.firstNumber === undefined
        ? {}
        : { firstNumber: line.firstNumber }),
      ...(line.reason === undefined ? {} : { reason: line.reason }),
      ...(hidden ? { hidden: true as const } : {}),
      ...(line.status === "COUNTED" ? { listed: line.expected.length } : {}),
      ...(withPallets && !hidden
        ? {
            expected: await Promise.all(
              (await expectedOf(line)).map((id) => pallet(id)),
            ),
          }
        : {}),
      missing: shown ? await Promise.all(line.missing.map(marked)) : [],
      found: shown ? await Promise.all(line.found.map(marked)) : [],
    };
  };
  const views = await Promise.all(lines.map(view));
  const own = count.status === "REVIEW" && approver;
  return {
    ...(await countCard(count, person)),
    lines: views,
    /** There are more differences than come with one answer. */
    more: differences > MAX_DIFFERENCES,
    /** May this person approve it now? They may not approve their own count. */
    approval: own
      ? await ownCount(ctx, count, toApprove(all))
      : { own: false, allowed: false },
  };
}

function palletReader(
  ctx: TenantFunctionContext,
  code: ReturnType<typeof placeCodeReader>,
) {
  const products = new Map<string, Promise<string>>();
  const known = new Map<string, ReturnType<typeof read>>();
  const productName = (id: string) => {
    const name =
      products.get(id) ??
      ctx.tenantDb
        .get<Doc<"finishedGoodsProducts">>("finishedGoodsProducts", id)
        .then((row) => row?.name ?? "");
    products.set(id, name);
    return name;
  };
  const read = async (id: Id<"finishedGoodsPallets">) => {
    const row = await ctx.tenantDb.getX<Pallet>("finishedGoodsPallets", id);
    const placement =
      row.retiredAt === undefined && row.placementId
        ? await ctx.tenantDb.get<Doc<"finishedGoodsPlacements">>(
            "finishedGoodsPlacements",
            row.placementId,
          )
        : null;
    return {
      id,
      code: row.code,
      productId: row.productId,
      product: await productName(row.productId),
      pieces: row.quantity,
      ...(row.lot === undefined ? {} : { lot: row.lot }),
      /** The place the system has it in now. */
      ...(placement?.status === "STORED"
        ? { at: await code(await placeIdOf(ctx, placement)) }
        : {}),
    };
  };
  return (id: Id<"finishedGoodsPallets">) => {
    const row = known.get(id) ?? read(id);
    known.set(id, row);
    return row;
  };
}

/** Places whose number a person who counts must not learn elsewhere. */
export async function hiddenPlaces(
  ctx: TenantFunctionContext,
  buildingId: Id<"storageBuildings">,
): Promise<ReadonlySet<Id<"locations">>> {
  const [counter] = await grantedPermissionsAmong(ctx, [CODE.stock.countStock]);
  if (!counter || (await mayApprove(ctx))) return new Set();
  const lines = await ctx.tenantDb
    .byIndex<CountLine>("stockCountLines", "by_orgId_buildingId_active", [
      { field: "buildingId", value: buildingId },
      { field: "active", value: true },
    ])
    .all(MAX_SETTINGS);
  const counts = new Map<string, Promise<Count>>();
  const hidden = await Promise.all(
    lines.map(async (line) => {
      const count =
        counts.get(line.countId) ??
        ctx.tenantDb.getX<Count>("stockCounts", line.countId);
      counts.set(line.countId, count);
      return numberHidden(await count, line) ? [line.locationId] : [];
    }),
  );
  return new Set(hidden.flat());
}
