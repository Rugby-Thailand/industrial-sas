import { describe, expect, it } from "vitest";

import { CODE } from "../../convex/model/authorization/featureRegistry";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
} from "../fixtures/convex-tenant-world";
import {
  ACCESS,
  ADMIN,
  MEMBER_B,
  MODULES,
  SECRET,
  api,
  fixture,
  stubLine,
  success,
} from "./staff-line-fixture";

/** Org A with a connected, switched-on Staff OA and member B holding `codes`. */
async function memberWith(codes: readonly string[]) {
  stubLine();
  const world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    extraRoles: [{ key: "MEMBER_B", permissionCodes: codes }],
  });
  await seedSecondActorForOrgA(world, "MEMBER_B");
  const { t } = world;
  await t.mutation(api.enableForOrganization, { orgId: world.orgA });
  const admin = t.withIdentity(ADMIN);
  await admin.action(api.connect, {
    channelSecret: SECRET,
    accessToken: ACCESS,
  });
  await admin.mutation(api.setEnabled, { enabled: true });
  return t.withIdentity(MEMBER_B);
}

describe("Staff LINE self context", () => {
  it("lets a member whose only grant is an organization chat topic use My LINE", async () => {
    const member = await memberWith([CODE.hrTeamReview.reviewTeam]);
    const context = success(await member.query(api.context, {})).value;
    expect(context).toMatchObject({
      available: true,
      topics: ["teamLeave"],
      roleNames: ["Fixture MEMBER_B"],
      roles: [{ name: "Fixture MEMBER_B", seeded: false }],
      status: "none",
      basicId: "@staff",
    });
    expect(success(await member.mutation(api.unlink, {})).value).toEqual({
      unlinked: false,
    });
  });

  it("reports no topics, and so no My LINE, for a member who can use the app but not chat", async () => {
    const member = await memberWith([CODE.warehouses.read]);
    const context = success(await member.query(api.context, {})).value;
    expect(context).toMatchObject({ available: false, topics: [] });
    expect(context.basicId).toBeUndefined();
  });

  it("returns the linked date and topics once linked", async () => {
    const f = await fixture();
    await f.linkA();
    const context = success(
      await f.t.withIdentity(ADMIN).query(api.context, {}),
    ).value;
    expect(context.status).toBe("linked");
    const [binding] = await f.bindings();
    expect(context.linkedAt).toBe(binding!.linkedAt);
    expect(context.topics.length).toBeGreaterThan(0);
  });
});
