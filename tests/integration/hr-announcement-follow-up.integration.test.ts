import { makeFunctionReference } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { thailandDefaults } from "../../convex/model/hr/policy";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
} from "../fixtures/convex-tenant-world";

/** Synthetic tenants only; reminders are in-app rows, nothing is delivered. */
const actor = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const ref = <Type extends "query" | "mutation">(_: Type, path: string) =>
  makeFunctionReference<Type>(path);
const refs = {
  draft: ref("mutation", "hr/announcements:saveDraft"),
  publish: ref("mutation", "hr/announcements:publish"),
  archive: ref("mutation", "hr/announcements:archive"),
  receipt: ref("mutation", "hr/announcements:recordReceipt"),
  receipts: ref("query", "hr/announcements:receipts"),
  self: ref("query", "hr/announcements:self"),
  detail: ref("query", "hr/announcements:detail"),
  counts: ref("query", "hr/announcementFollowUp:acknowledgmentCounts"),
  onDemand: ref("query", "hr/announcementFollowUp:countOnDemand"),
  remind: ref("mutation", "hr/announcementFollowUp:remind"),
  backfillCounts: ref("mutation", "hr/announcementFollowUp:backfillCounts"),
  cleanupLegacy: ref("mutation", "hr/announcementFollowUp:cleanupLegacyFields"),
  reconcile: ref("mutation", "hr/recovery:reconcileRequest"),
  notifications: ref("query", "hr/notifications:list"),
};
function value<T = Record<string, unknown>>(outcome: unknown): T {
  expect(outcome).toMatchObject({ ok: true });
  return (outcome as { value: T }).value;
}
const DAY_1 = Date.UTC(2026, 10, 2, 3); // 10:00 Bangkok
const DAY_1_LATE = Date.UTC(2026, 10, 2, 16, 59); // 23:59 Bangkok
const DAY_2 = Date.UTC(2026, 10, 2, 17, 0); // 00:00 Bangkok next day

async function fixture(extraEmployees = 0) {
  const world = await createConvexTenantWorld({
    "../convex/hr/announcements.ts": () =>
      import("../../convex/hr/announcements"),
    "../convex/hr/announcementFollowUp.ts": () =>
      import("../../convex/hr/announcementFollowUp"),
    "../convex/hr/notifications.ts": () =>
      import("../../convex/hr/notifications"),
    "../convex/hr/recovery.ts": () => import("../../convex/hr/recovery"),
  });
  const authorization = await seedConvexAuthorization(world, {
    roleA: "HR_ADMIN",
  });
  await world.t.run((ctx) =>
    ctx.db.patch(authorization.identities.membershipA, {
      scopeMode: "ORG_WIDE",
    }),
  );
  const second = await seedSecondActorForOrgA(world, "HR_EMPLOYEE");
  const ids = await world.t.run(async (ctx) => {
    const make = (
      code: string,
      warehouseId: Id<"warehouses">,
      userId?: Id<"users">,
    ) =>
      ctx.db.insert("hrEmployees", {
        orgId: world.orgA,
        warehouseId,
        code,
        displayName: code,
        ...(userId ? { userId } : {}),
        employmentStartDate: "2020-01-01",
        status: "ACTIVE",
        version: 1,
        createdAt: 1,
        updatedAt: 1,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      });
    await ctx.db.insert("hrPolicyVersions", {
      orgId: world.orgA,
      capability: "ANNOUNCEMENTS",
      config: thailandDefaults(),
      effectiveDate: "2020-01-01",
      version: 1,
      draftVersion: 1,
      preset: "TH_TEST",
      coverageConfirmed: true,
      existingBenefitsReviewed: true,
      activatedAt: 1,
      activatedByUserId: world.userA,
    });
    const own = await make("OWN", world.warehouses.alphaA, world.userA);
    const other = await make("OTHER", world.warehouses.alphaA, second.userId);
    const mover = await make("MOVER", world.warehouses.alphaA);
    const ended = await make("ENDED", world.warehouses.alphaA);
    for (let index = 0; index < extraEmployees; index += 1)
      await make(`X${String(index).padStart(3, "0")}`, world.warehouses.alphaA);
    return { own, other, mover, ended };
  });
  const admin = world.t.withIdentity(actor),
    employee = world.t.withIdentity({
      subject: second.clerkUserId,
      org_id: actor.org_id,
    });
  let sequence = 0;
  const published = async (
    ack = true,
    audience: "ORGANIZATION" | "SITES" = "SITES",
  ) => {
    sequence += 1;
    const draft = value<{ documentId: Id<"hrAnnouncements"> }>(
      await admin.mutation(refs.draft, {
        requestId: `followup_draft_${sequence}`,
        expectedVersion: 0,
        title: `Notice ${sequence}`,
        body: "Synthetic body.",
        audience:
          audience === "SITES"
            ? { mode: "SITES", warehouseIds: [world.warehouses.alphaA] }
            : { mode: "ORGANIZATION", warehouseIds: [] },
        acknowledgmentRequired: ack,
      }),
    );
    expect(
      value(
        await admin.mutation(refs.publish, {
          requestId: `followup_publish_${sequence}`,
          announcementId: draft.documentId,
          expectedVersion: 1,
        }),
      ),
    ).toMatchObject({ written: true });
    return draft.documentId;
  };
  const acknowledge = (id: string, requestId: string) =>
    employee.mutation(refs.receipt, {
      requestId,
      announcementId: id,
      contentVersion: 2,
      action: "ACKNOWLEDGE",
    });
  const remind = (id: string, requestId: string, contentVersion = 2) =>
    admin.mutation(refs.remind, {
      requestId,
      announcementId: id,
      contentVersion,
    });
  const counts = async (ids: string[]) =>
    value<{ items: Record<string, unknown>[] }>(
      await admin.query(refs.counts, { announcementIds: ids }),
    ).items;
  const reminders = () =>
    world.t.run(async (ctx) =>
      (await ctx.db.query("hrNotifications").collect()).filter((row) =>
        row.eventKey.startsWith("announcement-reminder:"),
      ),
    );
  return {
    world,
    secondUserId: second.userId,
    authorization,
    admin,
    employee,
    ids,
    published,
    acknowledge,
    remind,
    counts,
    reminders,
  };
}

