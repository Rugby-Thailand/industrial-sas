import { beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as documents from "../../convex/customers/documents";
import * as problems from "../../convex/customers/problems";
import type * as PhotoStorage from "../../convex/lib/ticketPhotoStorage";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import { NAVIGATION_PERMISSION } from "../../convex/model/authorization/navigationPermissions";
import {
  seedSecondActorForOrgA,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";
import { customerWorld } from "../fixtures/customer-world";
import { call, expectAllowed, expectDenied } from "../fixtures/domain-results";

const deleted = vi.hoisted(() => [] as string[]);
vi.mock("../../convex/lib/ticketPhotoStorage", async (importOriginal) => ({
  ...(await importOriginal<typeof PhotoStorage>()),
  deleteTicketPhoto: async (_ctx: unknown, key: string) => {
    deleted.push(key);
  },
}));

// Signing is local SigV4 math, so placeholder credentials sign offline.
beforeEach(() => {
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  deleted.length = 0;
});

const MODULES = {
  "../convex/customers/documents.ts": () =>
    import("../../convex/customers/documents"),
};
const PROBLEM = {
  receivedOn: "2026-12-01",
  kind: "MISSING",
  words: "20 boxes are missing",
  jobs: [] as string[],
  productIds: [] as string[],
  files: [] as string[],
};
type Row = {
  problemId: string;
  customer: { customerId: string; name: string | null };
  words: string;
  photos: number;
  status: string;
  responsible: { name: string | null; isMe: boolean; left: boolean };
  done?: { what: string };
};
type Month = {
  problems: number;
  pieces: number;
  truncated: boolean;
  customers: { customerId: string; problems: number }[];
  moreCustomers: number;
  products: { productId: string; name: string; problems: number }[];
  moreProducts: number;
  hiddenProducts: number;
  productsTruncated: boolean;
  noProduct: number;
};

const SECOND = "user_fixture_a2";
/** Roles by what they may do with customers, and one that sees none. */
const ROLES = {
  extraRoles: [
    {
      key: "CUSTOMER_EDITOR",
      permissionCodes: [CODE.customers.read, CODE.customers.update],
    },
    { key: "CUSTOMER_READER", permissionCodes: [CODE.customers.read] },
    {
      key: "PACKER",
      permissionCodes: [NAVIGATION_PERMISSION.finishedGoodsOperations],
    },
  ],
};

async function office(
  options: Parameters<typeof customerWorld>[0] = {
    roleA: "ORG_ADMIN",
    ...ROLES,
  },
) {
  const base = await customerWorld(options, MODULES);
  const { world, run, save } = base;
  const add = async (fields: object = {}) => {
    const saved = await save(problems.save, {
      ...PROBLEM,
      expectedVersion: 0,
      ...fields,
    });
    expect(saved).toMatchObject({ ok: true });
    return saved.documentId as Id<"customerComplaints">;
  };
  const stored = (id: string) =>
    world.t.run(
      (ctx) =>
        ctx.db.get(
          id as Id<"customerComplaints">,
        ) as Promise<Doc<"customerComplaints"> | null>,
    );
  let steps = 0;
  /** One step on a saved problem, as somebody, at the version it has now. */
  const step = async (
    fn: unknown,
    problemId: string,
    fields: object = {},
    subject?: string,
  ) =>
    expectAllowed(
      await call(
        world,
        fn,
        {
          problemId,
          requestId: `step-${(steps += 1)}`,
          expectedVersion: (await stored(problemId))?.version ?? 0,
          ...fields,
        },
        subject,
      ),
    );
  const list = async (view: "OPEN" | "MINE" | "DONE", subject?: string) =>
    (
      expectAllowed(
        await call(world, problems.list, { view }, subject),
      ) as unknown as { problems: Row[] }
    ).problems;
  const photo = async (fields: object = {}) =>
    (
      await run<{ documentId: Id<"customerDocuments"> }>(problems.startPhoto, {
        contentType: "image/jpeg",
        size: 2_048,
        ...fields,
      })
    ).documentId;
  const files = () =>
    world.t.run((ctx) => ctx.db.query("customerDocuments").collect());
  return { ...base, add, stored, step, list, photo, files };
}

/** A problem as it was saved earlier, without a call for each. */
function seedProblems(
  world: ConvexTenantWorld,
  rows: readonly Partial<Doc<"customerComplaints">>[],
) {
  return world.t.run(async (ctx) => {
    const ids = [];
    for (const row of rows)
      ids.push(
        await ctx.db.insert("customerComplaints", {
          orgId: world.orgA,
          ...PROBLEM,
          kind: "MISSING",
          productIds: [],
          files: [],
          responsibleUserId: world.userA,
          status: "OPEN",
          version: 1,
          createdAt: 1,
          createdByUserId: world.userA,
          updatedAt: 1,
          updatedByUserId: world.userA,
          ...row,
        } as Doc<"customerComplaints">),
      );
    return ids;
  });
}

describe("saving a problem", () => {
  it("needs a customer, a kind and words, and is with whoever saved it", async () => {
    const { add, save, list, run } = await office();
    expect(
      await save(problems.save, { ...PROBLEM, words: " ", expectedVersion: 0 }),
    ).toMatchObject({ code: "FIELD_INVALID", field: "words" });
    const problemId = await add({ jobs: [" W26-1 ", "W26-1", ""] });
    expect(await list("OPEN")).toMatchObject([
      {
        problemId,
        customer: { name: "Acme Parts" },
        words: PROBLEM.words,
        status: "OPEN",
        responsible: { name: "Fixture A", isMe: true, left: false },
      },
    ]);
    expect(await run(problems.get, { problemId })).toMatchObject({
      jobs: ["W26-1"],
      version: 1,
      createdBy: "Fixture A",
    });
    expect(await run(problems.waitingCount, {})).toEqual({
      count: 1,
      more: false,
    });
  });

  it("gives one answer to the same request, and refuses an old version", async () => {
    const { world, save, customerId } = await office();
    const request = {
      ...PROBLEM,
      customerId,
      requestId: "twice",
      expectedVersion: 0,
    };
    const first = expectAllowed(await call(world, problems.save, request));
    const again = expectAllowed(await call(world, problems.save, request));
    expect(again).toEqual({ ...first, replayed: true });
    expect(
      await save(problems.save, {
        ...PROBLEM,
        problemId: first.documentId,
        expectedVersion: 0,
      }),
    ).toMatchObject({ code: "VERSION_CONFLICT" });
  });

  it("needs the right to change customers, and never sees another organization's", async () => {
    const { world, customerId } = await office({
      roleA: "CUSTOMER_READER",
      ...ROLES,
    });
    const [problemId, foreign] = await seedProblems(world, [
      { customerId },
      { customerId, orgId: world.orgB },
    ]);
    const change = { problemId, requestId: "r", expectedVersion: 1 };
    for (const [fn, args] of [
      [
        problems.save,
        { ...PROBLEM, customerId, requestId: "r", expectedVersion: 0 },
      ],
      [problems.finish, { ...change, what: "EXPLAINED" }],
      [problems.reopen, change],
      [problems.passOn, { ...change, userId: world.userA }],
      [problems.startPhoto, { contentType: "image/jpeg", size: 1 }],
    ] as const)
      expectDenied(await call(world, fn, args));
    expect(
      expectAllowed(await call(world, problems.get, { problemId: foreign })),
    ).toBeNull();
    const open = expectAllowed(
      await call(world, problems.list, { view: "OPEN" }),
    );
    expect(open.problems).toMatchObject([{ problemId }]);

    await seedSecondActorForOrgA(world, "PACKER");
    for (const [fn, args] of [
      [problems.get, { problemId }],
      [problems.list, { view: "OPEN" }],
      [problems.listOfCustomer, { customerId }],
      [problems.month, { month: "2026-12" }],
      [
        problems.listOfMonth,
        { month: "2026-12", behind: { of: "ALL" }, take: 9 },
      ],
      [problems.waitingCount, {}],
      [problems.people, { at: 1 }],
      [problems.signPhotos, { fileIds: [] }],
    ] as const)
      expectDenied(await call(world, fn, args, SECOND));
  });

  it("does not touch another organization's problem", async () => {
    const { world, customerId, save, step, stored } = await office();
    const [foreign] = await seedProblems(world, [
      { customerId, orgId: world.orgB },
    ]);
    expect(
      await save(problems.save, {
        ...PROBLEM,
        words: "Changed",
        problemId: foreign,
        expectedVersion: 1,
      }),
    ).toMatchObject({ code: "NOT_FOUND" });
    for (const [fn, fields] of [
      [problems.finish, { what: "EXPLAINED" }],
      [problems.reopen, {}],
      [problems.passOn, { userId: world.userA }],
    ] as const)
      expect(await step(fn, foreign!, fields)).toMatchObject({
        code: "NOT_FOUND",
      });
    expect(await stored(foreign!)).toMatchObject({
      version: 1,
      status: "OPEN",
    });
  });

  it("moves to the right customer without the products of the wrong one", async () => {
    const { add, save, stored, seed, product, photo, files } = await office();
    const beta = await seed((_ctx, { customer }) => customer("B", "Beta"));
    const ours = await product("P-1");
    const theirs = await product("P-2", { customerId: beta });
    expect(
      await save(problems.save, {
        ...PROBLEM,
        productIds: [theirs],
        expectedVersion: 0,
      }),
    ).toMatchObject({ code: "FIELD_INVALID", field: "productIds" });
    const file = await photo();
    const problemId = await add({ productIds: [ours], files: [file] });
    const move = (productIds: string[], expectedVersion = 1) =>
      save(problems.save, {
        ...PROBLEM,
        problemId,
        customerId: beta,
        files: [file],
        productIds,
        expectedVersion,
      });
    expect(await move([ours])).toMatchObject({ field: "productIds" });
    expect(await move([theirs])).toMatchObject({ ok: true });
    expect(await stored(problemId)).toMatchObject({
      customerId: beta,
      productIds: [theirs],
    });
    expect(await files()).toMatchObject([
      { customerId: beta, state: "PROBLEM" },
    ]);
  });

  it("neither names nor links a product without Buildings read", async () => {
    const { world, customerId, run, save, add, product } = await office({
      roleA: "CUSTOMER_EDITOR",
      ...ROLES,
    });
    const [linked, fresh] = [await product("P-1"), await product("P-2")];
    const problemId = await add();
    await world.t.run((ctx) =>
      ctx.db.patch(problemId, { productIds: [linked] }),
    );
    const read = await run(problems.get, { problemId });
    expect(read).toMatchObject({ products: [{ productId: linked }] });
    expect(JSON.stringify(read)).not.toContain("Product P-1");
    const edit = (productIds: string[]) =>
      save(problems.save, {
        ...PROBLEM,
        problemId,
        expectedVersion: 1,
        productIds,
      });
    expect(await edit([linked, fresh])).toMatchObject({ field: "productIds" });
    expect(await edit([linked])).toMatchObject({ ok: true });
    const month = await run<Month>(problems.month, { month: "2026-12" });
    expect(month).toMatchObject({ products: [], hiddenProducts: 1 });
    expect(JSON.stringify(month)).not.toContain(linked);
    expect(
      await run(problems.listOfMonth, {
        month: "2026-12",
        behind: { of: "HIDDEN_PRODUCTS" },
        take: 50,
      }),
    ).toMatchObject({
      total: 1,
      problems: [{ problemId, customer: { customerId } }],
    });
  });

  it("keeps the customer's words out of the history of changes", async () => {
    const { world, add, step } = await office();
    const problemId = await add();
    await step(problems.finish, problemId, {
      what: "OTHER",
      words: "Called Khun Somchai",
    });
    const audit = await world.t.run((ctx) =>
      ctx.db.query("auditEvents").collect(),
    );
    expect(audit.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        "customer.problem.save",
        "customer.problem.done",
      ]),
    );
    expect(JSON.stringify(audit)).not.toMatch(/boxes are missing|Somchai/);
  });
});

