import { describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  customerMatchesFilters,
  normalizeCustomerTagName,
} from "../../convex/model/customers/customerFilters";
import type { CustomerEditableInput } from "../../convex/model/customers/customers";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
} from "../fixtures/convex-tenant-world";

const catalogue = api.customers.catalogue;
const tagsApi = api.customers.tags;
const writes = api.customers.writes;
const modules = {
  "../convex/customers/catalogue.ts": () =>
    import("../../convex/customers/catalogue"),
  "../convex/customers/tags.ts": () => import("../../convex/customers/tags"),
  "../convex/customers/writes.ts": () =>
    import("../../convex/customers/writes"),
};

function allowed<T>(result: { ok: true; value: T } | { ok: false }): T {
  if (!result.ok) throw new Error("Expected an authorized customer call");
  return result.value;
}

async function setup() {
  const world = await createConvexTenantWorld(modules);
  const roles = await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  const actorA = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const actorB = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_b",
  });
  const create = async (
    args: CustomerEditableInput & { requestId: string },
  ) => {
    const result = allowed(await actorA.mutation(writes.createCustomer, args));
    if (!result.ok) throw new Error(`Customer creation failed: ${result.code}`);
    return result.customerId as Id<"customers">;
  };
  const tag = async (name: string, actor = actorA) => {
    const result = allowed(
      await actor.mutation(tagsApi.createCustomerTag, {
        requestId: `tag-${name}`,
        name,
      }),
    );
    if (!result.ok) throw new Error(`Tag creation failed: ${result.code}`);
    return result.tagId;
  };
  const version = async (customerId: Id<"customers">) =>
    allowed(await actorA.query(catalogue.getCustomer, { customerId }))!.version;
  const setTags = async (
    customerId: Id<"customers">,
    tagIds: Id<"customerTags">[],
  ) =>
    allowed(
      await actorA.mutation(writes.setCustomerTags, {
        requestId: `set-${customerId}-${tagIds.join(".")}`,
        customerId,
        expectedVersion: await version(customerId),
        tagIds,
      }),
    );
  const names = async (args: Record<string, unknown>) =>
    allowed(
      await actorA.query(catalogue.listCustomersPage, {
        pageSize: 20,
        ...args,
      }),
    ).page.map((row) => row.name);
  return { ...world, roles, actorA, actorB, create, tag, setTags, names };
}

describe("customer tag rules", () => {
  it("trims, collapses spaces and bounds tag names", () => {
    expect(normalizeCustomerTagName("  Food   grade ")).toEqual({
      ok: true,
      name: "Food grade",
      normalizedName: "food grade",
    });
    expect(normalizeCustomerTagName("   ")).toMatchObject({ ok: false });
    expect(normalizeCustomerTagName("x".repeat(31))).toMatchObject({
      ok: false,
      code: "TAG_NAME_TOO_LONG",
    });
  });

  it("matches all or any finished condition and ignores unfinished ones", () => {
    const row = {
      tagIds: ["a", "b"],
      contact: { name: "Dao" },
      deliveryAddress: { province: "Chon Buri" },
    };
    expect(
      customerMatchesFilters(row, {
        match: "all",
        conditions: [
          { field: "tags", op: "all", tagIds: ["a", "b"] },
          { field: "province", op: "contains", text: "chon" },
          { field: "tags", op: "any", tagIds: [] },
        ],
      }),
    ).toBe(true);
    expect(
      customerMatchesFilters(row, {
        match: "all",
        conditions: [
          { field: "tags", op: "none", tagIds: ["a"] },
          { field: "phone", op: "empty" },
        ],
      }),
    ).toBe(false);
    expect(
      customerMatchesFilters(row, {
        match: "any",
        conditions: [
          { field: "tags", op: "none", tagIds: ["a"] },
          { field: "phone", op: "empty" },
        ],
      }),
    ).toBe(true);
  });
});

