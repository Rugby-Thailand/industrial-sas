/**
 * Writes one step of a layout. Every write goes through the inventory writer
 * of the calling mutation, so occupancy, surfaces and search follow.
 *
 * A place is a `locations` row: its id is inside the printed label. Rows are
 * therefore patched in place, archived instead of deleted, and an archived row
 * comes back when its code does.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { appendDomainAudit, type AuditChange } from "../lib/masterDataStore";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { writeContextOf } from "../lib/writeEnvelope";
import {
  mayReseat,
  nextTasks,
  type PlanTask,
} from "../model/storageMap/planChange";
import { stableText } from "../model/storageMap/plans";
import {
  makeStorageZoneQrValue,
  nextStorageRecordRevision,
} from "../model/storageLayout/storageZone";
import { MAX_RESEATED, openPlaces, reseatPlace } from "../stock";
import {
  exactPositions,
  type CodeClash,
  type PlanAssessment,
} from "./plansState";

/**
 * Places written by one call. The derived zone rows of a mutation are kept
 * exact up to 60 zones (`SURFACE_REFRESH_ZONE_BUDGET`); above that the whole
 * warehouse would wait for a rebuild.
 */
const PLACES_PER_STEP = 60;

type Drawn = NonNullable<PlanAssessment["drawn"]>;
type Task = PlanTask<CodeClash>;

/** Patches only when something differs, so a repeat writes nothing. */
const differs = (have: object, want: object) =>
  Object.entries(want).some(
    ([field, value]) =>
      stableText((have as Readonly<Record<string, unknown>>)[field]) !==
      stableText(value),
  );

const defaultPosition = (ctx: TenantFunctionContext, locationId: string) =>
  ctx.tenantDb
    .byIndex<Doc<"storagePositions">>(
      "storagePositions",
      "by_orgId_locationId",
      [{ field: "locationId", value: locationId }],
    )
    .first();

/** The building and its floors. Returns the ids the places need. */
async function writeFrame(
  ctx: TenantFunctionContext,
  { plan, stored }: PlanAssessment,
  { rows, change }: Drawn,
  warehouseId: Id<"warehouses">,
  now: number,
) {
  const db = ctx.tenantDb;
  const actor = ctx.tenant.actor._id;
  const stamp = { updatedAt: now, updatedByUserId: actor };
  const { building } = stored;
  const inUse =
    building?.status === "ACTIVE"
      ? {}
      : { status: "ACTIVE", activatedAt: now, activatedByUserId: actor };
  let buildingId: string;
  if (building) {
    buildingId = building._id;
    if (change.building)
      await db.patch("storageBuildings", buildingId, {
        ...rows.building,
        ...inUse,
        ...stamp,
        version: building.version + 1,
      });
  } else
    buildingId = await db.insert("storageBuildings", {
      warehouseId,
      code: plan.buildingCode,
      // Rows keep one name; the Thai one, as the warehouse says it.
      name: plan.name.th,
      ...rows.building,
      ...inUse,
      version: 1,
      createdAt: now,
      createdByUserId: actor,
      ...stamp,
    });
  const floors = new Map<number, string>(
    stored.floors.map((floor) => [floor.floorNumber, floor._id]),
  );
  for (const floor of rows.floors) {
    const was = stored.floors.find((f) => f.floorNumber === floor.floorNumber);
    if (!was)
      floors.set(
        floor.floorNumber,
        await db.insert("storageFloors", {
          ...floor,
          buildingId,
          warehouseId,
          version: 1,
          ...stamp,
        }),
      );
    else if (change.floors.changed.includes(floor.floorNumber))
      await db.patch("storageFloors", was._id, {
        ...floor,
        version: was.version + 1,
        ...stamp,
      });
  }
  return { buildingId, floors };
}