afterEach(() => vi.useRealTimers());

describe("acknowledgment counts (UX-177)", () => {
  it("keeps per-notice counters equal to the recipient rows in one bounded page read", async () => {
    const f = await fixture();
    const id = await f.published();
    const info = await f.published(false);
    value(await f.acknowledge(id, "followup_ack_counted"));
    // A repeated acknowledgment (another request) never counts twice.
    value(await f.acknowledge(id, "followup_ack_again"));
    const rows = await f.world.t.run((ctx) =>
      ctx.db
        .query("hrAnnouncementRecipients")
        .withIndex("by_orgId_announcementId", (q) =>
          q.eq("orgId", f.world.orgA).eq("announcementId", id),
        )
        .collect(),
    );
    const acknowledged = rows.filter((row) => row.acknowledgedAt).length;
    expect(await f.counts([id, info, "missing-notice"])).toEqual([
      {
        announcementId: id,
        status: "COUNTED",
        recipientCount: rows.length,
        acknowledged,
        pending: rows.length - acknowledged,
        remindable: true,
        remindedByYouOn: null,
        remindedByYouSent: null,
      },
      { announcementId: info, status: "UNAVAILABLE" },
      { announcementId: "missing-notice", status: "UNAVAILABLE" },
    ]);
    expect(acknowledged).toBe(1);
    expect(
      await f.admin.query(refs.counts, {
        announcementIds: Array.from({ length: 31 }, (_, i) => `id-${i}`),
      }),
    ).toMatchObject({ ok: true, value: { ok: false } });
    // Employees cannot read manager counts.
    expect(
      await f.employee.query(refs.counts, { announcementIds: [id] }),
    ).toMatchObject({ ok: false });
  });

  it("counts legacy notices only on request, then backfills a counter once", async () => {
    const f = await fixture();
    const id = await f.published();
    value(await f.acknowledge(id, "followup_ack_legacy"));
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db
        .query("hrAnnouncementAcknowledgmentCounts")
        .collect())
        await ctx.db.delete(row._id);
    });
    expect(await f.counts([id])).toEqual([
      { announcementId: id, status: "UNCOUNTED", remindable: true },
    ]);
    expect(
      value(await f.admin.query(refs.onDemand, { announcementId: id })),
    ).toMatchObject({ recipientCount: 4, acknowledged: 1, pending: 3 });
    const pass = async (dryRun: boolean) => {
      let cursor: string | null = null,
        written = 0,
        missing = 0;
      for (;;) {
        const report: {
          missing: number;
          written: number;
          isDone: boolean;
          continueCursor: string;
        } = await f.world.t.mutation(refs.backfillCounts, {
          cursor,
          batchSize: 1,
          dryRun,
        });
        missing += report.missing;
        written += report.written;
        if (report.isDone) return { missing, written };
        cursor = report.continueCursor;
      }
    };
    expect(await pass(true)).toEqual({ missing: 1, written: 0 });
    expect(await pass(false)).toEqual({ missing: 1, written: 1 });
    expect(await pass(false)).toEqual({ missing: 0, written: 0 });
    expect(await f.counts([id])).toMatchObject([
      { status: "COUNTED", recipientCount: 4, acknowledged: 1, pending: 3 },
    ]);
  });

  it("does not leak counts across sites or organizations", async () => {
    const f = await fixture();
    const orgWide = await f.published(true, "ORGANIZATION");
    await f.world.t.run((ctx) =>
      ctx.db.patch(f.authorization.identities.membershipA, {
        scopeMode: "WAREHOUSE_SCOPED",
      }),
    );
    expect(await f.counts([orgWide])).toEqual([
      { announcementId: orgWide, status: "UNAVAILABLE" },
    ]);
    expect(
      value(await f.admin.query(refs.onDemand, { announcementId: orgWide })),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    const otherOrg = f.world.t.withIdentity({
      subject: actor.subject,
      org_id: "org_fixture_b",
    });
    const outcome = (await otherOrg.query(refs.counts, {
      announcementIds: [orgWide],
    })) as { ok: boolean; value?: { items?: unknown[] } };
    if (outcome.ok)
      expect(outcome.value?.items).toEqual([
        { announcementId: orgWide, status: "UNAVAILABLE" },
      ]);
  });
});

