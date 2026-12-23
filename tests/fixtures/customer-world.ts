import type { Doc } from "../../convex/_generated/dataModel";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "./convex-tenant-world";
import { dashboardRows } from "./dashboard-world";
import { call, expectAllowed } from "./domain-results";

type Outcome = {
  readonly ok: boolean;
  readonly documentId?: string;
  readonly code?: string;
  readonly field?: string;
  readonly replayed?: boolean;
};

/** Reads scans and buildings in a warehouse, but no customers. */
export const FLOOR_STAFF = {
  roleA: "FLOOR_STAFF",
  extraRoles: [
    {
      key: "FLOOR_STAFF",
      permissionCodes: [
        "finishedGoods.scanRecords.read",
        "finishedGoods.scanRecords.update",
        "masterData.storageLayout.read",
      ],
    },
  ],
};

/** A tenant with one customer in it, and short calls to the real functions. */
export async function customerWorld(
  options: Parameters<typeof seedConvexAuthorization>[1] = {
    roleA: "ORG_ADMIN",
  },
  modules?: Parameters<typeof createConvexTenantWorld>[0],
) {
  const world = await createConvexTenantWorld(modules);
  const { identities } = await seedConvexAuthorization(world, options);
  const customerId = await world.t.run((ctx) =>
    dashboardRows(ctx, world).customer("ACME", "Acme Parts"),
  );
  let requests = 0;
  /** A read or a write that is expected to be allowed. */
  const run = async <T>(fn: unknown, args: object) =>
    expectAllowed(await call(world, fn, args)) as T;
  /** A write to a record under the customer. */
  const save = (fn: unknown, args: Readonly<Record<string, unknown>>) =>
    run<Outcome>(fn, {
      customerId,
      requestId: `request-${(requests += 1)}`,
      ...args,
    });
  /** Make the customer's records readable to a role that may not write them. */
  const seed = <T>(
    work: (
      ctx: Parameters<Parameters<typeof world.t.run>[0]>[0],
      rows: ReturnType<typeof dashboardRows>,
    ) => Promise<T>,
  ) => world.t.run((ctx) => work(ctx, dashboardRows(ctx, world)));
  const product = (
    sku: string,
    fields: {
      readonly [Field in keyof Doc<"finishedGoodsProducts">]?:
        Doc<"finishedGoodsProducts">[Field] | undefined;
    } = {},
  ) =>
    seed((ctx, { stamps }) =>
      ctx.db.insert("finishedGoodsProducts", {
        orgId: world.orgA,
        warehouseId: world.warehouses.alphaA,
        sku,
        name: `Product ${sku}`,
        unit: "PCS",
        storageFormat: "BOX",
        storageCondition: "",
        customerId,
        status: "ACTIVE",
        ...stamps,
        ...fields,
      } as Doc<"finishedGoodsProducts">),
    );
  /** The fixture member sees one warehouse until this is called. */
  const seeEveryWarehouse = () =>
    seed((ctx) =>
      ctx.db.patch(identities.membershipA, { scopeMode: "ORG_WIDE" }),
    );
  return { world, customerId, run, save, seed, product, seeEveryWarehouse };
}
