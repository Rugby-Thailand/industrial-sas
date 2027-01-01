/**
 * Where a delivery goes: one of the customer's places in the app, or words
 * that somebody typed. Registers no functions.
 */
import type { Id } from "../_generated/dataModel";
import { readWorkCustomers } from "../customers";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { ORDER_LIMITS as LIMITS } from "../model/sales/orders";
import { words } from "./common";

interface Place {
  readonly place?: string | undefined;
  readonly siteId?: Id<"customerSites"> | undefined;
}

/** The customer's places in use, their usual one first. */
export async function placesOf(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
) {
  const [customer] = await readWorkCustomers(ctx, [customerId], {
    sites: true,
  });
  return (customer?.sites ?? []).map((site) => ({
    siteId: site.siteId,
    name: site.name,
    address: [
      site.line,
      site.subdistrict,
      site.district,
      site.province,
      site.postcode,
    ]
      .filter(Boolean)
      .join(" "),
  }));
}

/**
 * Checks and fills in a place, or names the field that is wrong. A place that
 * was chosen before stays, also when the customer does not use it any more.
 */
export function placeReader(
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
) {
  let known: ReturnType<typeof placesOf> | undefined;
  return async (
    { place, siteId }: Place,
    was?: Place,
  ): Promise<Place | "place" | "siteId"> => {
    const typed = words(place, LIMITS.place);
    if (typed === null) return "place";
    if (siteId === undefined) return { place: typed, siteId };
    const site = (await (known ??= placesOf(ctx, customerId))).find(
      (one) => one.siteId === siteId,
    );
    if (!site && was?.siteId !== siteId) return "siteId";
    return {
      place: typed ?? (site?.name.slice(0, LIMITS.place) || was?.place),
      siteId,
    };
  };
}