describe("customer tags", () => {
  it("creates a tag once per name, in any case, with rotating colours", async () => {
    const { actorA, tag } = await setup();
    const vip = await tag("VIP");
    expect(
      allowed(
        await actorA.mutation(tagsApi.createCustomerTag, {
          requestId: "again",
          name: " vip ",
        }),
      ),
    ).toEqual({ ok: true, tagId: vip, replayed: false });
    await tag("Export");
    expect(allowed(await actorA.query(tagsApi.listCustomerTags, {}))).toEqual([
      { tagId: expect.any(String), name: "Export", colour: 2 },
      { tagId: vip, name: "VIP", colour: 1 },
    ]);
  });

  it("sets tags under a version check and refuses foreign or repeated tags", async () => {
    const { actorA, create, tag, setTags } = await setup();
    const customerId = await create({ requestId: "c1", name: "Bluebay" });
    const vip = await tag("VIP");
    expect(await setTags(customerId, [vip])).toMatchObject({ ok: true });
    expect(
      allowed(
        await actorA.query(catalogue.listCustomerRowDetails, {
          customerIds: [customerId],
        }),
      ).rows,
    ).toEqual([
      expect.objectContaining({ customerId, tagIds: [vip], version: 2 }),
    ]);
    expect(
      allowed(
        await actorA.mutation(writes.setCustomerTags, {
          requestId: "stale",
          customerId,
          expectedVersion: 1,
          tagIds: [],
        }),
      ),
    ).toMatchObject({ ok: false, code: "VERSION_CONFLICT" });
    expect(await setTags(customerId, [vip, vip])).toMatchObject({
      ok: false,
      code: "TAGS_INVALID",
    });
    // Replaying the same requestId returns the recorded outcome without conflict.
    expect(
      allowed(
        await actorA.mutation(writes.setCustomerTags, {
          requestId: `set-${customerId}-${vip}`,
          customerId,
          expectedVersion: 1,
          tagIds: [vip],
        }),
      ),
    ).toEqual({ ok: true, customerId, replayed: true });
    // Archived customers cannot be tagged.
    expect(
      allowed(
        await actorA.mutation(writes.archiveCustomer, {
          requestId: "archive-c1",
          customerId,
          expectedVersion: 2,
        }),
      ),
    ).toMatchObject({ ok: true });
    expect(
      allowed(
        await actorA.mutation(writes.setCustomerTags, {
          requestId: "tag-archived",
          customerId,
          expectedVersion: 3,
          tagIds: [],
        }),
      ),
    ).toMatchObject({ ok: false, code: "CUSTOMER_ARCHIVED" });
  });

  it("keeps tags inside their organization", async () => {
    const { actorA, actorB, create, tag } = await setup();
    const customerId = await create({ requestId: "c1", name: "Bluebay" });
    const foreign = await tag("Elsewhere", actorB);
    expect(allowed(await actorA.query(tagsApi.listCustomerTags, {}))).toEqual(
      [],
    );
    expect(
      allowed(
        await actorA.mutation(writes.setCustomerTags, {
          requestId: "foreign",
          customerId,
          expectedVersion: 1,
          tagIds: [foreign],
        }),
      ),
    ).toMatchObject({ ok: false, code: "TAGS_INVALID" });
  });

  it("lets readers see tags but not change them", async () => {
    const world = await setup();
    const { t, orgA, create, tag } = world;
    const customerId = await create({ requestId: "c1", name: "Bluebay" });
    await tag("VIP");
    await t.run(async (ctx) => {
      const roleId = await ctx.db.insert("roles", {
        orgId: orgA,
        key: "CUSTOMER_READER",
        name: "Customer reader",
        seeded: false,
        status: "ACTIVE",
      });
      await ctx.db.insert("rolePermissions", {
        orgId: orgA,
        roleId,
        permissionCode: "masterData.customer.read",
      });
    });
    const { clerkUserId } = await seedSecondActorForOrgA(
      world,
      "CUSTOMER_READER",
    );
    const reader = t.withIdentity({
      subject: clerkUserId,
      org_id: "org_fixture_a",
    });
    expect(
      allowed(await reader.query(tagsApi.listCustomerTags, {})),
    ).toHaveLength(1);
    expect(
      await reader.mutation(tagsApi.createCustomerTag, {
        requestId: "r",
        name: "Nope",
      }),
    ).toMatchObject({ ok: false, denial: { code: "AUTHORIZATION_DENIED" } });
    expect(
      await reader.mutation(writes.setCustomerTags, {
        requestId: "r2",
        customerId,
        expectedVersion: 1,
        tagIds: [],
      }),
    ).toMatchObject({ ok: false, denial: { code: "AUTHORIZATION_DENIED" } });
    // Tax details stay with customer administration.
    expect(
      allowed(
        await reader.query(catalogue.listCustomersPage, {
          pageSize: 20,
          filters: {
            match: "all",
            conditions: [{ field: "taxId", op: "set" }],
          },
        }),
      ),
    ).toMatchObject({ status: "reset", page: [] });
  });
});

