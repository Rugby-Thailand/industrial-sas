import { makeFunctionReference } from "convex/server";
import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { thailandDefaults } from "../../convex/model/hr/policy";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
} from "../fixtures/convex-tenant-world";

/** Who has read and confirmed a notice, and how many people a new one reaches. */
const query = (name: string) =>
  makeFunctionReference<"query">(`hr/announcements:${name}`);
const refs = {
  progress: query("progress"),
  audience: query("audience"),
  manage: query("manage"),
};
function value(outcome: unknown): Record<string, unknown> {
  expect(outcome).toMatchObject({ ok: true });
  return (outcome as { value: Record<string, unknown> }).value;
}

async function world(scopeMode: "ORG_WIDE" | "WAREHOUSE_SCOPED" = "ORG_WIDE") {
  const built = await createConvexTenantWorld({
    "../convex/hr/announcements.ts": () =>
      import("../../convex/hr/announcements"),
  });
  const authorization = await seedConvexAuthorization(built, {
    roleA: "HR_ADMIN",
  });
  const second = await seedSecondActorForOrgA(built, "HR_EMPLOYEE");
  await built.t.run((ctx) =>
    ctx.db.patch(authorization.identities.membershipA, { scopeMode }),
  );
  const { alphaA, bravoA } = built.warehouses;
  const stamps = {
    version: 1,
    createdAt: 1,
    updatedAt: 1,
    createdByUserId: built.userA,
    updatedByUserId: built.userA,
  };
  const person = (code: string, warehouseId: Id<"warehouses">, more = {}) =>
    built.t.run((ctx) =>
      ctx.db.insert("hrEmployees", {
        orgId: built.orgA,
        warehouseId,
        code,
        displayName: `Person ${code}`,
        employmentStartDate: "2020-01-01",
        status: "ACTIVE",
        ...stamps,
        ...more,
      }),
    );
  /** A sent notice; `sites` limits it to workplaces. */
  const notice = (over: Record<string, unknown> = {}) =>
    built.t.run((ctx) =>
      ctx.db.insert("hrAnnouncements", {
        orgId: built.orgA,
        title: "Fire drill",
        body: "Meet at the gate.",
        audience: { mode: "ORGANIZATION", warehouseIds: [] },
        acknowledgmentRequired: true,
        pinned: true,
        status: "PUBLISHED",
        publishedAt: 5,
        publishedByUserId: built.userA,
        publishedVersion: 2,
        ...stamps,
        ...over,
      }),
    );
  const receipts = (
    announcementId: Id<"hrAnnouncements">,
    employeeId: Id<"hrEmployees">,
    count: number,
    state: (index: number) => { readAt?: number; acknowledgedAt?: number },
  ) =>
    built.t.run(async (ctx) => {
      for (let index = 0; index < count; index++)
        await ctx.db.insert("hrAnnouncementRecipients", {
          orgId: built.orgA,
          announcementId,
          employeeId,
          employeeCode: `E${index}`,
          employeeName: `Person ${String(index).padStart(3, "0")}`,
          warehouseId: alphaA,
          contentVersion: 2,
          publishedAt: 5,
          pinned: false,
          ...state(index),
        });
    });
  const policy = (config: Record<string, unknown> = {}) =>
    built.t.run((ctx) =>
      ctx.db.insert("hrPolicyVersions", {
        orgId: built.orgA,
        capability: "ANNOUNCEMENTS",
        config: { ...thailandDefaults(), ...config },
        effectiveDate: "2020-01-01",
        version: 1,
        draftVersion: 1,
        preset: "TH_TEST",
        coverageConfirmed: true,
        existingBenefitsReviewed: true,
        activatedAt: 1,
        activatedByUserId: built.userA,
      }),
    );
  const admin = built.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const employee = built.t.withIdentity({
    subject: second.clerkUserId,
    org_id: "org_fixture_a",
  });
  return {
    built,
    alphaA,
    bravoA,
    /** Accounts that may open HR: the second one is an ordinary employee's. */
    accounts: { admin: built.userA, staff: second.userId },
    person,
    notice,
    receipts,
    policy,
    admin,
    employee,
    ask: async (args: Record<string, unknown> = {}) =>
      value(await admin.query(refs.progress, args)),
  };
}