describe("acknowledgment reminders (UX-177)", () => {
  it("sends at most one reminder per recipient per local day and rolls over at local midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const id = await f.published();
    value(await f.acknowledge(id, "followup_ack_before"));
    const first = value(await f.remind(id, "followup_remind_one"));
    expect(first).toMatchObject({
      written: true,
      replayed: false,
      localDate: "2026-11-02",
      pending: 3,
      sent: 3,
      alreadyReminded: 0,
      notEmployed: 0,
      outOfScope: 0,
    });
    vi.setSystemTime(DAY_1_LATE);
    expect(value(await f.remind(id, "followup_remind_two"))).toMatchObject({
      localDate: "2026-11-02",
      sent: 0,
      alreadyReminded: 3,
    });
    expect(await f.reminders()).toHaveLength(3);
    expect(await f.counts([id])).toMatchObject([
      { remindedByYouOn: "2026-11-02" },
    ]);
    vi.setSystemTime(DAY_2);
    expect(value(await f.remind(id, "followup_remind_next"))).toMatchObject({
      localDate: "2026-11-03",
      sent: 3,
    });
    expect(await f.reminders()).toHaveLength(6);
    expect(await f.counts([id])).toMatchObject([
      { remindedByYouOn: "2026-11-03" },
    ]);
  });

  it("replays the exact audited original result and reconciles through hr/recovery", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const id = await f.published();
    const original = value<Record<string, unknown>>(
      await f.remind(id, "followup_remind_replay"),
    );
    // State moves on: someone acknowledges and the day changes.
    value(await f.acknowledge(id, "followup_ack_after"));
    vi.setSystemTime(DAY_2);
    const replay = value<Record<string, unknown>>(
      await f.remind(id, "followup_remind_replay"),
    );
    expect(replay).toEqual({ ...original, replayed: true });
    expect(await f.reminders()).toHaveLength(4);
    const audit = await f.world.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter(
        (row) => row.action === "hr.announcements.remindPending",
      ),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      outcome: "ALLOWED",
      entityId: original.documentId,
      changes: expect.arrayContaining([
        { field: "sent", to: String(original.sent) },
        { field: "alreadyReminded", to: "0" },
        { field: "localDate", to: "2026-11-02" },
      ]),
    });
    expect(
      value(
        await f.admin.mutation(refs.reconcile, {
          operation: "hr.announcements.remindPending",
          requestId: "followup_remind_replay",
        }),
      ),
    ).toEqual({ resolved: true, status: "COMMITTED" });
    // An unknown request is fenced so a late copy can never send.
    expect(
      value(
        await f.admin.mutation(refs.reconcile, {
          operation: "hr.announcements.remindPending",
          requestId: "followup_remind_lost",
        }),
      ),
    ).toEqual({ resolved: true, status: "FENCED" });
    expect(value(await f.remind(id, "followup_remind_lost"))).toMatchObject({
      written: false,
      error: { code: "REQUEST_RETIRED" },
    });
  });

  it("skips ended employment and recipients transferred outside the manager's sites, and counts them", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const id = await f.published();
    await f.world.t.run(async (ctx) => {
      // Still ACTIVE, but employment ended yesterday.
      await ctx.db.patch(f.ids.ended, { employmentEndDate: "2026-11-01" });
      await ctx.db.patch(f.ids.mover, {
        warehouseId: f.world.warehouses.bravoA,
      });
      await ctx.db.patch(f.authorization.identities.membershipA, {
        scopeMode: "WAREHOUSE_SCOPED",
      });
    });
    expect(value(await f.remind(id, "followup_remind_scoped"))).toMatchObject({
      pending: 4,
      sent: 2,
      notEmployed: 1,
      outOfScope: 1,
    });
    const sentTo = (await f.reminders()).map((row) => row.employeeId).sort();
    expect(sentTo).toEqual([f.ids.own, f.ids.other].sort());
    // Counts stay aggregate: no names or IDs of skipped staff are returned.
    expect(
      JSON.stringify(value(await f.remind(id, "followup_remind_scoped"))),
    ).not.toContain(f.ids.mover);
  });

  it("refuses stale versions, archived notices, inactive policy, scope loss and employees", async () => {
    const f = await fixture();
    const id = await f.published();
    const info = await f.published(false);
    const orgWide = await f.published(true, "ORGANIZATION");
    expect(
      value(await f.remind(id, "followup_stale_version", 1)),
    ).toMatchObject({ written: false, error: { code: "ANNOUNCEMENT_STALE" } });
    expect(value(await f.remind(info, "followup_info_notice"))).toMatchObject({
      written: false,
      error: { code: "NOT_FOUND" },
    });
    expect(
      await f.employee.mutation(refs.remind, {
        requestId: "followup_employee_denied",
        announcementId: id,
        contentVersion: 2,
      }),
    ).toMatchObject({ ok: false });
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("hrPolicyVersions").collect())
        await ctx.db.patch(row._id, { effectiveDate: "2099-01-01" });
    });
    expect(value(await f.remind(id, "followup_policy_off"))).toMatchObject({
      written: false,
      error: { code: "POLICY_NOT_ACTIVE" },
    });
    await f.world.t.run((ctx) =>
      ctx.db.patch(f.authorization.identities.membershipA, {
        scopeMode: "WAREHOUSE_SCOPED",
      }),
    );
    expect(value(await f.remind(orgWide, "followup_scope_lost"))).toMatchObject(
      { written: false, error: { code: "NOT_FOUND" } },
    );
    expect(await f.reminders()).toEqual([]);
  });

  it("keeps reminder links valid and stale after archive without a new acknowledgment action", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const id = await f.published();
    value(await f.remind(id, "followup_remind_link"));
    const list = value<{
      items: { announcementId?: string; event: string }[];
    }>(await f.employee.query(refs.notifications, {}));
    expect(list.items).toContainEqual(
      expect.objectContaining({
        announcementId: id,
        event: "ANNOUNCEMENT_PUBLISHED",
      }),
    );
    value(
      await f.admin.mutation(refs.archive, {
        requestId: "followup_archive_link",
        announcementId: id,
        expectedVersion: 2,
      }),
    );
    expect(
      value(await f.employee.query(refs.detail, { announcementId: id })),
    ).toMatchObject({ announcement: { status: "ARCHIVED" } });
    expect(value(await f.remind(id, "followup_after_archive"))).toMatchObject({
      written: false,
      error: { code: "ANNOUNCEMENT_ACKNOWLEDGMENT_UNAVAILABLE" },
    });
    // Counts remain readable for the archived notice, without reminders.
    expect(await f.counts([id])).toMatchObject([
      { status: "COUNTED", remindable: false },
    ]);
  });
});