async function writePlace(
  ctx: TenantFunctionContext,
  assessment: PlanAssessment,
  task: Extract<Task, { kind: "write" }>,
  frame: { readonly buildingId: string; readonly floors: Map<number, string> },
  warehouseId: Id<"warehouses">,
  now: number,
) {
  const db = ctx.tenantDb;
  const actor = ctx.tenant.actor._id;
  const { code, row } = task.plan;
  const at = {
    buildingId: frame.buildingId,
    floorId: frame.floors.get(task.plan.floor)!,
  };
  const zone = task.stored && assessment.stored.zones.get(task.stored.zoneId);
  const registered = assessment.registered.get(code);
  let locationId: string;
  if (zone) {
    locationId = zone.locationId;
    if (!task.stored!.located || zone.floorId !== at.floorId)
      await db.patch("locations", locationId, { ...at, status: "ACTIVE" });
  } else if (registered) {
    // Staff registered this place by name before it was drawn. It keeps its
    // id, name and label, as when somebody drew it by hand.
    locationId = registered._id;
    await db.patch("locations", locationId, {
      ...at,
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
      version: (registered.version ?? 1) + 1,
      updatedAt: now,
      updatedByUserId: actor,
    });
  } else
    locationId = await db.insert("locations", {
      ...at,
      warehouseId,
      code,
      locationType: "FLOOR_BLOCK",
      status: "ACTIVE",
    });

  const label = zone?.label ?? registered?.label ?? code;
  const qrValue = zone?.qrValue ?? makeStorageZoneQrValue(locationId);
  const created = {
    warehouseId,
    locationId,
    code,
    qrValue,
    version: 1,
    createdAt: now,
    createdByUserId: actor,
    updatedAt: now,
    updatedByUserId: actor,
  };
  let zoneId: string;
  if (zone) {
    zoneId = zone._id;
    if (task.stored!.spots)
      for (const spot of await exactPositions(db, zoneId)) {
        await db.patch("locations", spot.locationId, { status: "INACTIVE" });
        await db.patch("storagePositions", spot._id, {
          status: "INACTIVE",
          ...nextStorageRecordRevision(spot),
          updatedByUserId: actor,
        });
      }
    await db.patch("storageZones", zoneId, {
      ...row,
      ...at,
      mode: "SIMPLE",
      status: "ACTIVE",
      ...nextStorageRecordRevision(zone),
      updatedByUserId: actor,
    });
  } else
    zoneId = await db.insert("storageZones", {
      ...row,
      ...at,
      ...created,
      label,
      mode: "SIMPLE",
      status: "ACTIVE",
    });

  // The one position that carries the goods of the place.
  const fields = {
    ...at,
    label,
    xMm: row.xMm,
    yMm: row.yMm,
    widthMm: row.widthMm,
    depthMm: row.depthMm,
    status: "ACTIVE",
  };
  const position = zone ? await defaultPosition(ctx, locationId) : null;
  if (!position)
    await db.insert("storagePositions", {
      ...fields,
      ...created,
      zoneId,
      kind: "DEFAULT",
      isDefault: true,
    });
  else if (differs(position, fields))
    await db.patch("storagePositions", position._id, {
      ...fields,
      ...nextStorageRecordRevision(position),
      updatedByUserId: actor,
    });
  return locationId as Id<"locations">;
}

/** Takes a place out of use, and the exact spots inside it. */
export async function archivePlace(
  ctx: TenantFunctionContext,
  zone: Doc<"storageZones">,
) {
  const db = ctx.tenantDb;
  const off = { status: "INACTIVE", updatedByUserId: ctx.tenant.actor._id };
  const position = await defaultPosition(ctx, zone.locationId);
  const positions = [
    ...(position ? [position] : []),
    ...((zone.mode ?? "SIMPLE") === "SIMPLE"
      ? []
      : await exactPositions(db, zone._id)),
  ];
  await db.patch("locations", zone.locationId, { status: "INACTIVE" });
  for (const spot of positions) {
    if (spot.locationId !== zone.locationId)
      await db.patch("locations", spot.locationId, { status: "INACTIVE" });
    await db.patch("storagePositions", spot._id, {
      ...off,
      ...nextStorageRecordRevision(spot),
    });
  }
  await db.patch("storageZones", zone._id, {
    ...off,
    ...nextStorageRecordRevision(zone),
  });
}

/**
 * Gives a place of another building a free code. Its rows, ids, label and
 * stock stay as they are; only a name that was the code follows it.
 */
