import { Buffer } from "node:buffer";

import { makeFunctionReference } from "convex/server";
import { Webhook } from "svix";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "../../../convex/_generated/dataModel";
import * as invitationJoin from "../../../convex/hr/invitationJoin";
import * as invitations from "../../../convex/hr/invitations";
import * as lifecycleSchedules from "../../../convex/hr/lifecycleSchedules";
import * as peopleJobs from "../../../convex/hr/peopleJobs";
import * as setup from "../../../convex/hr/setup";
import * as http from "../../../convex/http";
import * as identityMirror from "../../../convex/lib/identityMirrorConvex";
import {
  HR_USER,
  hrRequestId,
  hrWorld,
  ready,
  saved,
} from "../../fixtures/hr-backend";
import { memberChanges } from "../../fixtures/hr-members";

// An invitation from HR to the join message Clerk sends, through the signed
// webhook itself: who is linked, with what, and everybody who must not be.

const SECRET = `whsec_${Buffer.from("industrial-sas-invitation-test").toString("base64")}`;
const NOW = Date.UTC(2026, 11, 19, 3);
const DAY = 86_400_000;
beforeEach(() => {
  vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", SECRET);
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const refused = (result: unknown) =>
  (result as { error: { code: string } }).error;

async function fixture() {
  const hr = await hrWorld({
    http,
    "hr/invitationJoin": invitationJoin,
    "hr/invitations": invitations,
    "hr/lifecycleSchedules": lifecycleSchedules,
    "hr/peopleJobs": peopleJobs,
    "hr/setup": setup,
    "lib/identityMirrorConvex": identityMirror,
  });
  const { t } = hr.world;
  const nok = await hr.employee("E001");
  const organization = await t.run((ctx) => ctx.db.get(hr.world.orgA));
  let events = 0;
  /** What Clerk sends when somebody comes in, or changes afterwards. */
  const joins = async (
    invitation: unknown,
    {
      user = "user_nok",
      at = Date.now(),
      event = `evt_${++events}`,
      type = "organizationMembership.created",
    } = {},
  ) => {
    const payload = JSON.stringify({
      type,
      timestamp: at,
      data: {
        id: `orgmem_${user}`,
        organization: {
          id: organization!.clerkOrganizationId,
          name: organization!.name,
        },
        public_user_data: {
          user_id: user,
          first_name: "Nok",
          last_name: null,
          identifier: "nok@example.com",
        },
        public_metadata:
          invitation === undefined ? {} : { employeeInvitation: invitation },
      },
    });
    const sent = new Date();
    const response = await t.fetch("/webhooks/clerk", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "svix-id": event,
        "svix-timestamp": String(Math.floor(sent.getTime() / 1_000)),
        "svix-signature": new Webhook(SECRET).sign(event, sent, payload),
      },
      body: payload,
    });
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
    return response.status;
  };
  const begin = (
    employeeId: string = nok,
    { by = HR_USER, email = "nok@example.com", requestId = hrRequestId() } = {},
  ) => hr.call(by, invitations.begin, { requestId, employeeId, email });
  const settle = (invitationId: string, outcome: object, by = HR_USER) =>
    hr.call(by, invitations.settle, {
      requestId: hrRequestId(),
      invitationId,
      outcome: outcome as never,
    });
  const invite = async (employeeId: string = nok, by = HR_USER) => {
    const id = saved(await begin(employeeId, { by })).documentId as string;
    saved(
      await settle(
        id,
        {
          kind: "SENT",
          clerkInvitationId: "orginv_1",
          expiresAt: NOW + 30 * DAY,
        },
        by,
      ),
    );
    return id;
  };
  const accountOf = (user = "user_nok") =>
    t.run(async (ctx) => {
      const found = await ctx.db
        .query("users")
        .withIndex("by_clerkUserId", (q) => q.eq("clerkUserId", user))
        .unique();
      if (found === null) return null;
      const membership = (await ctx.db
        .query("memberships")
        .filter((q) => q.eq(q.field("userId"), found._id))
        .unique())!;
      const grants = await ctx.db
        .query("membershipRoles")
        .filter((q) => q.eq(q.field("membershipId"), membership._id))
        .collect();
      const sites = await ctx.db
        .query("membershipWarehouses")
        .filter((q) => q.eq(q.field("membershipId"), membership._id))
        .collect();
      return {
        id: found._id,
        scope: membership.scopeMode,
        roles: await Promise.all(
          grants.map(async (one) => (await ctx.db.get(one.roleId))!.key),
        ),
        sites: sites.map((one) => one.warehouseId),
      };
    });
  return {
    ...hr,
    t,
    nok,
    joins,
    begin,
    settle,
    invite,
    accountOf,
    row: (id: string) => t.run((ctx) => ctx.db.get(id as Id<"hrInvitations">)),
    person: (id = nok) => t.run((ctx) => ctx.db.get(id)),
    state: async (id: string = nok, by = HR_USER) =>
      ready(await hr.call(by, invitations.people, { employeeIds: [id] }))
        .items[0],
    link: (invitationId: string, by = HR_USER) =>
      hr.call(by, invitations.link, { requestId: hrRequestId(), invitationId }),
  };
}

