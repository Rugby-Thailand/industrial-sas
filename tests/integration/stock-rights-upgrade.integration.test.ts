/** Roles saved before the storage map existed get its rights once. */
import { describe, expect, it } from "vitest";

import { internal } from "../../convex/_generated/api";
import { STOCK_PERMISSION_CODES } from "../../convex/lib/permissions";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";

const MODULES = {
  "../convex/authorization/stockRights.ts": () =>
    import("../../convex/authorization/stockRights"),
};

describe("stock rights for roles that existed before", () => {
  it("follow what a role could do, once", async () => {
    const world = await createConvexTenantWorld(MODULES);
    const { rolesA } = await seedConvexAuthorization(world, {
      roleA: "FLOOR",
      extraRoles: [
        {
          key: "FLOOR",
          permissionCodes: [CODE.finishedGoodsOperations.update],
        },
        {
          key: "LEAD",
          permissionCodes: [
            CODE.finishedGoodsOperations.update,
            CODE.buildingLayouts.update,
          ],
        },
        { key: "READER", permissionCodes: [CODE.buildings.read] },
        {
          key: "CHOSEN",
          permissionCodes: [
            CODE.finishedGoodsOperations.update,
            CODE.stock.countStock,
          ],
        },
      ],
    });
    const rights = (key: string) =>
      world.t.run(async (ctx) => {
        const grants = await ctx.db.query("rolePermissions").collect();
        return grants
          .filter(({ roleId }) => roleId === rolesA.get(key))
          .map(({ permissionCode }) => permissionCode)
          .filter((code) => STOCK_PERMISSION_CODES.includes(code))
          .sort();
      });
    const grant = () =>
      world.t.mutation(internal.authorization.stockRights.grant, {});

    expect(await grant()).toMatchObject({ isDone: true });
    expect(await rights("FLOOR")).toEqual(
      [
        CODE.stock.movePallets,
        CODE.stock.handleGoods,
        CODE.stock.countStock,
        CODE.stock.planWork,
      ].sort(),
    );
    expect(await rights("LEAD")).toEqual([...STOCK_PERMISSION_CODES].sort());
    expect(await rights("READER")).toEqual([]);
    expect(await rights("CHOSEN")).toEqual([CODE.stock.countStock]);
    expect(await grant()).toMatchObject({ rolesGranted: 0 });
  });
});