async function renamePlace(
  ctx: TenantFunctionContext,
  { code, location, newCode }: CodeClash,
  now: number,
) {
  const db = ctx.tenantDb;
  const updatedByUserId = ctx.tenant.actor._id;
  const names = (row: { readonly label?: string }) => ({
    code: newCode,
    ...(row.label === code ? { label: newCode } : {}),
  });
  await db.patch("locations", location._id, {
    ...names(location),
    // Only places registered by name keep a version of their own.
    ...(location.version === undefined
      ? {}
      : { version: location.version + 1, updatedAt: now, updatedByUserId }),
  });
  for (const table of ["storageZones", "storagePositions"] as const) {
    const row = await db
      .byIndex<Doc<typeof table>>(table, "by_orgId_locationId", [
        { field: "locationId", value: location._id },
      ])
      .first();
    if (row)
      await db.patch(table, row._id, {
        ...names(row),
        ...nextStorageRecordRevision(row),
        updatedByUserId,
      });
  }
}

const auditOf = (tasks: readonly Task[]): AuditChange[] => {
  const list = (field: string, codes: readonly string[]) =>
    codes.length ? [{ field, to: codes.join(", ") }] : [];
  const written = tasks.filter((task) => task.kind === "write");
  return [
    ...tasks.flatMap((task) =>
      task.kind === "rename"
        ? [{ field: "renamed", from: task.clash.code, to: task.clash.newCode }]
        : [],
    ),
    ...list(
      "archived",
      tasks.flatMap((t) => (t.kind === "remove" ? [t.stored.code] : [])),
    ),
    ...list(
      "changed",
      written.filter((t) => t.stored?.active).map((t) => t.plan.code),
    ),
    ...list(
      "added",
      written.filter((t) => !t.stored?.active).map((t) => t.plan.code),
    ),
  ];
};

/** One step. The caller has checked that nothing blocks the plan. */
export async function applyPlanStep(
  ctx: TenantFunctionContext,
  assessment: PlanAssessment,
  drawn: Drawn,
  warehouseId: Id<"warehouses">,
): Promise<{ done: boolean; left: number }> {
  if (drawn.change.upToDate) return { done: true, left: 0 };
  const db = ctx.tenantDb;
  const now = Date.now();
  const { tasks, left: later } = nextTasks(
    drawn.change,
    assessment.clashes,
    PLACES_PER_STEP,
  );
  const frame = await writeFrame(ctx, assessment, drawn, warehouseId, now);
  const resized = new Set(
    drawn.change.changed
      .filter(mayReseat)
      .map(({ stored }) => stored.locationId),
  );
  const places = openPlaces(ctx, warehouseId);
  const done: Task[] = [];
  let pallets = 0;
  for (const task of tasks) {
    if (task.kind === "rename") await renamePlace(ctx, task.clash, now);
    else if (task.kind === "remove")
      await archivePlace(ctx, assessment.stored.zones.get(task.stored.zoneId)!);
    else {
      const was = task.stored?.locationId;
      const before = was && resized.has(was) ? await places.open(was) : null;
      pallets += before?.seats.length ?? 0;
      // The next step goes on here. One full place still gets its own step.
      if (pallets > MAX_RESEATED && done.length) break;
      await writePlace(ctx, assessment, task, frame, warehouseId, now);
      if (before) await reseatPlace(ctx, warehouseId, before);
    }
    done.push(task);
  }
  const left = later + tasks.length - done.length;

  const { rows } = drawn;
  if (left === 0) {
    // Last, so a building that says it follows a version really does.
    const drawing = {
      ...rows.drawing,
      revision: rows.revision,
      updatedAt: now,
    };
    if (assessment.stored.drawing)
      await db.patch(
        "storageLayoutDrawings",
        assessment.stored.drawing._id,
        drawing,
      );
    else
      await db.insert("storageLayoutDrawings", {
        ...drawing,
        warehouseId,
        buildingId: frame.buildingId,
      });
    await db.patch("storageBuildings", frame.buildingId, {
      layoutPlan: {
        key: assessment.plan.key,
        revision: rows.revision,
        appliedAt: now,
        appliedByUserId: ctx.tenant.actor._id,
      },
    });
  }
  await appendDomainAudit(
    writeContextOf(ctx, {
      table: "storageBuildings",
      operation: "storageLayout.plan.apply",
      requestId: ctx.requestId,
      warehouseId,
    }),
    {
      entityTable: "storageBuildings",
      entityId: frame.buildingId,
      changes: [
        { field: "plan", to: assessment.plan.key },
        ...auditOf(done),
        ...(left === 0 ? [{ field: "revision", to: rows.revision }] : []),
      ],
    },
  );
  return { done: left === 0, left };
}