/** Nobody was linked, and whoever came in holds nothing. */
async function untouched(
  f: Awaited<ReturnType<typeof fixture>>,
  user = "user_nok",
) {
  expect((await f.person())!.userId).toBeUndefined();
  expect(await f.accountOf(user)).toMatchObject({ roles: [], sites: [] });
}

describe("coming in with an invitation", () => {
  it("links the account to that one person, with the staff role at their workplace and nothing more", async () => {
    const f = await fixture();
    expect(await f.state()).toMatchObject({ state: "NONE" });
    const id = await f.invite();
    expect(await f.state()).toMatchObject({
      state: "SENT",
      email: "nok@example.com",
      until: "2027-01-18",
      invitationId: id,
    });

    expect(await f.joins(id)).toBe(204);

    const account = await f.accountOf();
    expect(account).toMatchObject({
      scope: "WAREHOUSE_SCOPED",
      roles: ["HR_EMPLOYEE"],
      sites: [f.world.warehouses.alphaA],
    });
    expect((await f.person())!.userId).toBe(account!.id);
    expect(await f.state()).toMatchObject({ state: "ACCOUNT" });
    const row = await f.row(id);
    expect(row).toMatchObject({ status: "JOINED", joinedUserId: account!.id });
    // The address is not kept, in the row or in the history.
    expect(row).not.toHaveProperty("email");
    const history = await f.t.run((ctx) =>
      ctx.db.query("auditEvents").collect(),
    );
    expect(JSON.stringify(history)).not.toContain("nok@example.com");
  });

  it("does it once, however often the message arrives", async () => {
    const f = await fixture();
    const id = await f.invite();
    await f.joins(id, { event: "evt_same" });
    await f.joins(id, { event: "evt_same" });
    const before = await f.row(id);
    // HR has since unlinked them; an old or a later message brings nothing back.
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.nok, { userId: undefined });
      for (const one of await ctx.db.query("membershipRoles").collect())
        if ((await ctx.db.get(one.roleId))!.key === "HR_EMPLOYEE")
          await ctx.db.delete(one._id);
    });
    await f.joins(id, { event: "evt_same" });
    vi.advanceTimersByTime(60_000);
    await f.joins(id, { type: "organizationMembership.updated" });
    expect((await f.person())!.userId).toBeUndefined();
    expect((await f.accountOf())!.roles).toEqual([]);
    expect(await f.row(id)).toEqual(before);
  });

  it("works when they are in before Clerk's answer is saved, and long after", async () => {
    const early = await fixture();
    const id = saved(await early.begin()).documentId as string;
    await early.joins(id);
    expect((await early.person())!.userId).toBeDefined();
    // The answer that was on its way changes nothing any more.
    saved(
      await early.settle(id, {
        kind: "SENT",
        clerkInvitationId: "orginv_1",
        expiresAt: NOW + DAY,
      }),
    );
    expect(await early.row(id)).toMatchObject({ status: "JOINED" });

    const late = await fixture();
    const sent = await late.invite();
    const at = Date.now();
    vi.advanceTimersByTime(3 * DAY);
    await late.joins(sent, { at });
    expect((await late.person())!.userId).toBeDefined();
  });

  it("links nobody for an invitation that was taken back, is unknown or belongs to another company", async () => {
    const f = await fixture();
    const id = await f.invite();
    saved(await f.settle(id, { kind: "TAKEN_BACK" }));
    expect(await f.state()).toMatchObject({ state: "NONE" });
    expect(await f.row(id)).not.toHaveProperty("email");
    await f.joins(id);
    await untouched(f);

    for (const [index, invitation] of [
      undefined,
      "nothing",
      42,
      f.nok,
      { id },
    ].entries()) {
      const user = `user_other${index}`;
      expect(await f.joins(invitation, { user })).toBe(204);
      await untouched(f, user);
    }

    const g = await fixture();
    const theirs = await g.invite();
    await g.t.run((ctx) =>
      ctx.db.patch(theirs as Id<"hrInvitations">, { orgId: g.world.orgB }),
    );
    await g.joins(theirs);
    await untouched(g);
  });

  it("never moves a record or an account that is linked by then", async () => {
    const f = await fixture();
    const id = await f.invite();
    const other = await f.member("other");
    await f.t.run((ctx) => ctx.db.patch(f.nok, { userId: other.userId }));
    await f.joins(id);
    expect((await f.person())!.userId).toBe(other.userId);
    expect(await f.accountOf()).toMatchObject({ roles: [], sites: [] });
    expect(await f.row(id)).toMatchObject({
      status: "UNLINKED",
      problem: "INVITE_HAS_ACCOUNT",
    });

    // The account is somebody else's record already.
    const g = await fixture();
    const sent = await g.invite();
    const taken = await g.member("nok");
    await g.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .filter((q) => q.eq(q.field("userId"), taken.userId))
        .unique();
      await ctx.db.patch(membership!._id, {
        clerkMembershipId: "orgmem_user_nok",
      });
    });
    const second = await g.employee("E002", { userId: taken.userId });
    await g.joins(sent);
    expect((await g.person())!.userId).toBeUndefined();
    expect((await g.person(second))!.userId).toBe(taken.userId);
    expect(await g.row(sent)).toMatchObject({
      status: "UNLINKED",
      problem: "MEMBER_ALREADY_LINKED",
    });
  });

  it("links nobody who left meanwhile", async () => {
    const f = await fixture();
    const id = await f.invite();
    await f.t.run((ctx) =>
      ctx.db.patch(f.nok, {
        employmentEndDate: "2026-12-18",
        status: "INACTIVE",
      }),
    );
    expect(await f.state()).toMatchObject({ state: "LEFT" });
    await f.joins(id);
    await untouched(f);
    expect(await f.row(id)).toMatchObject({ problem: "INVITE_PERSON_LEFT" });
  });

  it("links nobody whose last day has passed, also while that leaving is not saved", async () => {
    for (const status of ["SCHEDULED", "FAILED"] as const) {
      const f = await fixture();
      const id = await f.invite();
      saved(
        await f.call(HR_USER, lifecycleSchedules.plan, {
          requestId: hrRequestId(),
          employeeId: f.nok,
          change: {
            kind: "OFFBOARD",
            separationType: "RESIGNATION",
            reason: "New job",
          },
          effectiveDate: "2026-12-19",
        }),
      );
      await f.t.run(async (ctx) => {
        const plan = (await ctx.db.query("hrLifecycleSchedules").first())!;
        await ctx.db.patch(plan._id, { status, errorCode: "X" });
      });
      // The last day itself is a working day.
      expect(await f.state()).toMatchObject({ state: "SENT" });
      vi.advanceTimersByTime(DAY);
      expect(await f.state()).toMatchObject({ state: "LEFT" });
      await f.joins(id);
      await untouched(f);
      expect(await f.row(id)).toMatchObject({
        status: "UNLINKED",
        problem: "INVITE_PERSON_LEFT",
      });
      expect(refused(await f.begin()).code).toBe("INVITE_PERSON_LEFT");
      vi.setSystemTime(NOW);
    }
  });

  it("gives nothing when the staff role opens sensitive information by now", async () => {
    const f = await fixture();
    const id = await f.invite();
    await f.t.run(async (ctx) => {
      const role = await ctx.db
        .query("roles")
        .filter((q) =>
          q.and(
            q.eq(q.field("orgId"), f.world.orgA),
            q.eq(q.field("key"), "HR_EMPLOYEE"),
          ),
        )
        .unique();
      await ctx.db.insert("rolePermissions", {
        orgId: f.world.orgA,
        roleId: role!._id,
        permissionCode: "hr.private.read",
      });
    });
    await f.joins(id);
    await untouched(f);
    expect(await f.row(id)).toMatchObject({
      problem: "ROLE_HOLDS_SENSITIVE_ACCESS",
    });
  });

  it("waits for HR when whoever invited may not any more, and HR links them then", async () => {
    const f = await fixture();
    const lead = await f.member("lead", "ORG_ADMIN");
    const id = await f.invite(f.nok, lead.subject);
    await f.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .filter((q) => q.eq(q.field("userId"), lead.userId))
        .unique();
      await ctx.db.patch(membership!._id, { status: "SUSPENDED" } as never);
    });
    await f.joins(id);
    await untouched(f);
    expect(await f.state()).toMatchObject({
      state: "UNLINKED",
      problem: "INVITE_SENDER_ENDED",
    });

    saved(await f.link(id));
    const account = await f.accountOf();
    expect(account!.roles).toEqual(["HR_EMPLOYEE"]);
    expect((await f.person())!.userId).toBe(account!.id);
    expect(refused(await f.link(id)).code).toBe("INVITE_STALE");
  });
});

