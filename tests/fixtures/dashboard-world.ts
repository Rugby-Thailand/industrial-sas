import type { Doc, Id, TableNames } from "../../convex/_generated/dataModel";
import { ZONE_OCCUPANCY_VERSION } from "../../convex/lib/zoneOccupancy";
import { normalizeCustomerName } from "../../convex/model/customers/customers";
import { steadyZoneDay } from "../../convex/model/finishedGoods/dailyHistory";
import {
  daysInMonth,
  withDays,
} from "../../convex/model/finishedGoods/zoneMonths";
import { fromLocal } from "../../convex/model/hr/calendar";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "./convex-tenant-world";
import { zeroCounts } from "./dashboard-counts";

type Ctx = Parameters<Parameters<ConvexTenantWorld["t"]["run"]>[0]>[0];
type Fields<T extends TableNames> = Partial<
  Omit<Doc<T>, "_id" | "_creationTime">
>;
type Floor = {
  buildingId: Id<"storageBuildings">;
  floorId: Id<"storageFloors">;
};
type Zone = { buildingId: Id<"storageBuildings">; zoneId: Id<"storageZones"> };

const modules = Object.fromEntries(
  Object.entries(import.meta.glob("../../convex/dashboard/*.ts")).map(
    ([path, load]) => [path.replace("../../convex/", "../convex/"), load],
  ),
);
export const TODAY = "2026-12-10";
export const at = (date: string) => fromLocal(date, 600, 420);
export const VIEWER = {
  roleA: "DASHBOARD_VIEWER",
  extraRoles: [
    {
      key: "DASHBOARD_VIEWER",
      permissionCodes: ["finishedGoods.dashboard.read"],
    },
  ],
};
export async function dashboardWorld(
  options: Parameters<typeof seedConvexAuthorization>[1] = {
    roleA: "ORG_ADMIN",
  },
) {
  const world = await createConvexTenantWorld(modules);
  await seedConvexAuthorization(world, options);
  const actor = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const warehouseId = world.warehouses.alphaA;
  const live = (filters: object = {}) => ({
    warehouseId,
    today: TODAY,
    filters,
  });
  return { world, actor, warehouseId, live };
}

export function jobScan(
  world: ConvexTenantWorld,
  factoryOrder: string,
  createdAt: number,
  fields: Omit<Fields<"finishedGoodsJobScans">, "orgId"> = {},
) {
  return {
    warehouseId: world.warehouses.alphaA,
    factoryOrder,
    productBarcodeText: factoryOrder,
    locationText: "DOCK",
    mapped: false,
    source: "MANUAL" as const,
    createdAt,
    updatedAt: createdAt,
    createdByUserId: world.userA,
    updatedByUserId: world.userA,
    ...fields,
  };
}

export function occupancySummary(
  warehouseId: Id<"warehouses">,
  zone: Zone,
  storedFootprintAreaSqMm: number,
  held = 1,
) {
  return {
    warehouseId,
    buildingId: zone.buildingId,
    zoneId: zone.zoneId,
    version: ZONE_OCCUPANCY_VERSION,
    complete: true,
    held,
    unmeasured: 0,
    buildingMismatch: false,
    storedFootprintAreaSqMm,
    heldFootprintAreaSqMm: 0,
  };
}