describe("who has confirmed a notice", () => {
  it("answers zero for a notice that reached nobody", async () => {
    const w = await world();
    const announcementId = await w.notice();
    expect(await w.ask({ announcementId })).toEqual({
      ok: true,
      notice: { id: announcementId, title: "Fire drill" },
      acknowledgmentRequired: true,
      total: 0,
      noAccount: 0,
      read: 0,
      confirmed: 0,
      waiting: [],
    });
  });

  it("counts all 500 recipients, names the first 50 left, and refuses more than 500", async () => {
    const w = await world();
    const person = await w.person("A", w.alphaA, {
      userId: w.accounts.staff,
    });
    const announcementId = await w.notice();
    // 300 confirmed, 100 only read, 100 did neither.
    await w.receipts(announcementId, person, 500, (index) =>
      index < 300
        ? { readAt: 6, acknowledgedAt: 7 }
        : index < 400
          ? { readAt: 6 }
          : {},
    );
    const answer = await w.ask({ announcementId });
    expect(answer).toMatchObject({ total: 500, read: 400, confirmed: 300 });
    const waiting = answer.waiting as { id: string; name: string }[];
    expect(waiting).toHaveLength(50);
    expect(waiting[0]).toEqual({
      id: expect.any(String),
      name: "Person 300",
    });
    await w.receipts(announcementId, person, 1, () => ({}));
    expect(await w.ask({ announcementId })).toEqual({
      ok: false,
      code: "ANNOUNCEMENT_AUDIENCE_LIMIT",
    });
  });

  it("counts only who can open the app, and says how many cannot yet", async () => {
    const w = await world();
    const reader = await w.person("A", w.alphaA, {
      userId: w.accounts.staff,
    });
    const without = await w.person("B", w.alphaA);
    const left = await w.person("C", w.alphaA, {
      employmentEndDate: "2021-01-01",
    });
    const leftConfirmed = await w.person("D", w.alphaA, {
      status: "INACTIVE",
    });
    const announcementId = await w.notice();
    await w.receipts(announcementId, reader, 1, () => ({}));
    await w.receipts(announcementId, without, 2, () => ({}));
    await w.receipts(announcementId, left, 1, () => ({}));
    await w.receipts(announcementId, leftConfirmed, 1, () => ({
      readAt: 6,
      acknowledgedAt: 7,
    }));
    expect(await w.ask({ announcementId })).toMatchObject({
      total: 2,
      noAccount: 2,
      read: 1,
      confirmed: 1,
      waiting: [{ name: "Person 000" }],
    });
    // An account whose role was taken away opens nothing either.
    await w.built.t.run(async (ctx) => {
      for (const row of await ctx.db.query("membershipRoles").collect()) {
        const membership = await ctx.db.get(row.membershipId);
        if (membership?.userId === w.accounts.staff)
          await ctx.db.delete(row._id);
      }
    });
    expect(await w.ask({ announcementId })).toMatchObject({
      total: 1,
      noAccount: 3,
      waiting: [],
    });
  });

  it("hides another workplace's notice, and a draft has nobody to count", async () => {
    const w = await world("WAREHOUSE_SCOPED");
    const elsewhere = await w.notice({
      audience: { mode: "SITES", warehouseIds: [w.bravoA] },
    });
    const own = await w.notice({
      audience: { mode: "SITES", warehouseIds: [w.alphaA] },
    });
    const draft = await w.notice({
      audience: { mode: "SITES", warehouseIds: [w.alphaA] },
      status: "DRAFT",
      publishedVersion: undefined,
    });
    const hidden = { ok: false, code: "NOT_FOUND" };
    expect(await w.ask({ announcementId: elsewhere })).toEqual(hidden);
    expect(await w.ask({ announcementId: draft })).toEqual(hidden);
    expect(await w.ask({ announcementId: own })).toMatchObject({ ok: true });
    // Nor does Today learn about it.
    await w.built.t.run((ctx) => ctx.db.delete(own));
    expect(await w.ask()).toEqual({ ok: true, notice: null });
  });

  it("names nobody for a notice that asks for no confirmation", async () => {
    const w = await world();
    const person = await w.person("A", w.alphaA, {
      userId: w.accounts.staff,
    });
    const announcementId = await w.notice({ acknowledgmentRequired: false });
    await w.receipts(announcementId, person, 2, (index) =>
      index ? { readAt: 6 } : {},
    );
    expect(await w.ask({ announcementId })).toMatchObject({
      acknowledgmentRequired: false,
      total: 2,
      read: 1,
      confirmed: 0,
      waiting: [],
    });
    // It is pinned, but Today only chases a notice that asks.
    expect(await w.ask()).toEqual({ ok: true, notice: null });
  });

  it("without an ID answers for the newest pinned notice of the newest 50", async () => {
    const w = await world();
    const person = await w.person("A", w.alphaA, {
      userId: w.accounts.staff,
    });
    const old = await w.notice({ title: "Older", createdAt: 10 });
    await w.receipts(old, person, 2, () => ({}));
    await w.notice({ title: "Not pinned", pinned: false, createdAt: 30 });
    await w.notice({ title: "Archived", status: "ARCHIVED", createdAt: 40 });
    expect(await w.ask()).toMatchObject({
      notice: { id: old, title: "Older" },
      total: 2,
      confirmed: 0,
    });
    const newer = await w.notice({ title: "Newer", createdAt: 20 });
    expect(await w.ask()).toMatchObject({ notice: { id: newer }, total: 0 });
    for (let index = 0; index < 48; index++)
      await w.notice({ pinned: false, createdAt: 100 + index });
    expect(await w.ask()).toEqual({ ok: true, notice: null });
  });

  it("is refused to an employee", async () => {
    const w = await world();
    const announcementId = await w.notice();
    for (const [name, args] of [
      [refs.progress, { announcementId }],
      [refs.progress, {}],
      [refs.audience, { warehouseIds: [w.alphaA] }],
      [refs.manage, {}],
    ] as const)
      expect(await w.employee.query(name, args)).toMatchObject({ ok: false });
  });
});