describe("one person, until it is done", () => {
  it("is done with one tap, stays as it was, and can be opened again", async () => {
    const { add, step, save, list, run, customerId } = await office();
    const problemId = await add();
    expect(
      await step(problems.finish, problemId, { what: "OTHER" }),
    ).toMatchObject({ code: "FIELD_INVALID", field: "words" });
    expect(
      await step(problems.finish, problemId, { what: "SENT_AGAIN" }),
    ).toMatchObject({ ok: true });
    expect(await list("OPEN")).toEqual([]);
    expect(await list("DONE")).toMatchObject([
      { problemId, done: { what: "SENT_AGAIN" } },
    ]);
    expect(await run(problems.waitingCount, {})).toMatchObject({ count: 0 });
    for (const refused of [
      await step(problems.finish, problemId, { what: "EXPLAINED" }),
      await save(problems.save, { ...PROBLEM, problemId, expectedVersion: 2 }),
    ])
      expect(refused).toMatchObject({ code: "PROBLEM_DONE" });

    expect(await step(problems.reopen, problemId)).toMatchObject({ ok: true });
    expect(await step(problems.reopen, problemId)).toMatchObject({
      code: "PROBLEM_OPEN",
    });
    // What was tried before is still there, but the list does not say done.
    expect(await run(problems.get, { problemId })).toMatchObject({
      status: "OPEN",
      done: { what: "SENT_AGAIN", by: "Fixture A" },
    });
    const ofCustomer = await run<{ open: Row[]; done: Row[] }>(
      problems.listOfCustomer,
      { customerId },
    );
    expect(ofCustomer.done).toEqual([]);
    expect(ofCustomer.open).toMatchObject([{ problemId }]);
    expect(ofCustomer.open[0]).not.toHaveProperty("done");
  });

  it("is passed on only to somebody who can open it", async () => {
    const { world, add, step, list, run } = await office();
    const problemId = await add();
    const packer = await seedSecondActorForOrgA(world, "PACKER");
    const passOn = (userId: string) =>
      step(problems.passOn, problemId, { userId });
    const refused = { code: "FIELD_INVALID", field: "userId" };
    expect(await passOn(packer.userId)).toMatchObject(refused);
    // Of the other organization only.
    const outsider = await world.t.run((ctx) =>
      ctx.db.insert("users", {
        clerkUserId: "user_outside",
        displayName: "Outsider",
        status: "ACTIVE",
      }),
    );
    expect(await passOn(outsider)).toMatchObject(refused);
    const names = async () =>
      (
        await run<{ people: { name: string }[] }>(problems.people, {
          at: Date.now(),
        })
      ).people.map(({ name }) => name);
    expect(await names()).toEqual(["Fixture A"]);

    await world.t.run(async (ctx) => {
      const role = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "CUSTOMER_READER"),
        )
        .unique();
      await ctx.db.insert("membershipRoles", {
        orgId: world.orgA,
        membershipId: packer.membershipId,
        roleId: role!._id,
        grantedAt: 0,
      });
    });
    expect([...(await names())].sort()).toEqual(["Fixture A", "Fixture A2"]);
    expect(await passOn(packer.userId)).toMatchObject({ ok: true });
    expect(await list("MINE")).toEqual([]);
    expect(await list("MINE", SECOND)).toMatchObject([
      { problemId, responsible: { isMe: true } },
    ]);
  });

  it("says when its person left, and goes to whoever opens it again", async () => {
    const { world, add, step, list, stored } = await office();
    const editor = await seedSecondActorForOrgA(world, "CUSTOMER_EDITOR");
    const problemId = await add();
    await step(problems.passOn, problemId, { userId: editor.userId });
    await world.t.run((ctx) =>
      ctx.db.patch(editor.membershipId, { status: "REVOKED" }),
    );
    expect(await list("OPEN")).toMatchObject([
      { responsible: { name: "Fixture A2", left: true, isMe: false } },
    ]);
    await step(problems.finish, problemId, { what: "TOOK_BACK" });
    await step(problems.reopen, problemId);
    expect(await stored(problemId)).toMatchObject({
      responsibleUserId: world.userA,
    });
  });

  it("waits for nobody when its person may not read customers any more, or is switched off", async () => {
    const { world, add, step, list, run } = await office();
    const editor = await seedSecondActorForOrgA(world, "CUSTOMER_EDITOR");
    const problemId = await add();
    await step(problems.passOn, problemId, { userId: editor.userId });
    const left = async () => {
      const [listed] = await list("OPEN");
      const opened = await run<Row>(problems.get, { problemId });
      expect(opened.responsible).toEqual(listed!.responsible);
      return listed!.responsible.left;
    };
    const names = async () =>
      (
        await run<{ people: { name: string }[] }>(problems.people, {
          at: Date.now(),
        })
      ).people.map(({ name }) => name);
    const passOn = () =>
      step(problems.passOn, problemId, { userId: editor.userId });
    expect(await left()).toBe(false);

    const user = (status: "ACTIVE" | "DEACTIVATED") =>
      world.t.run((ctx) => ctx.db.patch(editor.userId, { status }));
    await user("DEACTIVATED");
    expect(await left()).toBe(true);
    // Who is offered is who it can be passed on to.
    expect(await names()).toEqual(["Fixture A"]);
    expect(await passOn()).toMatchObject({ field: "userId" });
    await user("ACTIVE");
    expect(await left()).toBe(false);
    expect([...(await names())].sort()).toEqual(["Fixture A", "Fixture A2"]);

    // Still a member, with another job.
    await world.t.run(async (ctx) => {
      const packer = await ctx.db
        .query("roles")
        .withIndex("by_orgId_key", (q) =>
          q.eq("orgId", world.orgA).eq("key", "PACKER"),
        )
        .unique();
      const held = await ctx.db
        .query("membershipRoles")
        .withIndex("by_orgId_membershipId_roleId", (q) =>
          q.eq("orgId", world.orgA).eq("membershipId", editor.membershipId),
        )
        .unique();
      await ctx.db.patch(held!._id, { roleId: packer!._id });
    });
    expect(await left()).toBe(true);
    expect(await names()).toEqual(["Fixture A"]);
    expect(await passOn()).toMatchObject({ field: "userId" });
  });

  it("says that somebody was faster, whatever version was read", async () => {
    const { world, add, save, step, customerId } = await office();
    const problemId = await add();
    const change = {
      ...PROBLEM,
      customerId,
      problemId,
      requestId: "edit",
      expectedVersion: 1,
    };
    expectAllowed(await call(world, problems.save, change));
    await step(problems.finish, problemId, { what: "SENT_AGAIN" });
    const old = { expectedVersion: 1 };
    for (const refused of [
      await save(problems.save, { ...PROBLEM, problemId, ...old }),
      await step(problems.finish, problemId, { what: "EXPLAINED", ...old }),
      await step(problems.passOn, problemId, { userId: world.userA, ...old }),
    ])
      expect(refused).toMatchObject({ ok: false, code: "PROBLEM_DONE" });
    // An answer that was lost is still given when it is asked for again.
    expect(
      expectAllowed(await call(world, problems.save, change)),
    ).toMatchObject({ ok: true, replayed: true });
    await step(problems.reopen, problemId);
    expect(await step(problems.reopen, problemId, old)).toMatchObject({
      code: "PROBLEM_OPEN",
    });
    expect(
      await save(problems.save, { ...PROBLEM, problemId, ...old }),
    ).toMatchObject({ code: "VERSION_CONFLICT" });
  });

  it("can be ended, but not added or changed, for an archived customer", async () => {
    const { world, customerId, add, save, step } = await office();
    const problemId = await add();
    await world.t.run((ctx) =>
      ctx.db.patch(customerId, { status: "ARCHIVED" }),
    );
    for (const change of [
      { expectedVersion: 0 },
      { problemId, expectedVersion: 1 },
    ])
      expect(
        await save(problems.save, { ...PROBLEM, ...change }),
      ).toMatchObject({ code: "CUSTOMER_ARCHIVED" });
    expect(
      await step(problems.passOn, problemId, { userId: world.userA }),
    ).toMatchObject({ ok: true });
    expect(
      await step(problems.finish, problemId, { what: "MONEY_BACK" }),
    ).toMatchObject({ ok: true });
  });
});