describe("500-recipient cap (UX-177)", () => {
  it("reminds a full 500-recipient audience once and refuses an over-cap audience without writes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture(496);
    const id = await f.published();
    expect(await f.counts([id])).toMatchObject([
      { recipientCount: 500, pending: 500 },
    ]);
    expect(value(await f.remind(id, "followup_cap_full"))).toMatchObject({
      pending: 500,
      sent: 500,
    });
    expect(value(await f.remind(id, "followup_cap_again"))).toMatchObject({
      sent: 0,
      alreadyReminded: 500,
    });
    expect(await f.reminders()).toHaveLength(500);
    // A synthetic 501st recipient row (never produced by publication).
    await f.world.t.run(async (ctx) => {
      const template = await ctx.db
        .query("hrAnnouncementRecipients")
        .withIndex("by_orgId_announcementId", (q) =>
          q.eq("orgId", f.world.orgA).eq("announcementId", id),
        )
        .first();
      const { _id, _creationTime, lastReminderDate, ...row } = template!;
      void _id;
      void _creationTime;
      void lastReminderDate;
      // Acknowledged, so pending stays at 500: the cap is on the audience.
      await ctx.db.insert("hrAnnouncementRecipients", {
        ...row,
        acknowledgedAt: DAY_1,
      });
    });
    vi.setSystemTime(DAY_2);
    expect(value(await f.remind(id, "followup_cap_over"))).toMatchObject({
      written: false,
      error: { code: "ANNOUNCEMENT_AUDIENCE_LIMIT" },
    });
    expect(await f.reminders()).toHaveLength(500);
    expect(
      value(await f.admin.query(refs.onDemand, { announcementId: id })),
    ).toEqual({ ok: false, code: "ANNOUNCEMENT_AUDIENCE_LIMIT" });
  }, 120_000);
});

