/**
 * When a code at the door is over, and when its note is. One function says it
 * (`openCodes`): every call with a code asks it, and so does every stock change
 * and every undo that could end one (`followCodes`). A code that is over is
 * deleted, so that it looks like a wrong one and no undo brings it back. At
 * midnight and for the hash itself see `driverCodes.end`. Registers no
 * functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { IsoDate } from "../model/hr/calendar";
import type { Flow } from "../model/stock/flow";
import { goingStops } from "../model/stock/truckPlan";
import { trucksOf } from "./dayChecksRules";
import { loadOf, type Load } from "./loadsShared";
import { changesOf, type RecordedChange } from "./recorder";
import { stockRules } from "./rules";
import { buildingOf, dayOf, refused, type StockRefusal } from "./shared";

export type DriverCode = Doc<"stockDriverCodes">;
type Building = Doc<"storageBuildings">;
type Sending = Doc<"stockDispatches">;
type Warehouse = Id<"warehouses">;

/** Far more than may be open, so none is ever left out. */
const MAX_READ = 100;
/**
 * The newest sendings of a building that are looked at. Every sending is asked
 * about when it leaves, so those before them ended their codes already.
 */
const MAX_SENDINGS = 100;

export const codesOf = (
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  warehouseId: Warehouse,
) =>
  ctx.tenantDb
    .byIndex<DriverCode>("stockDriverCodes", "by_orgId_warehouseId", [
      { field: "warehouseId", value: warehouseId },
    ])
    .take(MAX_READ);

export const endCode = (ctx: TenantFunctionContext, { _id }: DriverCode) =>
  ctx.tenantDb.delete("stockDriverCodes", _id);

/** The code once its note does not count: the driver can say it again. */
const withoutNote = ({ note: _, ...code }: DriverCode) => ({
  ...code,
  saidAt: Date.now(),
  rev: code.rev + 1,
});
export const takeNoteOff = (ctx: TenantFunctionContext, code: DriverCode) => {
  const { _id, rev, saidAt } = withoutNote(code);
  return ctx.tenantDb.patch("stockDriverCodes", _id, {
    ...{ note: undefined, rev, saidAt },
  });
};

/** A code that is good now, with the truck it opens. */
export interface OpenCode {
  /** Without its note, and one `rev` later, when that does not count any more. */
  readonly code: DriverCode;
  readonly today: IsoDate;
  readonly flow: Flow;
  /** Null: the next truck of the building. */
  readonly load: Load | null;
  readonly building: Building;
}

export interface CodeRules {
  readonly driver: boolean;
  readonly flow: Flow;
  readonly today: IsoDate;
}
export async function codeRules(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
): Promise<CodeRules> {
  const [{ driver }, { flow }] = await Promise.all([
    trucksOf(ctx, warehouseId),
    stockRules(ctx, warehouseId),
  ]);
  return { driver, flow, today: dayOf(ctx) };
}

/** Whether drivers use their own phone here at all. */
export const codesAreOn = ({ driver, flow }: Omit<CodeRules, "today">) =>
  // What a driver says is no scan.
  driver && flow.scan !== "must";

/** Why there is no code for this truck now. */
export function whyNoCode(
  rules: CodeRules,
  /** The planned truck, or "next" for the next one of the building. */
  truck: Load | null | "next",
  building: Building | null,
): StockRefusal | null {
  const { driver, flow, today } = rules;
  if (!driver) return refused("DRIVER_CODES_OFF");
  if (!codesAreOn(rules)) return refused("DRIVER_CODES_SCAN");
  if (truck === "next") {
    if (flow.plan === "must") return refused("PLAN_FIRST");
  } else {
    if (truck?.status === "SENT")
      return refused("TRUCK_HAS_LEFT", { number: truck.number });
    if (
      !truck ||
      flow.plan === "off" ||
      (truck.status !== "PLANNED" && truck.status !== "LOADING") ||
      !goingStops(truck.stops).length
    )
      return refused("LOAD_NOT_FOUND");
    if (truck.leavesOn > today)
      return refused("DRIVER_CODE_LATER", { day: truck.leavesOn });
  }
  return building?.status === "ACTIVE" ? null : refused("BUILDING_NOT_FOUND");
}

