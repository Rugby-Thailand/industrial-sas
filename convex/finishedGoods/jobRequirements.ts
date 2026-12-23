/**
 * Customer requirements where the work happens: shipping jobs out and packing
 * a product. Whoever may open the record or product in its warehouse gets the
 * customer's name, requirement lines and delivery sites, with or without
 * customer read. Contacts, the tax ID and notes are never returned here.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  readWorkCustomers,
  signDocuments,
  signedDocument,
  workCustomer,
} from "../customers";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { productOf } from "./records";

const TABLE = "finishedGoodsJobScans";
/** As many jobs as one ship-out may select. */
const MAX_JOBS = 300;
const MAX_REFERENCE_PHOTOS = 6;

/**
 * The jobs grouped by customer, by name; jobs without a customer come last. A
 * customer that no longer exists counts as none, as it does in `shipJobScans`.
 */
export const forJobs = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    jobScanIds: v.array(v.id(TABLE)),
  },
  returns: v.array(
    v.object({
      customer: v.union(workCustomer, v.null()),
      jobScanIds: v.array(v.id(TABLE)),
    }),
  ),
  permissionCode: CODE.scanRecords.read,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    if (args.jobScanIds.length > MAX_JOBS) throw new Error("TOO_MANY_JOBS");
    const scans = await Promise.all(
      [...new Set(args.jobScanIds)].map((id) =>
        ctx.tenantDb.get<Doc<typeof TABLE>>(TABLE, id),
      ),
    );
    const groups = new Map<Id<"customers"> | null, Id<typeof TABLE>[]>();
    for (const scan of scans) {
      if (!scan || scan.warehouseId !== args.warehouseId || scan.voided)
        continue;
      const key = scan.customerId ?? null;
      const group = groups.get(key);
      if (group) group.push(scan._id);
      else groups.set(key, [scan._id]);
    }
    const customers = await readWorkCustomers(
      ctx,
      [...groups.keys()].filter((id) => id !== null),
      { sites: true },
    );
    const known = new Set(customers.map(({ customerId }) => customerId));
    const none = [...groups].flatMap(([customerId, ids]) =>
      customerId && known.has(customerId) ? [] : ids,
    );
    return [
      ...customers
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((customer) => ({
          customer,
          jobScanIds: groups.get(customer.customerId) ?? [],
        })),
      ...(none.length ? [{ customer: null, jobScanIds: none }] : []),
    ];
  },
});

const productArgs = {
  warehouseId: v.id("warehouses"),
  productId: v.id("finishedGoodsProducts"),
};
const packing = {
  permissionCode: "masterData.storageLayout.read",
  target: { table: "finishedGoodsProducts" },
  warehouseId: (args: { warehouseId: Id<"warehouses"> }) => args.warehouseId,
} as const;

/**
 * The product's current packing photos, newest first. A photo stays with the
 * customer it was given for.
 */
const referencePhotos = (
  ctx: TenantFunctionContext,
  customerId: Id<"customers">,
  productId: Id<"finishedGoodsProducts">,
) =>
  ctx.tenantDb
    .byIndex<Doc<"customerDocuments">>(
      "customerDocuments",
      "by_orgId_customerId_productId_kind_state",
      [
        { field: "customerId", value: customerId },
        { field: "productId", value: productId },
        { field: "kind", value: "REFERENCE_PHOTO" },
        { field: "state", value: "CURRENT" },
      ],
    )
    .take(MAX_REFERENCE_PHOTOS, "desc");

/** Null when the product has no customer. */
export const forProduct = queryWithOrg({
  ...packing,
  args: productArgs,
  returns: v.union(
    v.null(),
    v.object({
      customer: workCustomer,
      photos: v.array(
        v.object({ documentId: v.id("customerDocuments"), title: v.string() }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const product = await productOf(ctx, args);
    if (!product?.customerId) return null;
    const [[customer], photos] = await Promise.all([
      readWorkCustomers(ctx, [product.customerId]),
      referencePhotos(ctx, product.customerId, product._id),
    ]);
    if (!customer) return null;
    return {
      customer,
      photos: photos.map(({ _id, title }) => ({ documentId: _id, title })),
    };
  },
});

/** Signed links to those photos; a mutation, so a link is never cached past its end. */
export const signProductPhotos = mutationWithOrg({
  ...packing,
  args: productArgs,
  returns: v.array(signedDocument),
  handler: async (ctx, args) => {
    const product = await productOf(ctx, args);
    if (!product?.customerId) return [];
    const photos = await referencePhotos(ctx, product.customerId, product._id);
    return signDocuments(
      ctx,
      photos.map((photo) => photo._id),
      (row) => row.customerId === product.customerId,
    );
  },
});