describe("photos of a problem", () => {
  const sign = (
    run: Awaited<ReturnType<typeof office>>["run"],
    fileIds: string[],
  ) =>
    run<{ documentId: string; url: string }[]>(problems.signPhotos, {
      fileIds,
    });

  it("come before the customer and never become a document", async () => {
    const { world, customerId, run, save, add, list, photo, files } =
      await office();
    const file = await photo();
    // Its own photo can be looked at, and read by the AI, before it is saved.
    expect(await sign(run, [file])).toMatchObject([{ documentId: file }]);
    const problemId = await add({ files: [file] });
    expect(await files()).toMatchObject([{ customerId, state: "PROBLEM" }]);
    expect((await files())[0]).not.toHaveProperty("expiresAt");
    expect(await list("OPEN")).toMatchObject([{ problemId, photos: 1 }]);
    expect(await sign(run, [file])).toMatchObject([{ documentId: file }]);

    expect(await run(documents.listCustomerDocuments, { customerId })).toEqual(
      [],
    );
    expect(
      await run(documents.signCustomerDocuments, {
        customerId,
        documentIds: [file],
      }),
    ).toEqual([]);
    const target = { documentId: file, expectedVersion: 0 };
    for (const refused of [
      await save(documents.updateCustomerDocument, {
        ...target,
        kind: "OTHER",
        title: "Now a document",
      }),
      await save(documents.removeCustomerDocument, target),
    ])
      expect(refused).toMatchObject({ code: "NOT_FOUND" });
    // A full list of documents does not stop a photo, nor count it.
    await world.t.run(async (ctx) => {
      const row = (await ctx.db.get(file))!;
      const { _id, _creationTime, ...fields } = row;
      for (let i = 0; i < 100; i += 1)
        await ctx.db.insert("customerDocuments", {
          ...fields,
          state: "CURRENT",
        });
    });
    await add({ files: [await photo()] });
  });

  it("belong to one problem and to whoever added them", async () => {
    const { world, customerId, add, save, photo, run } = await office();
    const file = await photo();
    const refuse = (files: string[]) =>
      save(problems.save, { ...PROBLEM, files, expectedVersion: 0 });
    await seedSecondActorForOrgA(world, "CUSTOMER_EDITOR");
    expect(
      expectAllowed(
        await call(world, problems.signPhotos, { fileIds: [file] }, SECOND),
      ),
    ).toEqual([]);
    await world.t.run(async (ctx) => {
      const other = await ctx.db
        .query("users")
        .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", SECOND))
        .unique();
      await ctx.db.patch(file, { createdByUserId: other!._id });
    });
    expect(await refuse([file])).toMatchObject({ code: "UPLOAD_EXPIRED" });

    const mine = await photo();
    await add({ files: [mine] });
    expect(await refuse([mine])).toMatchObject({ code: "UPLOAD_EXPIRED" });
    const ordinary = await run<{ documentId: string }>(
      documents.startCustomerDocument,
      {
        customerId,
        kind: "OTHER",
        title: "A drawing",
        contentType: "image/png",
        size: 10,
      },
    );
    expect(await refuse([ordinary.documentId])).toMatchObject({
      code: "UPLOAD_EXPIRED",
    });
    const many = [];
    for (let i = 0; i < 11; i += 1) many.push(await photo());
    expect(await refuse(many)).toMatchObject({
      code: "FIELD_INVALID",
      field: "files",
    });
  });

  it("are not shown or read once their time to be saved is over", async () => {
    const { world, run, photo } = await office();
    const file = await photo();
    expect(await sign(run, [file])).toHaveLength(1);
    await world.t.run((ctx) =>
      ctx.db.patch(file, { expiresAt: Date.now() - 1 }),
    );
    expect(await sign(run, [file])).toEqual([]);
  });

  it("takes pictures only", async () => {
    const { run } = await office();
    for (const file of [
      { contentType: "application/pdf", size: 10 },
      { contentType: "image/jpeg", size: 16 * 1024 * 1024 },
    ])
      expect(await run(problems.startPhoto, file)).toMatchObject({
        status: "refused",
        field: "file",
      });
  });

  it("are deleted when they were never saved, or were taken out", async () => {
    const { world, add, save, photo, files } = await office();
    const [kept, out, never] = [await photo(), await photo(), await photo()];
    const problemId = await add({ files: [kept, out] });
    const keyOf = async (id: string) =>
      (await files()).find((row) => row._id === id)?.r2Key;
    const gone = [await keyOf(out), await keyOf(never)];
    expect(
      await save(problems.save, {
        ...PROBLEM,
        problemId,
        files: [kept],
        expectedVersion: 1,
      }),
    ).toMatchObject({ ok: true });
    await world.t.run((ctx) => ctx.db.patch(never, { expiresAt: 1 }));
    vi.useFakeTimers({ now: Date.now() + 1_000, toFake: ["Date"] });
    try {
      await world.t.mutation(internal.customers.documents.cleanupExpired, {
        orgId: world.orgA,
      });
    } finally {
      vi.useRealTimers();
    }
    expect((await files()).map(({ _id }) => _id)).toEqual([kept]);
    expect([...deleted].sort()).toEqual([...gone].sort());
  });
});