describe("customer list filters", () => {
  it("filters every customer by tags, province and filled-in fields", async () => {
    const { create, tag, setTags, names } = await setup();
    const vip = await tag("VIP");
    const exportTag = await tag("Export");
    const bluebay = await create({
      requestId: "c1",
      name: "Bluebay",
      deliveryAddress: { province: "Bangkok" },
      contact: { name: "Anong", phone: "020000102" },
    });
    const meridian = await create({
      requestId: "c2",
      name: "Meridian",
      deliveryAddress: { province: "Chon Buri" },
      notes: "Labels in English",
    });
    await create({ requestId: "c3", name: "Tanawat" });
    await setTags(bluebay, [vip]);
    await setTags(meridian, [vip, exportTag]);
    const where = (match: "all" | "any", conditions: unknown[]) => ({
      filters: { match, conditions },
    });

    expect(
      await names(where("all", [{ field: "tags", op: "any", tagIds: [vip] }])),
    ).toEqual(["Bluebay", "Meridian"]);
    expect(
      await names(
        where("all", [{ field: "tags", op: "all", tagIds: [vip, exportTag] }]),
      ),
    ).toEqual(["Meridian"]);
    expect(
      await names(where("all", [{ field: "tags", op: "none", tagIds: [vip] }])),
    ).toEqual(["Tanawat"]);
    expect(
      await names(
        where("all", [
          { field: "tags", op: "any", tagIds: [vip] },
          { field: "province", op: "contains", text: "BANG" },
        ]),
      ),
    ).toEqual(["Bluebay"]);
    expect(
      await names(
        where("any", [
          { field: "phone", op: "set" },
          { field: "notes", op: "set" },
        ]),
      ),
    ).toEqual(["Bluebay", "Meridian"]);
    expect(
      await names(where("all", [{ field: "province", op: "empty" }])),
    ).toEqual(["Tanawat"]);
    // A stale or mistyped tag ID from a URL matches nothing, without failing.
    expect(
      await names(
        where("all", [{ field: "tags", op: "any", tagIds: ["not-a-tag"] }]),
      ),
    ).toEqual([]);
    // Unfinished conditions do not narrow the list.
    expect(
      await names(where("all", [{ field: "tags", op: "any", tagIds: [] }])),
    ).toEqual(["Bluebay", "Meridian", "Tanawat"]);
  });

  it("returns row details for a page and tax details only to managers", async () => {
    const { actorA, create } = await setup();
    const customerId = await create({
      requestId: "c1",
      name: "Bluebay",
      taxId: "0105553012341",
      establishment: { kind: "HEAD_OFFICE" },
      contact: { name: "Anong" },
      notes: "Gate 3",
    });
    expect(
      allowed(
        await actorA.query(catalogue.listCustomerRowDetails, {
          customerIds: [customerId, customerId],
        }),
      ),
    ).toEqual({
      canManage: true,
      rows: [
        {
          customerId,
          version: 1,
          tagIds: [],
          contact: { name: "Anong" },
          notes: "Gate 3",
          taxId: "0105553012341",
          establishment: { kind: "HEAD_OFFICE" },
        },
      ],
    });
  });
});
