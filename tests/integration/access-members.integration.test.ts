/** Everybody on the Access page: page by page, by name, and one by one. */
import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";

const { member, membersPage } = api.authorization.members;
/** More than one database read holds, and more than one page. */
const COUNT = 130;

const nameOf = (index: number) => `Person ${String(index).padStart(3, "0")}`;

async function crowd() {
  const world = await createConvexTenantWorld({
    "../convex/authorization/members.ts": () =>
      import("../../convex/authorization/members"),
    "../convex/authorization/roles.ts": () =>
      import("../../convex/authorization/roles"),
  });
  const auth = await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const ids = new Map<string, Id<"memberships">>();
  const join = (
    name: string,
    status: "ACTIVE" | "SUSPENDED" | "REVOKED" = "ACTIVE",
    orgId = world.orgA,
  ) =>
    world.t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId: `user_${name}`,
        displayName: name,
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId,
        userId,
        clerkMembershipId: `orgmem_${name}`,
        status,
        scopeMode: "WAREHOUSE_SCOPED",
        effectiveFrom: 0,
      });
      ids.set(name, membershipId);
      return membershipId;
    });
  // Joined from the last name to the first.
  for (let index = COUNT; index > 0; index -= 1) await join(nameOf(index));
  await join("Anna who left", "REVOKED");
  await join("Zoe on hold", "SUSPENDED");
  const as = (subject: string) =>
    world.t.withIdentity({ subject, org_id: "org_fixture_a" });
  const admin = as("user_fixture_a");
  const one = async (args: { membershipId: string }, caller = admin) => {
    const outcome = await caller.query(member, args);
    if (!outcome.ok) throw new Error("DENIED");
    return outcome.value.member;
  };
  /** One page, however many reads it takes. */
  const page = async (search?: string, cursor?: string, caller = admin) => {
    for (let scanCursor: string | undefined, reads = 1; ; reads += 1) {
      const outcome = await caller.query(membersPage, {
        ...(search === undefined ? {} : { search }),
        ...(cursor === undefined ? {} : { cursor }),
        ...(scanCursor === undefined ? {} : { scanCursor }),
      });
      if (!outcome.ok) throw new Error("DENIED");
      if (outcome.value.status !== "scanning")
        return { ...outcome.value, reads };
      ({ scanCursor } = outcome.value);
    }
  };
  const everybody = async (search?: string) => {
    const found = [];
    let cursor: string | undefined;
    for (;;) {
      const answer = await page(search, cursor);
      expect(answer.status).toBe("ready");
      found.push(...answer.page);
      if (answer.isDone) return found;
      cursor = answer.continueCursor;
    }
  };
  return { world, auth, ids, join, as, one, page, everybody };
}

describe("everybody on the Access page", () => {
  it("pages through more than a hundred, by name, who is closed last", async () => {
    const f = await crowd();
    const all = await f.everybody();
    const names = all.map(({ displayName }) => displayName);
    expect(names).toHaveLength(COUNT + 3);
    expect(new Set(all.map(({ membershipId }) => membershipId)).size).toBe(
      names.length,
    );
    expect(names).toEqual([
      "Fixture A",
      ...Array.from({ length: COUNT }, (_, index) => nameOf(index + 1)),
      "Zoe on hold",
      "Anna who left",
    ]);
  });

  it("finds somebody by a part of their name, wherever they are in the list", async () => {
    const f = await crowd();
    await f.join("สมชาย  ใจดี");
    const names = async (search: string) =>
      (await f.everybody(search)).map(({ displayName }) => displayName);
    expect(await names("  PERSON 12")).toEqual(
      Array.from({ length: 10 }, (_, index) => nameOf(120 + index)),
    );
    expect(await names("สมชาย ใจ")).toEqual(["สมชาย  ใจดี"]);
    expect(await names("nobody at all")).toEqual([]);
  });

  it("tells of each what the page shows", async () => {
    const f = await crowd();
    const membershipId = f.ids.get(nameOf(7))!;
    const roleId = f.auth.rolesA.get("HR_EMPLOYEE")!;
    const { alphaA } = f.world.warehouses;
    await f.world.t.run(async (ctx) => {
      await ctx.db.insert("membershipRoles", {
        orgId: f.world.orgA,
        membershipId,
        roleId,
        grantedAt: 0,
      });
      await ctx.db.insert("membershipWarehouses", {
        orgId: f.world.orgA,
        membershipId,
        warehouseId: alphaA,
      });
    });
    const [row] = (await f.page(nameOf(7))).page;
    expect(row).toMatchObject({
      membershipId,
      displayName: nameOf(7),
      status: "ACTIVE",
      isSelf: false,
      scopeMode: "WAREHOUSE_SCOPED",
      warehouses: [{ warehouseId: alphaA }],
      roleIds: [roleId],
      pendingRoleIds: [],
    });
    // The same person on their own, as the people behind an area are opened.
    expect(await f.one({ membershipId })).toEqual(row);
    // The last to join is past the first hundred by any order.
    expect(await f.one({ membershipId: f.ids.get(nameOf(1))! })).toMatchObject({
      displayName: nameOf(1),
    });
  });

  it("has nobody of another organization, and nobody for an unknown ID", async () => {
    const f = await crowd();
    const other = await f.join("Person elsewhere", "ACTIVE", f.world.orgB);
    expect((await f.page("elsewhere")).page).toEqual([]);
    for (const membershipId of [other, "not-an-id"])
      expect(await f.one({ membershipId })).toBeNull();
  });

  it("starts over when a place in the list is not from this search", async () => {
    const f = await crowd();
    const { continueCursor } = await f.page();
    expect((await f.page("Person", continueCursor)).status).toBe("reset");
    expect((await f.page(undefined, "nonsense")).status).toBe("reset");
  });

  it("refuses whoever may not read access", async () => {
    const f = await crowd();
    const membershipId = f.ids.get(nameOf(2))!;
    await f.world.t.run((ctx) =>
      ctx.db.insert("membershipRoles", {
        orgId: f.world.orgA,
        membershipId,
        roleId: f.auth.rolesA.get("HR_ADMIN")!,
        grantedAt: 0,
      }),
    );
    const caller = f.as(`user_${nameOf(2)}`);
    await expect(f.page(undefined, undefined, caller)).rejects.toThrow(
      "DENIED",
    );
    await expect(f.one({ membershipId }, caller)).rejects.toThrow("DENIED");
  });
});