describe("the month", () => {
  it("counts the days of one month and opens what is behind a number", async () => {
    const { world, customerId, seed, run, product } = await office();
    const beta = await seed((_ctx, { customer }) => customer("B", "Beta"));
    const box = await product("P-1");
    await seedProblems(world, [
      { customerId, receivedOn: "2026-11-30" },
      { customerId, receivedOn: "2026-12-01", quantity: 20, productIds: [box] },
      { customerId, receivedOn: "2026-12-31", kind: "BAD_QUALITY" },
      { customerId: beta, receivedOn: "2026-12-15", quantity: 5 },
      { customerId, receivedOn: "2027-01-01" },
      { customerId, receivedOn: "2026-12-20", orgId: world.orgB },
    ]);
    expect(await run(problems.month, { month: "2026-12" })).toEqual({
      problems: 3,
      pieces: 25,
      withoutPieces: 1,
      truncated: false,
      kinds: [
        { kind: "MISSING", problems: 2, pieces: 25 },
        { kind: "BAD_QUALITY", problems: 1, pieces: 0 },
      ],
      customers: [
        { customerId, name: "Acme Parts", problems: 2, pieces: 20 },
        { customerId: beta, name: "Beta", problems: 1, pieces: 5 },
      ],
      moreCustomers: 0,
      products: [{ productId: box, name: "Product P-1", problems: 1 }],
      moreProducts: 0,
      hiddenProducts: 0,
      productsTruncated: false,
      noProduct: 2,
    });
    const behind = async (by: object, take = 50) => {
      const found = await run<{
        total: number;
        problems: { receivedOn: string }[];
      }>(problems.listOfMonth, { month: "2026-12", behind: by, take });
      return [found.total, ...found.problems.map((row) => row.receivedOn)];
    };
    expect(await behind({ of: "ALL" })).toEqual([
      3,
      "2026-12-31",
      "2026-12-15",
      "2026-12-01",
    ]);
    expect(await behind({ of: "ALL" }, 1)).toEqual([3, "2026-12-31"]);
    expect(await behind({ of: "KIND", kind: "BAD_QUALITY" })).toEqual([
      1,
      "2026-12-31",
    ]);
    expect(await behind({ of: "CUSTOMER", customerId: beta })).toEqual([
      1,
      "2026-12-15",
    ]);
    expect(await behind({ of: "PRODUCT", productId: box })).toEqual([
      1,
      "2026-12-01",
    ]);
    expect(await behind({ of: "NO_PRODUCT" })).toEqual([
      2,
      "2026-12-31",
      "2026-12-15",
    ]);
  });

  it("says when there are more than it reads, and keeps its numbers apart", async () => {
    const { world, customerId, run } = await office();
    const rows = (count: number) =>
      seedProblems(
        world,
        Array.from({ length: count }, () => ({ customerId, quantity: 1 })),
      );
    await rows(1_000);
    const month = () => run<Month>(problems.month, { month: "2026-12" });
    const behind = () =>
      run<{ total: number }>(problems.listOfMonth, {
        month: "2026-12",
        behind: { of: "KIND", kind: "MISSING" },
        take: 1,
      });
    expect(await month()).toMatchObject({ problems: 1_000, truncated: false });
    expect(await behind()).not.toHaveProperty("ofFirst");
    await rows(1);
    expect(await behind()).toMatchObject({ total: 1_000, ofFirst: 1_000 });
    expect(await month()).toMatchObject({
      problems: 1_000,
      pieces: 1_000,
      truncated: true,
    });
  });

  it("is nothing for anything but one month", async () => {
    const { customerId, world, run } = await office();
    await seedProblems(world, [{ customerId, receivedOn: "2026-12-01" }]);
    for (const month of ["2026", "2026-1", "2026-13", ""]) {
      expect(await run(problems.month, { month })).toMatchObject({
        problems: 0,
        customers: [],
      });
      expect(
        await run(problems.listOfMonth, {
          month,
          behind: { of: "ALL" },
          take: 50,
        }),
      ).toEqual({ problems: [], total: 0 });
    }
  });

  it("keeps the products of a warehouse without access apart from the others", async () => {
    // Sees the warehouse Alpha only.
    const { world, customerId, run, product } = await office();
    const many = async (name: string, count: number, fields: object = {}) => {
      const made: Id<"finishedGoodsProducts">[] = [];
      for (let i = 0; i < count; i += 1)
        made.push(await product(`${name}-${i}`, fields));
      return made;
    };
    const secret = await many("SECRET", 55, {
      warehouseId: world.warehouses.bravoA,
    });
    const seen = await many("SEEN", 52);
    await seedProblems(world, [
      // The hidden ones have the most problems.
      ...[...secret, ...secret, ...seen].map((id) => ({
        customerId,
        productIds: [id],
      })),
      { customerId, productIds: [secret[0]!, seen[0]!] },
    ]);
    const month = await run<Month>(problems.month, { month: "2026-12" });
    expect(month.products).toHaveLength(50);
    expect(month.products[0]).toEqual({
      productId: seen[0],
      name: "Product SEEN-0",
      problems: 2,
    });
    expect(month).toMatchObject({
      moreProducts: 2,
      hiddenProducts: 111,
      productsTruncated: false,
    });
    const behind = (by: object) =>
      run<{ total: number; problems: unknown[] }>(problems.listOfMonth, {
        month: "2026-12",
        behind: by,
        take: 50,
      });
    expect(await behind({ of: "PRODUCT", productId: seen[0] })).toMatchObject({
      total: 2,
    });
    for (const productId of [secret[0], "no-product"])
      expect(await behind({ of: "PRODUCT", productId })).toEqual({
        problems: [],
        total: 0,
      });
  });

  it("looks up no more than 500 products, and says that there are others", async () => {
    const { world, customerId, run, product } = await office();
    const [lid, box] = [await product("LID"), await product("BOX")];
    // Of no product that can be seen: removed since, so nobody may name them.
    const gone = await world.t.run(async (ctx) => {
      const { _id, _creationTime, ...fields } = (await ctx.db.get(box))!;
      const ids: Id<"finishedGoodsProducts">[] = [];
      for (let i = 0; i < 499; i += 1) {
        ids.push(await ctx.db.insert("finishedGoodsProducts", fields));
        await ctx.db.delete(ids[i]!);
      }
      return ids;
    });
    const about = (productIds: Id<"finishedGoodsProducts">[], times = 2) =>
      seedProblems(
        world,
        Array.from({ length: times }, () => ({ customerId, productIds })),
      );
    await about([lid], 3);
    for (let i = 0; i < gone.length; i += 20)
      await about(gone.slice(i, i + 20));
    const month = () => run<Month>(problems.month, { month: "2026-12" });
    expect(await month()).toMatchObject({
      products: [{ productId: lid }],
      hiddenProducts: 50,
      productsTruncated: false,
    });
    await about([box], 1);
    expect(await month()).toMatchObject({
      products: [{ productId: lid }],
      moreProducts: 0,
      hiddenProducts: 50,
      productsTruncated: true,
    });
  });

  it("names the customers with the most problems and counts the rest", async () => {
    const { world, seed, run } = await office();
    const ids = await seed(async (_ctx, { customer }) => {
      const made = [];
      for (let i = 0; i < 52; i += 1)
        made.push(await customer(`M${i}`, `Many ${i}`));
      return made;
    });
    await seedProblems(
      world,
      [...ids, ids[51]!].map((customerId) => ({ customerId })),
    );
    const month = await run<Month>(problems.month, { month: "2026-12" });
    expect(month.customers).toHaveLength(50);
    expect(month.customers[0]).toMatchObject({
      customerId: ids[51],
      problems: 2,
    });
    expect(month.moreCustomers).toBe(2);
  });
});