describe("who may invite, and whom", () => {
  it("takes both rights and that person's workplace", async () => {
    const f = await fixture();
    const id = await f.invite();
    // Manages people but may not give access.
    const clerk = await f.member("clerk");
    await f.t.run(async (ctx) => {
      const grant = await ctx.db.query("membershipRoles").order("desc").first();
      const roleId = await ctx.db.insert("roles", {
        orgId: f.world.orgA,
        key: "PEOPLE_ONLY",
        name: "People",
        status: "ACTIVE",
        seeded: false,
      } as never);
      await ctx.db.insert("rolePermissions", {
        orgId: f.world.orgA,
        roleId,
        permissionCode: "hr.people.manage",
      });
      await ctx.db.patch(grant!._id, { roleId });
    });
    expect(
      await f.call(clerk.subject, invitations.people, { employeeIds: [f.nok] }),
    ).toMatchObject({ ok: false });
    const second = await f.employee("E002");
    expect(refused(await f.begin(second, { by: clerk.subject })).code).toBe(
      "INVITE_NOT_ALLOWED",
    );
    expect(
      refused(await f.settle(id, { kind: "TAKEN_BACK" }, clerk.subject)).code,
    ).toBe("NOT_FOUND");
    // Neither right.
    const staff = await f.member("staff");
    await expect(f.begin(second, { by: staff.subject })).rejects.toThrow(
      "DENIED",
    );
    await expect(f.link(id, staff.subject)).rejects.toThrow("DENIED");
    // Both rights, for another workplace.
    const beta = await f.member("beta", "ORG_ADMIN");
    await f.t.run(async (ctx) => {
      const membership = await ctx.db
        .query("memberships")
        .filter((q) => q.eq(q.field("userId"), beta.userId))
        .unique();
      await ctx.db.patch(membership!._id, { scopeMode: "WAREHOUSE_SCOPED" });
      await ctx.db.insert("membershipWarehouses", {
        orgId: f.world.orgA,
        membershipId: membership!._id,
        warehouseId: f.world.warehouses.bravoA,
      });
    });
    expect(refused(await f.begin(second, { by: beta.subject })).code).toBe(
      "NOT_FOUND",
    );
    expect(
      refused(await f.settle(id, { kind: "TAKEN_BACK" }, beta.subject)).code,
    ).toBe("NOT_FOUND");
    expect(await f.state(f.nok, beta.subject)).toBeUndefined();
  });

  it("refuses a second one that is open, a shared address, and people with an account or gone", async () => {
    const f = await fixture();
    const requestId = hrRequestId();
    const first = saved(await f.begin(f.nok, { requestId }));
    expect(await f.begin(f.nok, { requestId })).toMatchObject({
      written: true,
      replayed: true,
      documentId: first.documentId,
      email: "nok@example.com",
    });
    expect(refused(await f.begin()).code).toBe("INVITE_OPEN");
    const second = await f.employee("E002");
    expect(
      refused(await f.begin(second, { email: " NOK@example.com " })).code,
    ).toBe("INVITE_EMAIL_USED");
    expect(refused(await f.begin(second, { email: "nok@" })).code).toBe(
      "INVITE_EMAIL_INVALID",
    );
    const linked = await f.employee("E003", {
      userId: (await f.member("linked")).userId,
    });
    expect(refused(await f.begin(linked, { email: "a@b.co" })).code).toBe(
      "INVITE_HAS_ACCOUNT",
    );
    const gone = await f.employee("E004", { employmentEndDate: "2026-12-18" });
    expect(refused(await f.begin(gone, { email: "a@b.co" })).code).toBe(
      "INVITE_PERSON_LEFT",
    );
    // Somebody who starts next month may have the app ready.
    const soon = await f.employee("E005", {
      employmentStartDate: "2027-01-15",
    });
    saved(await f.begin(soon, { email: "soon@example.com" }));
  });

  it("shows it in the list, lets it run out, and sends a new one that alone counts", async () => {
    const f = await fixture();
    const list = async () =>
      ready(await f.call(HR_USER, setup.employeesPage, {})).page.find(
        (row) => row.id === f.nok,
      );
    expect(await list()).not.toHaveProperty("invited");
    const old = await f.invite();
    expect(await list()).toMatchObject({ invited: true });

    vi.advanceTimersByTime(31 * DAY);
    expect(await list()).not.toHaveProperty("invited");
    expect(await f.state()).toMatchObject({ state: "EXPIRED" });
    const next = saved(await f.begin()).documentId as string;
    await f.joins(old, { user: "user_wrong" });
    await untouched(f, "user_wrong");
    await f.joins(next);
    expect((await f.person())!.userId).toBe((await f.accountOf())!.id);
  });

  it("invites somebody hired again whose account is gone, and never replaces one in use", async () => {
    const f = await fixture();
    const old = await f.member("old");
    const back = await f.employee("E009", { userId: old.userId });
    const listed = async () =>
      ready(await f.call(HR_USER, setup.employeesPage, {})).page.find(
        (row) => row.id === back,
      );
    expect(await f.state(back)).toMatchObject({ state: "ACCOUNT" });
    expect(refused(await f.begin(back)).code).toBe("INVITE_HAS_ACCOUNT");
    await memberChanges(f.world).suspend(old.userId);
    expect(await f.state(back)).toMatchObject({ state: "NONE" });
    const id = await f.invite(back);
    expect(await listed()).toMatchObject({ invited: true });
    await f.joins(id);
    const account = (await f.accountOf())!;
    expect((await f.person(back))!.userId).toBe(account.id);
    expect(account.roles).toEqual(["HR_EMPLOYEE"]);
  });

  it("offers a new invitation when somebody who could not be linked has no account any more", async () => {
    const f = await fixture();
    const id = await f.invite();
    await f.t.run((ctx) =>
      ctx.db.patch(f.nok, { employmentEndDate: "2026-12-18" }),
    );
    await f.joins(id);
    await f.t.run((ctx) =>
      ctx.db.patch(f.nok, { employmentEndDate: undefined }),
    );
    expect(await f.state()).toMatchObject({ state: "UNLINKED" });
    await memberChanges(f.world).suspend((await f.accountOf())!.id);
    expect(await f.state()).toMatchObject({ state: "NONE" });
    saved(await f.begin());
  });

  it("forgets the address of an invitation some days after it is over", async () => {
    const f = await fixture();
    const nightly = () =>
      f.t.mutation(makeFunctionReference<"mutation">("hr/peopleJobs:runOrg"), {
        orgId: f.world.orgA,
        step: "INVITATIONS",
      });
    const failed = saved(await f.begin()).documentId as string;
    saved(await f.settle(failed, { kind: "FAILED", problem: "INVITE_LIMIT" }));
    const other = await f.employee("E002");
    const sent = saved(await f.begin(other, { email: "two@example.com" }))
      .documentId as string;
    const emails = async () => [
      (await f.row(failed))!.email,
      (await f.row(sent))!.email,
    ];
    vi.advanceTimersByTime(6 * DAY);
    await nightly();
    expect(await emails()).toEqual(["nok@example.com", "two@example.com"]);
    vi.advanceTimersByTime(DAY);
    await nightly();
    expect(await emails()).toEqual([undefined, "two@example.com"]);
    // The other ran out after thirty days, and stays for seven more.
    vi.advanceTimersByTime(29 * DAY);
    await nightly();
    expect((await emails())[1]).toBe("two@example.com");
    vi.advanceTimersByTime(DAY);
    await nightly();
    expect((await emails())[1]).toBeUndefined();
    expect(await f.state()).toMatchObject({ state: "FAILED" });
  });

  it("keeps why Clerk would not send it", async () => {
    const f = await fixture();
    const id = saved(await f.begin()).documentId as string;
    saved(await f.settle(id, { kind: "FAILED", problem: "INVITE_LIMIT" }));
    expect(await f.state()).toMatchObject({
      state: "FAILED",
      problem: "INVITE_LIMIT",
      email: "nok@example.com",
    });
    saved(await f.begin());
  });
});