/** Bind raw seed rows to one transaction. Writes under test still go through the real commands. */
export function dashboardRows(ctx: Ctx, world: ConvexTenantWorld) {
  const { orgA: orgId, userA } = world;
  const warehouseId = world.warehouses.alphaA;
  const scope = { orgId, warehouseId };
  const updated = { updatedAt: 1, updatedByUserId: userA };
  const stamps = { ...updated, createdAt: 1, createdByUserId: userA };
  const customer = (
    code: string,
    name: string,
    fields: Fields<"customers"> = {},
  ) =>
    ctx.db.insert("customers", {
      orgId,
      code,
      name,
      normalizedName: normalizeCustomerName(name),
      status: "ACTIVE",
      version: 1,
      ...stamps,
      ...fields,
    });

  async function building(
    code: string,
    fields: Fields<"storageBuildings"> = {},
  ) {
    const widthMm = fields.widthMm ?? 10_000;
    const depthMm = fields.depthMm ?? 10_000;
    const heightMm = fields.defaultFloorHeightMm ?? 3_000;
    const area = {
      grossAreaSqMm: widthMm * depthMm,
      reservedAreaSqMm: 0,
      usableAreaSqMm: widthMm * depthMm,
    };
    const site = {
      orgId: fields.orgId ?? orgId,
      warehouseId: fields.warehouseId ?? warehouseId,
    };
    const buildingId = await ctx.db.insert("storageBuildings", {
      ...site,
      code,
      name: `Building ${code}`,
      widthMm,
      depthMm,
      defaultFloorHeightMm: heightMm,
      floorCount: 1,
      totalHeightMm: heightMm,
      ...area,
      status: "ACTIVE",
      version: 1,
      ...stamps,
      ...fields,
    });
    const floorId = await ctx.db.insert("storageFloors", {
      ...site,
      buildingId,
      floorNumber: 1,
      widthMm,
      depthMm,
      heightMm,
      ...area,
      version: 1,
      ...updated,
    });
    return { buildingId, floorId };
  }
  async function zone(
    { buildingId, floorId }: Floor,
    code: string,
    fields: Fields<"storageZones"> = {},
  ) {
    const locationId = await ctx.db.insert("locations", {
      ...scope,
      code,
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });
    const zoneId = await ctx.db.insert("storageZones", {
      ...scope,
      buildingId,
      floorId,
      locationId,
      code,
      label: code,
      qrValue: `ISAS:LOCATION:1:${locationId}`,
      xMm: 0,
      yMm: 0,
      widthMm: 2_000,
      depthMm: 2_000,
      maxStackHeightMm: 3_000,
      status: "ACTIVE",
      ...stamps,
      ...fields,
    });
    return { buildingId, zoneId, locationId };
  }
  const occupancy = (
    zone: Zone,
    area: number,
    held = 1,
    fields: Fields<"storageZoneOccupancy"> = {},
  ) =>
    ctx.db.insert("storageZoneOccupancy", {
      orgId,
      ...occupancySummary(warehouseId, zone, area, held),
      ...fields,
    });
  const ready = (ready = true) =>
    ctx.db.insert("storageZoneOccupancyReadiness", {
      ...scope,
      version: ZONE_OCCUPANCY_VERSION,
      ready,
    });
  const historyFrom = (date: string) =>
    ctx.db.insert("finishedGoodsHistoryStarts", { orgId, startedAt: at(date) });
  const stats = (
    businessDate: string,
    counts: Fields<"finishedGoodsDailyStats">,
    customerId?: Id<"customers">,
    warehouse = warehouseId,
  ) =>
    ctx.db.insert("finishedGoodsDailyStats", {
      orgId,
      warehouseId: warehouse,
      businessDate,
      ...(customerId ? { customerId } : {}),
      ...zeroCounts,
      ...counts,
    });
  const stock = (
    businessDate: string,
    stockJobs: number,
    oldStockJobs: number,
    customerId?: Id<"customers">,
  ) =>
    ctx.db.insert("finishedGoodsDailyStock", {
      ...scope,
      businessDate,
      stockJobs,
      oldStockJobs,
      ...(customerId ? { customerId } : {}),
    });
  const scan = (
    order: string,
    date: string,
    { orgId: scanOrg = orgId, ...fields }: Fields<"finishedGoodsJobScans"> = {},
  ) =>
    ctx.db.insert("finishedGoodsJobScans", {
      orgId: scanOrg,
      version: 1,
      ...jobScan(world, order, at(date), fields),
    });
  const day = (
    { buildingId, zoneId }: Zone,
    businessDate: string,
    peakPct: number,
    fields: Fields<"storageZoneDailyOccupancy"> = {},
  ) =>
    ctx.db.insert("storageZoneDailyOccupancy", {
      ...scope,
      buildingId,
      zoneId,
      businessDate,
      peakPct,
      lastPct: peakPct,
      peakHeldCount: 1,
      lastHeldCount: 1,
      ...fields,
    });
  function month(
    { buildingId, zoneId }: Zone,
    month: string,
    pct: (date: string) => number | null,
  ) {
    const days = Array.from({ length: daysInMonth(month) }, (_, i) => {
      const date = `${month}-${String(i + 1).padStart(2, "0")}`;
      const level = date > TODAY ? null : pct(date);
      return level === null
        ? []
        : [{ date, day: steadyZoneDay({ pct: level, held: 1 }) }];
    }).flat();
    const slots = withDays(month, null, days);
    return ctx.db.insert("storageZoneMonthlyOccupancy", {
      ...scope,
      zoneId,
      buildingId,
      month,
      peakPcts: [...slots.peakPcts],
      lastPcts: [...slots.lastPcts],
    });
  }
  return {
    stamps,
    customer,
    building,
    zone,
    occupancy,
    ready,
    historyFrom,
    stats,
    stock,
    scan,
    day,
    month,
  };
}

/** The live dashboard and Space both need the active, inactive and draft zones. */
export async function warehouseWithZones() {
  const base = await dashboardWorld();
  const { world } = base;
  const ids = await world.t.run(async (ctx) => {
    const { building, zone, customer, occupancy, ready, historyFrom } =
      dashboardRows(ctx, world);
    const alpha = await customer("ALPHA", "Alpha Buyer");
    const x = await building("X");
    const y = await building("Y");
    const draft = await building("D", { status: "DRAFT" });
    const first = await zone(x, "X-Z1");
    const second = await zone(x, "X-Z2");
    const empty = await zone(y, "Y-Z4");
    await zone(x, "X-OFF", { status: "INACTIVE" });
    const hidden = await zone(draft, "D-Z1");
    await occupancy(first, 3_900_000, 4); // 97.5% of 2 m × 2 m
    await occupancy(second, 1_000_000, 1);
    await occupancy(hidden, 4_000_000, 2);
    await ready();
    await historyFrom("2026-11-25");
    return {
      alpha,
      buildingX: x.buildingId,
      buildingY: y.buildingId,
      z1: first.zoneId,
      z2: second.zoneId,
      z4: empty.zoneId,
    };
  });
  return { ...base, ...ids };
}
