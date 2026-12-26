import type { Id } from "../../convex/_generated/dataModel";
import type { hrWorld } from "./hr-backend";

type World = Awaited<ReturnType<typeof hrWorld>>["world"];

/** Changes to what a member of an `hrWorld` holds, made behind the app's back. */
export function memberChanges(world: World) {
  const membershipOf = (userId: Id<"users">) =>
    world.t.run(
      async (ctx) =>
        (await ctx.db
          .query("memberships")
          .filter((q) =>
            q.and(
              q.eq(q.field("orgId"), world.orgA),
              q.eq(q.field("userId"), userId),
            ),
          )
          .unique())!._id,
    );
  return {
    /** Replace the member's role with one that has exactly these codes. */
    onlyCodes: async (userId: Id<"users">, codes: readonly string[]) => {
      const membershipId = await membershipOf(userId);
      await world.t.run(async (ctx) => {
        const roleId = await ctx.db.insert("roles", {
          orgId: world.orgA,
          key: `only_${codes.join("_")}`,
          name: "Only",
          status: "ACTIVE",
          seeded: false,
          hrSplitAt: 0,
        });
        for (const permissionCode of codes)
          await ctx.db.insert("rolePermissions", {
            orgId: world.orgA,
            roleId,
            permissionCode,
          });
        const grant = await ctx.db
          .query("membershipRoles")
          .filter((q) => q.eq(q.field("membershipId"), membershipId))
          .unique();
        await ctx.db.patch("membershipRoles", grant!._id, { roleId });
      });
    },
    /** Give the member these workplaces and no other. */
    onlySites: async (
      userId: Id<"users">,
      warehouseIds: readonly Id<"warehouses">[],
    ) => {
      const membershipId = await membershipOf(userId);
      await world.t.run(async (ctx) => {
        await ctx.db.patch("memberships", membershipId, {
          scopeMode: "WAREHOUSE_SCOPED",
        });
        const held = await ctx.db
          .query("membershipWarehouses")
          .filter((q) => q.eq(q.field("membershipId"), membershipId))
          .collect();
        for (const row of held)
          await ctx.db.delete("membershipWarehouses", row._id);
        for (const warehouseId of warehouseIds)
          await ctx.db.insert("membershipWarehouses", {
            orgId: world.orgA,
            membershipId,
            warehouseId,
          });
      });
    },
    suspend: async (userId: Id<"users">) => {
      const membershipId = await membershipOf(userId);
      await world.t.run((ctx) =>
        ctx.db.patch("memberships", membershipId, { status: "SUSPENDED" }),
      );
    },
  };
}