describe("review fixes (UX-177)", () => {
  type Report = {
    missing: number;
    mismatched: string[];
    written: number;
    isDone: boolean;
    continueCursor: string;
  };
  const fullPass = async (
    f: Awaited<ReturnType<typeof fixture>>,
    mode: "missing" | "verify" | "repair",
  ) => {
    let cursor: string | null = null;
    const total = { missing: 0, mismatched: [] as string[], written: 0 };
    for (;;) {
      const report: Report = await f.world.t.mutation(refs.backfillCounts, {
        cursor,
        batchSize: 2,
        mode,
      });
      total.missing += report.missing;
      total.mismatched.push(...report.mismatched);
      total.written += report.written;
      if (report.isDone) return total;
      cursor = report.continueCursor;
    }
  };

  it("keeps Remind again available to a manager whose scope reaches recipients another run skipped", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const id = await f.published();
    await f.world.t.run(async (ctx) => {
      await ctx.db.patch(f.ids.mover, {
        warehouseId: f.world.warehouses.bravoA,
      });
      await ctx.db.patch(f.authorization.identities.membershipA, {
        scopeMode: "WAREHOUSE_SCOPED",
      });
    });
    expect(value(await f.remind(id, "fix1_site_run"))).toMatchObject({
      sent: 3,
      outOfScope: 1,
    });
    // Another manager's run never marks this manager as done.
    await f.world.t.run((ctx) =>
      ctx.db.insert("hrAnnouncementReminderBatches", {
        orgId: f.world.orgA,
        announcementId: id,
        contentVersion: 2,
        localDate: "2026-11-02",
        requestedByUserId: f.secondUserId,
        requestId: "fix1_other_manager",
        scopeKey: "ALL",
        createdAt: DAY_1 + 1,
        pending: 4,
        sent: 0,
        alreadyReminded: 4,
        notEmployed: 0,
        outOfScope: 0,
      }),
    );
    expect(await f.counts([id])).toMatchObject([
      { remindedByYouOn: "2026-11-02" },
    ]);
    // With an organization-wide scope the same manager is not done yet ...
    await f.world.t.run((ctx) =>
      ctx.db.patch(f.authorization.identities.membershipA, {
        scopeMode: "ORG_WIDE",
      }),
    );
    expect(await f.counts([id])).toMatchObject([{ remindedByYouOn: null }]);
    // ... and reaches the transferred recipient the site run skipped.
    expect(value(await f.remind(id, "fix1_org_run"))).toMatchObject({
      sent: 1,
      alreadyReminded: 3,
      outOfScope: 0,
    });
    expect(await f.counts([id])).toMatchObject([
      { remindedByYouOn: "2026-11-02" },
    ]);
  });

  it("replays a stored reminder after the idempotency ledger expired, without a second send", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const id = await f.published();
    const original = value<Record<string, unknown>>(
      await f.remind(id, "fix2_retained"),
    );
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("idempotencyRecords").collect())
        if (row.requestId === "fix2_retained")
          await ctx.db.patch(row._id, { expiresAt: 1 });
    });
    vi.setSystemTime(DAY_2);
    expect(value(await f.remind(id, "fix2_retained"))).toEqual({
      ...original,
      replayed: true,
    });
    expect(await f.reminders()).toHaveLength(4);
    expect(
      await f.world.t.run(
        async (ctx) =>
          (await ctx.db.query("hrAnnouncementReminderBatches").collect())
            .length,
      ),
    ).toBe(1);
    expect(
      value(
        await f.admin.mutation(refs.reconcile, {
          operation: "hr.announcements.remindPending",
          requestId: "fix2_retained",
        }),
      ),
    ).toEqual({ resolved: true, status: "COMMITTED" });
    // The stored request ID cannot be reused for other arguments.
    expect(value(await f.remind(id, "fix2_retained", 3))).toMatchObject({
      written: false,
      error: { code: "REQUEST_ARGUMENT_CONFLICT" },
    });
  });

  it("leaves a legacy notice without recipientCount uncounted after a reminder", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const id = await f.published();
    value(await f.acknowledge(id, "fix3_ack_legacy"));
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db
        .query("hrAnnouncementAcknowledgmentCounts")
        .collect())
        await ctx.db.delete(row._id);
      await ctx.db.patch(id, { recipientCount: undefined });
    });
    value(await f.remind(id, "fix3_remind_legacy"));
    expect(await f.counts([id])).toEqual([
      { announcementId: id, status: "UNCOUNTED", remindable: true },
    ]);
    expect(
      value(await f.admin.query(refs.onDemand, { announcementId: id })),
    ).toMatchObject({ recipientCount: 4, acknowledged: 1, pending: 3 });
  });

  it("verifies and repairs counters left stale by acknowledgments recorded during a rollback", async () => {
    const f = await fixture();
    const id = await f.published();
    value(await f.acknowledge(id, "fix4_ack_rolled_back"));
    // Older code recorded this acknowledgment without moving the counter.
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db
        .query("hrAnnouncementAcknowledgmentCounts")
        .collect())
        await ctx.db.patch(row._id, { acknowledgedCount: 0 });
    });
    expect(await fullPass(f, "missing")).toEqual({
      missing: 0,
      mismatched: [],
      written: 0,
    });
    expect(await fullPass(f, "verify")).toEqual({
      missing: 0,
      mismatched: [id],
      written: 0,
    });
    expect(await fullPass(f, "repair")).toEqual({
      missing: 0,
      mismatched: [id],
      written: 1,
    });
    expect(await fullPass(f, "verify")).toEqual({
      missing: 0,
      mismatched: [],
      written: 0,
    });
    expect(await f.counts([id])).toMatchObject([
      { acknowledged: 1, pending: 3 },
    ]);
  });

  it("refuses the Not yet acknowledged filter for a notice that does not require acknowledgment", async () => {
    const f = await fixture();
    const info = await f.published(false);
    expect(
      value(
        await f.admin.query(refs.receipts, {
          announcementId: info,
          pendingOnly: true,
        }),
      ),
    ).toEqual({ ok: false, code: "ANNOUNCEMENT_ACKNOWLEDGMENT_UNAVAILABLE" });
    expect(
      value(await f.admin.query(refs.receipts, { announcementId: info })),
    ).toMatchObject({ ok: true });
  });

  it("counts only reminders actually created when today's key already exists", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const id = await f.published();
    value(await f.remind(id, "fix9_first"));
    // As after a timezone change: the row's date differs, today's key exists.
    await f.world.t.run(async (ctx) => {
      const row = await ctx.db
        .query("hrAnnouncementRecipients")
        .withIndex("by_orgId_announcementId_employeeId", (q) =>
          q
            .eq("orgId", f.world.orgA)
            .eq("announcementId", id)
            .eq("employeeId", f.ids.own),
        )
        .unique();
      await ctx.db.patch(row!._id, { lastReminderDate: "2026-11-01" });
    });
    expect(value(await f.remind(id, "fix9_second"))).toMatchObject({
      sent: 0,
      alreadyReminded: 4,
    });
    expect(await f.reminders()).toHaveLength(4);
  });
});

