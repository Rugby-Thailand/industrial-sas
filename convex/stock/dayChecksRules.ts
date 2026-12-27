/** The truck settings of a warehouse. Registers no functions. */
import type { Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { truckRules } from "../model/stock/trucks";
import { stockSettingsRow } from "./rules";

export const trucksOf = async (
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
) => truckRules(await stockSettingsRow(ctx, warehouseId));
