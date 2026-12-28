/**
 * What a code at the door opens: the pallets for one truck, customer by
 * customer. The driver's page, their note and the pages of our people read the
 * same. Registers no functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { DRIVER_LIMITS, type DriverPalletState } from "../model/stock/driver";
import { floorReader } from "./customerFloor";
import { blockerOf, duePallets } from "./dayChecksOffer";
import { openCodes, type DriverCode, type OpenCode } from "./driverEnding";
import { atTheDoor } from "./fetchArea";
import { palletState } from "./handlingPages";
import { buildingWith, isRefusal, palletsHere } from "./handlingPallets";
import { signedCustomerReader } from "./jobsReading";
import type { Load } from "./loadsShared";
import { ownerReader, type Owner } from "./palletJobs";
import { placeIdOf, stillReader } from "./places";
import { planShown } from "./plansLoading";
import { placeCodeReader } from "./reportsStock";
import { seating } from "./seating";
import { bookingsOf } from "./shipmentsBooking";
import { mustStandSomewhere } from "./storingRules";

type Pallet = Doc<"finishedGoodsPallets">;
type Placement = Doc<"finishedGoodsPlacements">;
type SignedCustomer = Awaited<
  ReturnType<ReturnType<typeof signedCustomerReader>>
>;

/** All that a code needs to be good, asked again on every call. */
export const lookAtCode = async (
  ctx: TenantFunctionContext,
  code: DriverCode | null,
): Promise<OpenCode | null> =>
  (code && (await openCodes(ctx, code.warehouseId, [code]))[0]) ?? null;

export interface DriverPallet {
  readonly id: Id<"finishedGoodsPallets">;
  /** The number on its sticker. */
  readonly number: string;
  /** Where it stands. "" while it waits for a place. */
  readonly place: string;
  readonly state: DriverPalletState;
}
export interface DriverRow {
  readonly customer: SignedCustomer;
  readonly pallets: readonly DriverPallet[];
  /** So many of those that are `free` can go with this truck. */
  readonly goes: number;
}

/**
 * The customers of this truck: of a planned one its stops, the first stop
 * first; else everybody whose pallets are due, also those that are late.
 *
 * A plan says how many pallets of a job go, and never which ones. So all of
 * them are listed that are here and on no other truck, as the loading page
 * takes any of them too, and `goes` says how many.
 */
export async function driverRows(
  ctx: TenantFunctionContext,
  { code: { warehouseId }, building, load, flow, today }: OpenCode,
  /**
   * Only these numbers of the list are looked at, as each costs many reads:
   * for what a driver says. `goes` counts only them then.
   */
  only?: ReadonlySet<string>,
): Promise<{ readonly rows: readonly DriverRow[]; readonly more: boolean }> {
  const read = palletReader(ctx, { warehouseId, building, load, flow });
  const cut = (all: readonly Pallet[]) =>
    new Set(
      all
        .slice(0, DRIVER_LIMITS.listed)
        .filter(({ code }) => !only || only.has(code)),
    );
  const plan = await planShown(ctx, load, flow, today);
  if (plan) {
    const owner = ownerReader(ctx);
    // When there are too many, those that the plan would take itself.
    const { here, more } = await inBuilding(
      ctx,
      building._id,
      [...new Set([...plan.pallets, ...plan.ofJobs])].filter(
        ({ shipmentId }) =>
          shipmentId === undefined || shipmentId === load!._id,
      ),
    );
    const listed = cut(here);
    const items = await Promise.all(
      plan.ofJobs
        .filter((pallet) => listed.has(pallet))
        .map(async (pallet) => {
          const own = await owner(pallet);
          const view = await read(
            pallet,
            own?.job.customerId,
            plan.counting()(own),
          );
          return { owner: own, view: { ...view, owner: own } };
        }),
    );
    const rows = await plan.rows(items, floorReader(ctx, warehouseId));
    const goesToo = plan.counting();
    return {
      rows: [...rows]
        .sort((a, b) => a.stop - b.stop)
        .map(({ customer, pallets }) => ({
          customer,
          pallets,
          // As many as can: one that is shared counts for each of its jobs,
          // so it comes after those of one job.
          goes: pallets
            .filter(({ state }) => state === "free")
            .sort((a, b) => jobsOn(a.owner) - jobsOn(b.owner))
            .filter(({ owner }) => goesToo(owner)).length,
        })),
      more: plan.more || more,
    };
  }
  // The code of one truck never shows the rest of the building.
  if (load) return { rows: [], more: false };
  const due = (await duePallets(ctx, warehouseId, today, [building._id])).get(
    building._id,
  )!;
  const customer = signedCustomerReader(ctx);
  const rows = new Map<string, Promise<DriverPallet>[]>();
  const listed = cut(due.pallets.map(({ pallet }) => pallet));
  for (const { pallet, job } of due.pallets)
    if (listed.has(pallet))
      rows.set(job.customerId, [
        ...(rows.get(job.customerId) ?? []),
        read(pallet, job.customerId),
      ]);
  return {
    rows: (
      await Promise.all(
        [...rows].map(async ([id, some]) => {
          const pallets = await Promise.all(some);
          return {
            customer: await customer(id as Id<"customers">),
            pallets,
            goes: pallets.filter(({ state }) => state === "free").length,
          };
        }),
      )
    ).sort((a, b) => a.customer.name.localeCompare(b.customer.name)),
    more: due.more || due.pallets.length > DRIVER_LIMITS.listed,
  };
}

