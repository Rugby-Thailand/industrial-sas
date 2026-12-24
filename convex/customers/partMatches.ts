/**
 * Customers whose own part number is printed on a waiting ticket. Only a
 * suggestion, with the number as its reason: a number two customers share
 * suggests both, and nothing here links a ticket.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import { customerPartKey } from "../model/customers/partNumbers";
import { readOnce } from "./childWrites";
import { customerSummary } from "./validators";

type Scan = Pick<
  Doc<"finishedGoodsJobScans">,
  "warehouseId" | "partName" | "productBarcodeText" | "factoryOrder"
>;
/** Distinct numbers one review page looks up. */
const MAX_LOOKUPS = 60;
/** Customers sharing one number that are shown. */
const MAX_SHARED = 5;

export const partMatch = v.object({
  ...customerSummary.fields,
  partNo: v.string(),
  factoryOrder: v.string(),
});
interface PartMatch {
  readonly customer: Doc<"customers">;
  /** The number as saved on the product. */
  readonly partNo: string;
  /** A ticket that carries it. */
  readonly factoryOrder: string;
}

export function createPartMatchReader(db: TenantDocumentAccess) {
  const lookups = new Map<
    string,
    Promise<readonly Omit<PartMatch, "factoryOrder">[]>
  >();
  const customerOf = readOnce((customerId: Id<"customers">) =>
    db.get<Doc<"customers">>("customers", customerId),
  );

  async function lookUp(warehouseId: Id<"warehouses">, key: string) {
    const products = await db
      .byIndex<Doc<"finishedGoodsProducts">>(
        "finishedGoodsProducts",
        "by_orgId_warehouseId_customerPartKey",
        [
          { field: "warehouseId", value: warehouseId },
          { field: "customerPartKey", value: key },
        ],
      )
      .take(MAX_SHARED);
    const found = await Promise.all(
      products.map(async ({ customerId, customerPartNo }) => {
        const customer = customerId && (await customerOf(customerId));
        return customer && customer.status === "ACTIVE" && customerPartNo
          ? { customer, partNo: customerPartNo }
          : null;
      }),
    );
    return found.filter((match) => match !== null);
  }

  return async function partMatches(
    scans: readonly Scan[],
  ): Promise<readonly PartMatch[]> {
    const requested: {
      readonly factoryOrder: string;
      readonly lookup: Promise<readonly Omit<PartMatch, "factoryOrder">[]>;
    }[] = [];
    for (const scan of scans)
      for (const text of [scan.partName, scan.productBarcodeText]) {
        const key = text && customerPartKey(text);
        if (!key) continue;
        const id = `${scan.warehouseId}:${key}`;
        let lookup = lookups.get(id);
        if (!lookup) {
          if (lookups.size >= MAX_LOOKUPS) continue;
          lookups.set(id, (lookup = lookUp(scan.warehouseId, key)));
        }
        requested.push({ factoryOrder: scan.factoryOrder, lookup });
      }
    const resolved = await Promise.all(
      requested.map(async ({ factoryOrder, lookup }) => ({
        factoryOrder,
        found: await lookup,
      })),
    );
    const matches = new Map<Id<"customers">, PartMatch>();
    for (const { factoryOrder, found } of resolved)
      for (const match of found)
        if (!matches.has(match.customer._id))
          matches.set(match.customer._id, {
            ...match,
            factoryOrder,
          });
    return [...matches.values()].slice(0, MAX_SHARED);
  };
}