describe("manage page counts with several notices (UX-177)", () => {
  it("answers a page mixing counted, uncounted and reminded acknowledgment notices through the real query", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const reminded = await f.published();
    const counted = await f.published();
    const legacy = await f.published();
    const info = await f.published(false);
    value(await f.remind(reminded, "several_remind_one"));
    value(await f.remind(legacy, "several_remind_legacy"));
    value(await f.acknowledge(counted, "several_ack_counted"));
    await f.world.t.run(async (ctx) => {
      const row = await ctx.db
        .query("hrAnnouncementAcknowledgmentCounts")
        .withIndex("by_orgId_announcementId", (q) =>
          q.eq("orgId", f.world.orgA).eq("announcementId", legacy),
        )
        .unique();
      await ctx.db.delete(row!._id);
    });
    const outcome = await f.admin.query(refs.counts, {
      announcementIds: [reminded, counted, legacy, info],
    });
    expect(outcome).toMatchObject({ ok: true });
    expect((outcome as { value: { items: unknown[] } }).value.items).toEqual([
      expect.objectContaining({
        announcementId: reminded,
        status: "COUNTED",
        pending: 4,
        remindedByYouOn: "2026-11-02",
      }),
      expect.objectContaining({
        announcementId: counted,
        status: "COUNTED",
        acknowledged: 1,
        pending: 3,
        remindedByYouOn: null,
      }),
      { announcementId: legacy, status: "UNCOUNTED", remindable: true },
      { announcementId: info, status: "UNAVAILABLE" },
    ]);
  });
});

