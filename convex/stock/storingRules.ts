/**
 * What the rules "store in a spot" and "check the count" refuse. Registers no
 * functions, so both loading and placing can ask without a cycle.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { flowRules } from "../model/stock/flow";
import { stockRules, stockSettingsRow } from "./rules";
import { refused, type StockRefusal } from "./shared";

type Pallet = Doc<"finishedGoodsPallets">;

/**
 * Where storing is a must, a pallet goes on a truck from a spot only. A place
 * that is only kept for it does not count: nobody put it there yet.
 */
export async function mustStandSomewhere(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  pallet: Pick<Pallet, "code" | "status">,
): Promise<StockRefusal | null> {
  if (pallet.status === "STORED") return null;
  const { flow } = await stockRules(ctx, warehouseId);
  return flow.store === "must"
    ? refused("PALLET_NOT_IN_A_SPOT", { pallet: pallet.code })
    : null;
}

/**
 * A pallet from the bay that has never had a spot: its count can be checked.
 * One that came back from a customer is looked at by whoever releases it.
 */
export const isUncounted = (
  pallet: Pick<Pallet, "packedAt" | "storedAt" | "cameBackAt">,
) =>
  pallet.packedAt !== undefined &&
  pallet.storedAt === undefined &&
  pallet.cameBackAt === undefined;

/**
 * Where the height on the pole is a must, somebody says it before a pallet
 * from the bay gets its first spot.
 */
export async function heightFirst(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  pallets: readonly Pallet[],
): Promise<StockRefusal | null> {
  const open = pallets.find(needsPole);
  if (!open) return null;
  const { height } = flowRules(await stockSettingsRow(ctx, warehouseId));
  return height === "must"
    ? refused("HEIGHT_FIRST", { pallet: open.code })
    : null;
}
export const needsPole = (
  pallet: Parameters<typeof isUncounted>[0] & Pick<Pallet, "poleAt">,
) => isUncounted(pallet) && pallet.poleAt === undefined;

/**
 * Before a pallet gets its first spot. `counted` is the number somebody says
 * is on it; a different one is changed first, with `packing.change`.
 */
export async function countFirst(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  pallets: readonly Pallet[],
  counted: number | undefined,
): Promise<StockRefusal | null> {
  if (counted !== undefined) {
    const [one] = pallets;
    return pallets.length === 1 && one!.quantity === counted
      ? null
      : refused("CHANGED_MEANWHILE", { pallet: one?.code ?? "" });
  }
  const open = pallets.find(isUncounted);
  if (!open) return null;
  const { flow } = await stockRules(ctx, warehouseId);
  return flow.count === "must"
    ? refused("COUNT_FIRST", { pallet: open.code })
    : null;
}
