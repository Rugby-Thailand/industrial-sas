/** The set-up check: what has to be filled in for one building. */
import type { Doc, Id } from "../_generated/dataModel";
import {
  membershipEffective,
  tenantAccessAdministratorReader,
} from "../lib/accessAdministrators";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import type { BoardProduct } from "../model/stock/board";
import { withoutPlace } from "../model/stock/reporting";
import { placeOfRows } from "../model/storageMap/rows";
import { settingsOf } from "./places";
import { lotsByCode, usualCosts } from "./reportsReads";
import { buildingStock, type Building } from "./reportsStock";
import { productReader, stockProductRows } from "./rules";
import { maySeeCosts } from "./people";

/** Areas and settings of one building. */
const MAX_ROWS = 5_000;
/** Places the map can show at once. */
const MAX_PLACES_NAMED = 400;
const MAX_NAMES = 10;

type CheckKey =
  | "CONDITIONS"
  | "FITS"
  | "MEASURED"
  | "DATES"
  | "COSTS"
  | "MINIMUMS"
  | "FIRST_COUNT"
  | "APPROVERS";
interface SetupCheck {
  readonly key: CheckKey;
  readonly ok: boolean;
  /** How many are missing; for `APPROVERS` how many people there are. */
  readonly count: number;
  /** The first products or lots it is about. */
  readonly names?: readonly string[];
  /** The first places it is about, to show or count them. */
  readonly placeIds?: readonly Id<"locations">[];
}

const missing = (
  key: CheckKey,
  count: number,
  more: Partial<SetupCheck> = {},
): SetupCheck => ({ key, ok: count === 0, count, ...more });

export async function setupChecks(ctx: TenantFunctionContext, at: Building) {
  const db = ctx.tenantDb;
  const building = [{ field: "buildingId", value: at.buildingId }];
  const stock = await buildingStock(ctx, at);
  const [zones, settings, minimums, lots, seesCosts, approvers] =
    await Promise.all([
      db
        .byIndex<Doc<"storageZones">>(
          "storageZones",
          "by_orgId_buildingId_code",
          building,
        )
        .upTo(MAX_ROWS),
      db
        .byIndex<Doc<"stockPlaceSettings">>(
          "stockPlaceSettings",
          "by_orgId_buildingId",
          building,
        )
        .upTo(MAX_ROWS),
      db
        .byIndex<Doc<"stockMinimums">>(
          "stockMinimums",
          "by_orgId_buildingId_productId",
          building,
        )
        .upTo(MAX_ROWS),
      lotsByCode(ctx, at.warehouseId),
      maySeeCosts(ctx),
      peopleWhoApprove(ctx, at.warehouseId),
    ]);
  const rowOf = await stockProductRows(ctx, at.warehouseId);
  const read = productReader(ctx, at.warehouseId, rowOf);
  const productIds = [...new Set(stock.pallets.map((p) => p.productId))];
  const products = (await Promise.all(productIds.map(read))).filter(
    (product): product is BoardProduct => product !== null,
  );
  const names = (list: readonly BoardProduct[]) =>
    list.slice(0, MAX_NAMES).map(({ name }) => name);

  const active = zones.rows.filter(({ status }) => status === "ACTIVE");
  const setFor = new Map(settings.rows.map((row) => [row.locationId, row]));
  const open = active.filter(
    (zone) =>
      !zone.storageCondition?.trim() && !setFor.get(zone.locationId)?.condition,
  );
  const homeless = withoutPlace(
    products,
    active.map((zone) => ({
      place: placeOfRows(zone, null, 1),
      settings: settingsOf(setFor.get(zone.locationId) ?? null),
    })),
  );
  const dated = new Set(
    products.flatMap(({ id, shelfLifeDays }) =>
      shelfLifeDays === undefined ? [] : [id],
    ),
  );
  const undated = [
    ...new Set(
      stock.pallets
        .filter((p) => dated.has(p.productId) && p.expires === undefined)
        .map(({ lot }) => lot),
    ),
  ];
  const usual = await usualCosts(rowOf, productIds);
  const free = [
    ...new Set(
      stock.pallets
        .filter(
          ({ lot, productId }) =>
            lots.lot(lot, productId)?.unitCost === undefined &&
            !usual.has(productId),
        )
        .map(({ lot }) => lot),
    ),
  ];
  // A minimum of 0 is none: its row stays when somebody takes it away.
  const least = new Set(
    minimums.rows.flatMap((row) => (row.least > 0 ? [row.productId] : [])),
  );
  const unlimited = products.filter(
    ({ id }) => !least.has(id as Id<"finishedGoodsProducts">),
  );
  // Goods without a lot count as one, which has no code to show.
  const lotNames = (codes: readonly string[]) =>
    codes.filter(Boolean).slice(0, MAX_NAMES);

  const uncounted = [
    ...new Set(
      stock.pallets.flatMap(({ placeId }) =>
        placeId &&
        stock.places.has(placeId) &&
        setFor.get(placeId)?.countedAt === undefined
          ? [placeId]
          : [],
      ),
    ),
  ];

  const checks: SetupCheck[] = [
    missing("CONDITIONS", open.length, {
      names: names(products.filter(({ condition }) => condition)),
      placeIds: open.slice(0, MAX_PLACES_NAMED).map((z) => z.locationId),
    }),
    missing("FITS", homeless.length, { names: names(homeless) }),
    missing("MEASURED", stock.pallets.filter(({ h }) => h === null).length),
    missing("DATES", undated.length, { names: lotNames(undated) }),
    ...(seesCosts
      ? [missing("COSTS", free.length, { names: lotNames(free) })]
      : []),
    missing("MINIMUMS", unlimited.length, { names: names(unlimited) }),
    missing("FIRST_COUNT", uncounted.length, {
      placeIds: uncounted.slice(0, MAX_PLACES_NAMED),
    }),
    { key: "APPROVERS", ok: approvers > 1, count: approvers },
  ];
  return {
    checks,
    ready: checks.filter(({ ok }) => ok).length,
    more: stock.more || zones.truncated || lots.more || settings.truncated,
  };
}

/** Everybody who may approve a count in this warehouse now. */
async function peopleWhoApprove(
  ctx: TenantFunctionContext,
  warehouseId: string,
) {
  const reader = tenantAccessAdministratorReader(ctx.tenantDb);
  const roleIds = await reader.rolesGranting(CODE.stock.approveStock);
  const roles = await Promise.all(roleIds.map(reader.role));
  const holders = await Promise.all(
    roles.flatMap((role) =>
      role?.status === "ACTIVE" ? [reader.holdersOf(role._id)] : [],
    ),
  );
  const membershipIds = new Set(
    holders.flat().map(({ membershipId }) => membershipId),
  );
  const now = Date.now();
  const people = await Promise.all(
    [...membershipIds].map(async (id) => {
      const membership = await reader.membership(id);
      if (!membership || !membershipEffective(membership, now)) return false;
      if (membership.scopeMode === "ORG_WIDE") return true;
      const scope = await ctx.tenantDb
        .byIndex<Doc<"membershipWarehouses">>(
          "membershipWarehouses",
          "by_orgId_membershipId_warehouseId",
          [
            { field: "membershipId", value: id },
            { field: "warehouseId", value: warehouseId },
          ],
        )
        .first();
      return scope !== null;
    }),
  );
  return people.filter(Boolean).length;
}