describe("upgrade path into the final schema (UX-177)", () => {
  it("serves notices a UX-108 deploy leaves behind and stores only request-keyed batches", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    // From UX-108: a notice with recipients but no counter, no batches and
    // no recipient reminder dates.
    const fromUx108 = await f.published();
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db
        .query("hrAnnouncementAcknowledgmentCounts")
        .collect())
        await ctx.db.delete(row._id);
    });
    expect(await f.counts([fromUx108])).toEqual([
      { announcementId: fromUx108, status: "UNCOUNTED", remindable: true },
    ]);
    expect(value(await f.remind(fromUx108, "path_ux108_first"))).toMatchObject({
      sent: 4,
    });
    const batches = await f.world.t.run((ctx) =>
      ctx.db.query("hrAnnouncementReminderBatches").collect(),
    );
    expect(batches).toEqual([
      expect.objectContaining({
        requestId: "path_ux108_first",
        scopeKey: "ALL",
      }),
    ]);
  });

  it("rejects a reminder batch without a request ID, so durable replay covers every retry", async () => {
    const f = await fixture();
    const id = await f.published();
    await expect(
      f.world.t.run((ctx) =>
        ctx.db.insert("hrAnnouncementReminderBatches", {
          orgId: f.world.orgA,
          announcementId: id,
          contentVersion: 2,
          localDate: "2026-11-02",
          requestedByUserId: f.world.userA,
          createdAt: DAY_1,
          pending: 4,
          sent: 4,
          alreadyReminded: 0,
          notEmployed: 0,
          outOfScope: 0,
        } as never),
      ),
    ).rejects.toThrow(/requestId/);
  });
});