describe("lists", () => {
  it("show the oldest open one first, a page at a time, without the whole text", async () => {
    const { world, customerId, run } = await office();
    await seedProblems(
      world,
      Array.from({ length: 31 }, (_, i) => ({
        customerId,
        receivedOn: `2026-12-${String(31 - i).padStart(2, "0")}`,
        words: "x".repeat(2_000),
      })),
    );
    type Page = { problems: Row[]; cursor?: string };
    const first = await run<Page>(problems.list, { view: "OPEN" });
    expect(first.problems).toHaveLength(30);
    expect(first.problems[0]).toMatchObject({ receivedOn: "2026-12-01" });
    expect(first.problems[0]!.words.length).toBeLessThan(170);
    const rest = await run<Page>(problems.list, {
      view: "OPEN",
      cursor: first.cursor,
    });
    expect(rest.problems).toMatchObject([{ receivedOn: "2026-12-31" }]);
    expect(rest).not.toHaveProperty("cursor");
  });

  it("count up to 99 for the badge", async () => {
    const { world, customerId, run } = await office();
    await seedProblems(
      world,
      Array.from({ length: 100 }, () => ({ customerId })),
    );
    expect(await run(problems.waitingCount, {})).toEqual({
      count: 99,
      more: true,
    });
  });
});
