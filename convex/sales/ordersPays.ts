/** When a customer pays an order that goes in more than one part. */
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { Pays } from "../model/sales/deliveries";
import type { Order } from "./ordersShared";

/** Orders one suggestion looks back at. */
const MAX_BACK = 20;

/** What this customer had last time; at each delivery until there was one. */
export async function paysBefore(
  { tenantDb }: Pick<TenantFunctionContext, "tenantDb">,
  { _id, customerId }: Pick<Order, "_id" | "customerId">,
): Promise<Pays> {
  const before = await tenantDb
    .byIndex<Order>("salesOrders", "by_orgId_customerId_updatedAt", [
      { field: "customerId", value: customerId },
    ])
    .take(MAX_BACK, "desc");
  return before.find((one) => one._id !== _id && one.pays)?.pays ?? "EACH";
}