describe("caller's stored run outcome (UX-177)", () => {
  it("reports how many reminders the caller's run today actually sent, including none", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const sentRun = await f.published();
    const emptyRun = await f.published();
    value(await f.remind(sentRun, "outcome_sent_run"));
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db
        .query("hrAnnouncementRecipients")
        .withIndex("by_orgId_announcementId", (q) =>
          q.eq("orgId", f.world.orgA).eq("announcementId", emptyRun),
        )
        .collect())
        await ctx.db.patch(row._id, { lastReminderDate: "2026-11-02" });
    });
    expect(value(await f.remind(emptyRun, "outcome_empty_run"))).toMatchObject({
      sent: 0,
      alreadyReminded: 4,
    });
    expect(await f.counts([sentRun, emptyRun])).toMatchObject([
      { remindedByYouOn: "2026-11-02", remindedByYouSent: 4 },
      { remindedByYouOn: "2026-11-02", remindedByYouSent: 0 },
    ]);
    expect(
      value(await f.admin.query(refs.onDemand, { announcementId: emptyRun })),
    ).toMatchObject({ remindedByYouOn: "2026-11-02", remindedByYouSent: 0 });
  });
});

describe("caller's run per scope (UX-177)", () => {
  it("finds each scope's own same-day run when moving site → organization-wide → site", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const id = await f.published();
    const scope = (scopeMode: "WAREHOUSE_SCOPED" | "ORG_WIDE") =>
      f.world.t.run((ctx) =>
        ctx.db.patch(f.authorization.identities.membershipA, { scopeMode }),
      );
    await f.world.t.run((ctx) =>
      ctx.db.patch(f.ids.mover, { warehouseId: f.world.warehouses.bravoA }),
    );
    await scope("WAREHOUSE_SCOPED");
    expect(value(await f.remind(id, "scopes_site_run"))).toMatchObject({
      sent: 3,
      outOfScope: 1,
    });
    await scope("ORG_WIDE");
    expect(await f.counts([id])).toMatchObject([
      { remindedByYouOn: null, remindedByYouSent: null },
    ]);
    expect(value(await f.remind(id, "scopes_org_run"))).toMatchObject({
      sent: 1,
    });
    expect(await f.counts([id])).toMatchObject([
      { remindedByYouOn: "2026-11-02", remindedByYouSent: 1 },
    ]);
    await scope("WAREHOUSE_SCOPED");
    expect(await f.counts([id])).toMatchObject([
      { remindedByYouOn: "2026-11-02", remindedByYouSent: 3 },
    ]);
  });
});

describe("caller's run with more site grants than the bounded scope read (UX-177)", () => {
  it("finds the caller's same-day run with 51 site grants instead of sending a zero-send batch", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(DAY_1);
    const f = await fixture();
    const id = await f.published();
    await f.world.t.run(async (ctx) => {
      // The fixture already grants ALPHA; add 50 more sites (51 in all).
      for (let index = 0; index < 50; index += 1) {
        const warehouseId = await ctx.db.insert("warehouses", {
          orgId: f.world.orgA,
          code: `G${String(index).padStart(2, "0")}`,
          name: `Granted ${index}`,
          status: "ACTIVE",
        });
        await ctx.db.insert("membershipWarehouses", {
          orgId: f.world.orgA,
          membershipId: f.authorization.identities.membershipA,
          warehouseId,
        });
      }
      await ctx.db.patch(f.authorization.identities.membershipA, {
        scopeMode: "WAREHOUSE_SCOPED",
      });
    });
    expect(value(await f.remind(id, "grants51_first"))).toMatchObject({
      sent: 4,
    });
    const [batch] = await f.world.t.run((ctx) =>
      ctx.db.query("hrAnnouncementReminderBatches").collect(),
    );
    expect(batch!.scopeKey).toMatch(/^PARTIAL:[0-9a-f]{64}$/);
    // The real counts query recognizes that run, so Remind again is
    // disabled instead of inviting a second, zero-send request.
    expect(await f.counts([id])).toMatchObject([
      { remindedByYouOn: "2026-11-02", remindedByYouSent: 4 },
    ]);
    expect(
      value(await f.admin.query(refs.onDemand, { announcementId: id })),
    ).toMatchObject({ remindedByYouOn: "2026-11-02", remindedByYouSent: 4 });
  });
});