/** Those of these codes that are good now. All the others are over. */
export async function openCodes(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  codes: readonly DriverCode[],
): Promise<readonly OpenCode[]> {
  if (!codes.length) return [];
  const rules = await codeRules(ctx, warehouseId);
  const { flow, today } = rules;
  const good = codes.filter(({ day }) => day === today && codesAreOn(rules));
  const at = buildings(
    ctx,
    warehouseId,
    Math.min(...good.map(({ createdAt }) => createdAt)),
  );
  const looked = await Promise.all(
    good.map(async (code) => {
      const { shipmentId } = code;
      const [load, { building, sendings }] = await Promise.all([
        shipmentId ? loadOf(ctx, { warehouseId, shipmentId }) : null,
        at(code.buildingId),
      ]);
      const moved =
        load &&
        (load.leavesOn !== code.leavesOn ||
          load.buildingId !== code.buildingId);
      if (moved || whyNoCode(rules, shipmentId ? load : "next", building))
        return [];
      const now = await afterLeaving(ctx, code, sendings);
      return now ? [{ code: now, today, flow, load, building: building! }] : [];
    }),
  );
  return looked.flat();
}

/** Each building once, with what left it since then and is still gone. */
function buildings(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  since: number,
) {
  const read = async (buildingId: Id<"storageBuildings">) => {
    const [building, rows] = await Promise.all([
      buildingOf(ctx, { warehouseId, buildingId }),
      ctx.tenantDb
        .byIndex<Sending>(
          "stockDispatches",
          "by_orgId_buildingId_sentAt",
          [{ field: "buildingId", value: buildingId }],
          { field: "sentAt", lower: { value: since, inclusive: true } },
        )
        .take(MAX_SENDINGS, "desc"),
    ]);
    const sendings = rows.filter(({ undoneAt }) => undoneAt === undefined);
    return { building, sendings };
  };
  const known = new Map<string, ReturnType<typeof read>>();
  return (id: Id<"storageBuildings">) => {
    const found = known.get(id) ?? read(id);
    known.set(id, found);
    return found;
  };
}

/**
 * The code after what left since. Null: its truck did, as far as anybody can
 * tell. Pallets the driver named are gone when a truck left with one of them:
 * - The code of a planned truck, and they left with another planned one: that
 *   was the truck of another driver. This one is still here, without its note.
 * - Any other way nobody can tell whose truck it was.
 *
 * One who named other pallets stands at another truck, so their code stays.
 */
async function afterLeaving(
  ctx: TenantFunctionContext,
  code: DriverCode,
  /** Of its building, also those that left before the code was made. */
  sendings: readonly Sending[],
): Promise<DriverCode | null> {
  const { note, shipmentId, createdAt, saidAt = createdAt } = code;
  const theirs = (some: readonly Sending[]) =>
    Promise.all(
      [...new Set(some.map((sending) => sending.shipmentId))].map((id) =>
        ctx.tenantDb.getX<Load>("stockShipments", id),
      ),
    );
  const since = sendings.filter(({ sentAt }) => sentAt >= saidAt);
  if (note) {
    const said = new Set<string>(note.palletIds);
    const took = since.filter(({ pallets }) =>
      pallets.some(({ palletId }) => said.has(palletId)),
    );
    if (!took.length) return code;
    return shipmentId && (await theirs(took)).every(({ stops }) => stops)
      ? withoutNote(code)
      : null;
  }
  // The next truck. Begun before the code, it was the one of another driver.
  return !shipmentId &&
    (await theirs(since)).some(
      (truck) => truck.unplanned && truck.createdAt >= createdAt,
    )
    ? null
    : code;
}

/** What a code hangs on, of the truck it opens. */
const HANGS_ON = ["stops", "leavesOn", "buildingId"] as const;

/**
 * Ends the codes that are over after a change, and takes off the notes that do
 * not count any more. It reads them only when a truck left, was cancelled or
 * got another plan, day or building, or when a rule changed: nothing else ends
 * one.
 */
export async function followCodes(
  ctx: TenantFunctionContext,
  warehouseId: Warehouse,
  changes: readonly RecordedChange[],
  /** What changed besides: plans by themselves, and rules. */
  also: { readonly plans: boolean; readonly rules?: boolean },
) {
  const left = changesOf<Sending>(changes, "stockDispatches").some(
    ({ before }) => !before,
  );
  const turned = changesOf<Load>(changes, "stockShipments").some(
    ({ before, after }) =>
      before &&
      ((before.status !== after.status &&
        (after.status === "SENT" || after.status === "CANCELLED")) ||
        HANGS_ON.some((field) => before[field] !== after[field])),
  );
  const ruled = changes.some(({ table }) => table === "stockSettings");
  if (!left && !turned && !ruled && !also.plans && !also.rules) return;
  const codes = await codesOf(ctx, warehouseId);
  const good = new Map(
    (await openCodes(ctx, warehouseId, codes)).map(({ code }) => [
      code._id,
      code,
    ]),
  );
  for (const code of codes) {
    const now = good.get(code._id);
    if (!now) await endCode(ctx, code);
    else if (code.note && !now.note) await takeNoteOff(ctx, code);
  }
}
