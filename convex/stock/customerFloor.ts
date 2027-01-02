/**
 * What the floor does for one customer, by the rules of the warehouse and the
 * switches of the customer (`model/customers/floor.ts`). Registers no
 * functions.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { arrivalFor } from "../model/stock/arrivals";
import { usualDelivery } from "../model/stock/carriers";
import { flowRules, type StepState } from "../model/stock/flow";
import { truckRules } from "../model/stock/trucks";
import { stockSettingsRow } from "./rules";
import { refused, type StockRefusal } from "./shared";
import type { Booked } from "./shipmentsBooking";

type Dispatch = Doc<"stockDispatches">;
type CustomerId = Id<"customers">;
type OnItsWay = Pick<Dispatch, "awaits" | "carrier" | "expectedAt">;

/** Reads the rules once and each customer once, however many are asked for. */
export function floorReader(
  ctx: Pick<TenantFunctionContext, "tenantDb">,
  warehouseId: Id<"warehouses">,
) {
  let row: ReturnType<typeof stockSettingsRow> | undefined;
  const settings = () => (row ??= stockSettingsRow(ctx, warehouseId));
  const flow = async () => flowRules(await settings());
  const customers = new Map<string, Promise<Doc<"customers"> | null>>();
  const customerOf = (id: CustomerId | undefined) => {
    if (!id) return null;
    const customer =
      customers.get(id) ?? ctx.tenantDb.get<Doc<"customers">>("customers", id);
    customers.set(id, customer);
    return customer;
  };
  /** Whether somebody says what arrived with a sending like this. */
  const arrival = async (to: Dispatch["to"]): Promise<StepState> => {
    // Goods for one of our own buildings are received there.
    if (to?.kind === "BUILDING") return "off";
    const { arrive } = await flow();
    return arrivalFor(
      arrive,
      arrive === "must" ? null : await customerOf(to?.customerId),
    );
  };
  return {
    arrival,
    /**
     * What a sending that leaves now keeps about the way to its customer: the
     * usual company drives it, so nobody has to type that at the door.
     */
    leaves: async (to: Dispatch["to"], sentAt: number): Promise<OnItsWay> => {
      const asked = await arrival(to);
      if (asked === "off") return {};
      const { carriers } = truckRules(await settings());
      return {
        awaits: asked,
        ...(to?.kind === "CUSTOMER" ? usualDelivery(carriers, sentAt) : {}),
      };
    },
    /** Whether the sticker of every pallet is read at the truck. */
    scans: async (id: CustomerId | undefined): Promise<boolean> =>
      (await flow()).scan === "must" ||
      (await customerOf(id))?.floor?.scan === true,
    /** Whether the old paper sheet prints beside the sticker. */
    sheet: async (id: CustomerId): Promise<boolean> =>
      (await customerOf(id))?.floor?.sheet === true,
  };
}
export type FloorReader = ReturnType<typeof floorReader>;

/**
 * Whether somebody must still say what arrived with a truck. The rule can be
 * another one since it left, and then nobody is asked (`roadReading`).
 */
export function arrivalRequired(ctx: Pick<TenantFunctionContext, "tenantDb">) {
  const floors = new Map<Id<"warehouses">, FloorReader>();
  return async ({ warehouseId, awaits, to, undoneAt }: Dispatch) => {
    if (awaits !== "must" || undoneAt !== undefined) return false;
    const floor = floors.get(warehouseId) ?? floorReader(ctx, warehouseId);
    floors.set(warehouseId, floor);
    return (await floor.arrival(to)) === "must";
  };
}

export const customerIdOf = (to: Dispatch["to"]) =>
  to?.kind === "CUSTOMER" ? to.customerId : undefined;

/**
 * Pallets of a customer who wants every one of them scanned, and that nobody
 * did. Others on the same truck may go as they are.
 */
export async function scanFirst(
  floor: FloorReader,
  leaving: readonly Booked[],
  sendings: readonly {
    readonly to?: Dispatch["to"];
    readonly palletIds: readonly string[];
  }[],
): Promise<StockRefusal | null> {
  const unread = new Set<string>(
    leaving.flatMap(({ row, pallet }) =>
      row.scannedAt === undefined ? [pallet._id] : [],
    ),
  );
  let pallets = 0;
  for (const { to, palletIds } of sendings) {
    const own = palletIds.filter((id) => unread.has(id)).length;
    if (own && (await floor.scans(customerIdOf(to)))) pallets += own;
  }
  return pallets ? refused("SCAN_THE_TRUCK", { pallets }) : null;
}