describe("how many people a new notice reaches", () => {
  it("counts today's workforce per workplace, and everybody when the rules allow it", async () => {
    const w = await world();
    await w.policy({ announcementAudience: "ORGANIZATION" });
    await w.person("A1", w.alphaA, { userId: w.accounts.staff });
    await w.person("A2", w.alphaA);
    await w.person("A3", w.alphaA, { status: "INACTIVE" });
    await w.person("A4", w.alphaA, { employmentStartDate: "2090-01-01" });
    await w.person("B1", w.bravoA, { userId: w.accounts.admin });
    const ask = async () =>
      value(
        await w.admin.query(refs.audience, {
          warehouseIds: [w.alphaA, w.bravoA, w.alphaA],
        }),
      );
    expect(await ask()).toEqual({
      ok: true,
      policy: { confirmation: false },
      everyone: { people: 2, noAccount: 1 },
      sites: [
        { id: w.alphaA, people: 1, noAccount: 1 },
        { id: w.bravoA, people: 1, noAccount: 0 },
      ],
    });
  });

  it("offers nobody everybody without active rules, under a workplace-only rule, or to a limited author", async () => {
    const none = await world();
    const ask = async (w: Awaited<ReturnType<typeof world>>) =>
      value(
        await w.admin.query(refs.audience, {
          warehouseIds: [w.alphaA, w.bravoA],
        }),
      );
    expect(await ask(none)).toMatchObject({ policy: null, everyone: null });
    await none.policy({
      announcementAudience: "SITE",
      announcementAcknowledgment: true,
    });
    expect(await ask(none)).toMatchObject({
      policy: { confirmation: true },
      everyone: null,
      sites: [{ id: none.alphaA }, { id: none.bravoA }],
    });

    const limited = await world("WAREHOUSE_SCOPED");
    await limited.policy({ announcementAudience: "ORGANIZATION" });
    // Another workplace is left out rather than counted.
    expect(await ask(limited)).toMatchObject({
      everyone: null,
      sites: [{ id: limited.alphaA, people: 0 }],
    });
  });

  it("says a workplace has too many instead of a number above 500", async () => {
    const w = await world();
    await w.policy();
    await w.built.t.run(async (ctx) => {
      for (let index = 0; index < 501; index++)
        await ctx.db.insert("hrEmployees", {
          orgId: w.built.orgA,
          warehouseId: w.alphaA,
          code: `E${index}`,
          displayName: `E${index}`,
          employmentStartDate: "2020-01-01",
          status: "ACTIVE",
          version: 1,
          createdAt: 1,
          updatedAt: 1,
          createdByUserId: w.built.userA,
          updatedByUserId: w.built.userA,
        });
    });
    expect(
      value(await w.admin.query(refs.audience, { warehouseIds: [w.alphaA] })),
    ).toMatchObject({ sites: [{ id: w.alphaA, people: null }] });
    expect(
      value(
        await w.admin.query(refs.audience, {
          warehouseIds: Array.from({ length: 51 }, (_, index) => `w${index}`),
        }),
      ),
    ).toEqual({ ok: false, code: "ANNOUNCEMENT_AUDIENCE_INVALID" });
  });
});

describe("the notice manager's list", () => {
  it("carries the reader's own receipt, and keeps a notice sent to them from outside their workplaces", async () => {
    const w = await world("WAREHOUSE_SCOPED");
    const me = await w.person("ME", w.alphaA, { userId: w.built.userA });
    const elsewhere = { mode: "SITES", warehouseIds: [w.bravoA] };
    const own = await w.notice({
      title: "Mine",
      audience: { mode: "SITES", warehouseIds: [w.alphaA] },
    });
    const received = await w.notice({
      title: "From head office",
      audience: elsewhere,
    });
    await w.notice({ title: "Not for me", audience: elsewhere });
    await w.receipts(received, me, 1, () => ({ readAt: 6 }));
    const { items } = value(await w.admin.query(refs.manage, {}));
    expect(items).toEqual([
      expect.objectContaining({
        announcement: expect.objectContaining({ _id: received }),
        receipt: expect.objectContaining({ readAt: 6 }),
        manageable: false,
      }),
      expect.objectContaining({
        announcement: expect.objectContaining({ _id: own }),
        receipt: null,
        manageable: true,
      }),
    ]);
  });
});