const jobsOn = (owner: Owner | null) => owner?.all.length ?? 0;

/** Placements that are read at a time. */
const AT_ONCE = 50;
/** Those of these pallets in a building, up to one more than the list has. */
async function inBuilding(
  ctx: TenantFunctionContext,
  buildingId: Id<"storageBuildings">,
  pallets: readonly Pallet[],
) {
  const here: Pallet[] = [];
  for (
    let i = 0;
    i < pallets.length && here.length <= DRIVER_LIMITS.listed;
    i += AT_ONCE
  ) {
    const some = pallets.slice(i, i + AT_ONCE);
    const at = await Promise.all(
      some.map(async (pallet) =>
        buildingWith({ pallet, placement: await placementOf(ctx, pallet) }),
      ),
    );
    here.push(...some.filter((_, n) => at[n] === buildingId));
  }
  return { here, more: here.length > DRIVER_LIMITS.listed };
}

const placementOf = async (
  ctx: TenantFunctionContext,
  { placementId }: Pallet,
) =>
  placementId
    ? ctx.tenantDb.get<Placement>("finishedGoodsPlacements", placementId)
    : null;

/** Where a pallet stands, as people read it. */
export function spotReader(ctx: TenantFunctionContext) {
  const code = placeCodeReader(ctx);
  return async (pallet: Pallet) => {
    const placement = await placementOf(ctx, pallet);
    return placement && palletState(pallet) === "stored"
      ? code(await placeIdOf(ctx, placement))
      : "";
  };
}

function palletReader(
  ctx: TenantFunctionContext,
  {
    warehouseId,
    building: { _id: buildingId },
    load,
    flow,
  }: Pick<OpenCode, "building" | "load" | "flow"> & {
    readonly warehouseId: Id<"warehouses">;
  },
) {
  const isStill = stillReader(ctx);
  const spot = spotReader(ctx);
  const floor = floorReader(ctx, warehouseId);
  let read: Promise<ReadonlySet<string>> | undefined;
  /** The pallets on this truck whose sticker was read. */
  const scanned = ({ _id }: Load) =>
    (read ??= bookingsOf(ctx, _id).then(
      (on) =>
        new Set(
          on.flatMap(({ row, pallet }) =>
            row.scannedAt === undefined ? [] : [pallet._id],
          ),
        ),
    ));
  const seats = seating(ctx, warehouseId);
  let door: ReturnType<typeof atTheDoor> | undefined;
  /** It has to go to the waiting area first. Nothing is read without the rule. */
  const isFetchedFirst = async (pallet: Pallet) => {
    if (flow.fetch !== "must") return false;
    const here = await palletsHere(
      ctx,
      { warehouseId },
      [pallet._id],
      seats.places,
    );
    if (isRefusal(here)) return true;
    door ??= atTheDoor(ctx, warehouseId, buildingId, seats);
    return (await door).isFetchedFirst(here[0]!);
  };
  const stateOf = async (
    pallet: Pallet,
    customerId: Id<"customers"> | undefined,
    hasRoom: boolean,
  ): Promise<DriverPalletState> => {
    const on = load !== null && pallet.shipmentId === load._id;
    const stays = on
      ? pallet.holdReason !== undefined
      : !hasRoom ||
        (await blockerOf(ctx, pallet, isStill)) ||
        (await mustStandSomewhere(ctx, warehouseId, pallet)) ||
        (await isFetchedFirst(pallet));
    if (stays) return "stays";
    if (
      (await floor.scans(customerId)) &&
      !(on && (await scanned(load)).has(pallet._id))
    )
      return "scan";
    return on ? "on" : "free";
  };
  return async (
    pallet: Pallet,
    /** Whose goods are on it. */
    customerId: Id<"customers"> | undefined,
    /** False: all that go of its job are on the truck already. */
    hasRoom = true,
  ): Promise<DriverPallet> => ({
    id: pallet._id,
    number: pallet.code,
    place: await spot(pallet),
    state: await stateOf(pallet, customerId, hasRoom),
  });
}
