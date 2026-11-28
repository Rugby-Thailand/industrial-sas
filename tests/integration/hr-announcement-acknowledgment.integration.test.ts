import { makeFunctionReference } from "convex/server";
import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { thailandDefaults } from "../../convex/model/hr/policy";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
} from "../fixtures/convex-tenant-world";

const actor = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const refs = {
  draft: makeFunctionReference<"mutation">("hr/announcements:saveDraft"),
  publish: makeFunctionReference<"mutation">("hr/announcements:publish"),
  archive: makeFunctionReference<"mutation">("hr/announcements:archive"),
  self: makeFunctionReference<"query">("hr/announcements:self"),
  receipt: makeFunctionReference<"mutation">("hr/announcements:recordReceipt"),
  backfill: makeFunctionReference<"mutation">(
    "hr/announcementAcknowledgmentBackfill:backfill",
  ),
};
function value<T = Record<string, unknown>>(outcome: unknown): T {
  expect(outcome).toMatchObject({ ok: true });
  return (outcome as { value: T }).value;
}
type Feed = {
  ok: true;
  items: { announcement: { _id: string } }[];
  nextCursor: string | null;
};

/** Synthetic tenant with one HR admin (OWN) and one employee (OTHER). */
async function fixture() {
  const world = await createConvexTenantWorld({
    "../convex/hr/announcements.ts": () =>
      import("../../convex/hr/announcements"),
    "../convex/hr/announcementAcknowledgmentBackfill.ts": () =>
      import("../../convex/hr/announcementAcknowledgmentBackfill"),
    "../convex/hr/notifications.ts": () =>
      import("../../convex/hr/notifications"),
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
  await world.t.run(async (ctx) => {
    const make = (
      code: string,
      userId: Id<"users">,
      warehouseId: Id<"warehouses">,
    ) =>
      ctx.db.insert("hrEmployees", {
        orgId: world.orgA,
        warehouseId,
        code,
        displayName: code,
        userId,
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
    await make("OWN", world.userA, world.warehouses.alphaA);
    await make("OTHER", second.userId, world.warehouses.bravoA);
  });
  const admin = world.t.withIdentity(actor),
    employee = world.t.withIdentity({
      subject: second.clerkUserId,
      org_id: actor.org_id,
    });
  let sequence = 0;
  const published = async (ack: boolean, title = "Notice") => {
    sequence += 1;
    const draft = value<{ documentId: Id<"hrAnnouncements"> }>(
      await admin.mutation(refs.draft, {
        requestId: `synthetic_draft_${sequence}`,
        expectedVersion: 0,
        title,
        body: "Synthetic body.",
        audience: { mode: "ORGANIZATION", warehouseIds: [] },
        acknowledgmentRequired: ack,
      }),
    );
    value(
      await admin.mutation(refs.publish, {
        requestId: `synthetic_publish_${sequence}`,
        announcementId: draft.documentId,
        expectedVersion: 1,
      }),
    );
    return draft.documentId;
  };
  const due = async () =>
    value<Feed>(
      await employee.query(refs.self, { acknowledgmentDueOnly: true }),
    ).items.map((item) => item.announcement._id);
  return { world, admin, employee, published, due };
}

describe("Needs acknowledgment view (UX-108)", () => {
  it("lists only the reader's outstanding acknowledgments and drops them on acknowledgment or archive", async () => {
    const f = await fixture();
    const info = await f.published(false, "Info");
    const first = await f.published(true, "First");
    const second = await f.published(true, "Second");
    expect(await f.due()).toEqual([second, first]);
    // All still lists every notice; the filter is a server index read.
    expect(
      value<Feed>(await f.employee.query(refs.self, {})).items.map(
        (item) => item.announcement._id,
      ),
    ).toEqual([second, first, info]);
    value(
      await f.employee.mutation(refs.receipt, {
        requestId: "ack_first",
        announcementId: first,
        contentVersion: 2,
        action: "ACKNOWLEDGE",
      }),
    );
    expect(await f.due()).toEqual([second]);
    value(
      await f.admin.mutation(refs.archive, {
        requestId: "archive_second",
        announcementId: second,
        expectedVersion: 2,
      }),
    );
    expect(await f.due()).toEqual([]);
    // The admin's own receipt for `first` is still outstanding.
    expect(
      value<Feed>(
        await f.admin.query(refs.self, { acknowledgmentDueOnly: true }),
      ).items.map((item) => item.announcement._id),
    ).toEqual([first]);
  });

  it("pages the filtered view by cursor with no thinned pages", async () => {
    const f = await fixture();
    const ids = [];
    for (let index = 0; index < 3; index += 1) {
      ids.push(await f.published(true, `Due ${index}`));
      await f.published(false, `Info ${index}`);
    }
    const page1 = value<Feed>(
      await f.employee.query(refs.self, {
        acknowledgmentDueOnly: true,
        limit: 2,
      }),
    );
    expect(page1.items).toHaveLength(2);
    const page2 = value<Feed>(
      await f.employee.query(refs.self, {
        acknowledgmentDueOnly: true,
        limit: 2,
        cursor: page1.nextCursor!,
      }),
    );
    expect(
      [...page1.items, ...page2.items].map((item) => item.announcement._id),
    ).toEqual([...ids].reverse());
  });

  it("backfills legacy recipients once, without touching rows already set", async () => {
    const f = await fixture();
    const legacy = await f.published(true, "Legacy");
    const acknowledged = await f.published(true, "Acknowledged");
    value(
      await f.employee.mutation(refs.receipt, {
        requestId: "ack_before_backfill",
        announcementId: acknowledged,
        contentVersion: 2,
        action: "ACKNOWLEDGE",
      }),
    );
    // Simulate rows published before the field existed.
    await f.world.t.run(async (ctx) => {
      for (const row of await ctx.db
        .query("hrAnnouncementRecipients")
        .collect())
        await ctx.db.patch(row._id, { acknowledgmentDue: undefined });
    });
    expect(await f.due()).toEqual([]);
    const pass = async (dryRun: boolean) => {
      let cursor: string | null = null,
        missing = 0,
        written = 0;
      for (;;) {
        const report: {
          missing: number;
          written: number;
          oversized: string[];
          isDone: boolean;
          continueCursor: string;
        } = await f.world.t.mutation(refs.backfill, {
          cursor,
          batchSize: 1,
          dryRun,
        });
        expect(report.oversized).toEqual([]);
        missing += report.missing;
        written += report.written;
        if (report.isDone) return { missing, written };
        cursor = report.continueCursor;
      }
    };
    expect(await pass(true)).toEqual({ missing: 4, written: 0 });
    expect(await pass(false)).toEqual({ missing: 4, written: 4 });
    expect(await pass(true)).toEqual({ missing: 0, written: 0 });
    expect(await f.due()).toEqual([legacy]);
  });
});
