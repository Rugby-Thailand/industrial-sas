import { describe, expect, it, vi } from "vitest";

import { api as publicApi, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  CHAT_LIMITS,
  recentChatMessages,
  recordChatMessage,
} from "../../convex/lib/chatMessages";
import { MEMBER_DIRECTORY_MAX } from "../../convex/lib/memberDirectory";
import {
  BINDING_BATCH,
  tenantWriter,
} from "../../convex/lib/staffLineBindings";
import { CHAT_RETENTION_MS } from "../../convex/model/chat/retention";
import {
  ADMIN,
  LINE_A,
  LINE_B,
  MEMBER_B,
  NOW,
  api,
  fixture,
  keys,
  link,
  linked,
  success,
  type Fixture,
} from "./staff-line-fixture";

const DAY = 24 * 60 * 60 * 1000;
const retention = internal.chat.retention;

const messages = (f: Fixture) =>
  f.t.run((ctx) => ctx.db.query("chatMessages").collect());

/** Store texts through the real helper, one per timestamp. */
const record = (
  f: Fixture,
  bindingId: Id<"staffLineBindings">,
  times: number[],
  text = "secret text",
) =>
  f.t.run(async (ctx) => {
    const tdb = tenantWriter(ctx.db, f.world.orgA);
    for (const now of times)
      await recordChatMessage(tdb, { bindingId, direction: "in", text, now });
  });

/** Many rows at once, bypassing the helper, for the batching tests. */
const bulk = (
  f: Fixture,
  bindingId: Id<"staffLineBindings">,
  n: number,
  at: number,
) =>
  f.t.run(async (ctx) => {
    const binding = (await ctx.db.get("staffLineBindings", bindingId))!;
    for (let i = 0; i < n; i++)
      await ctx.db.insert("chatMessages", {
        orgId: binding.orgId,
        bindingId,
        membershipId: binding.membershipId,
        lineUserId: binding.lineUserId,
        direction: i % 2 ? "out" : "in",
        text: `message ${i}`,
        createdAt: at + i,
      });
  });

const drainAll = (f: Fixture) =>
  f.t.finishAllScheduledFunctions(vi.runAllTimers);

/** Link member B (Chat role only) to LINE_A through the real flow. */
async function linkMemberB(f: Fixture) {
  const { nonce } = await link(f, LINE_A, MEMBER_B);
  await f.post([
    f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
  ]);
  return (await f.bindings()).find((row) => row.state === "active")!;
}

/** A second, unrelated linked member (admin A on LINE_B). */
const bystander = (f: Fixture) =>
  f.t.run(async (ctx) => {
    const member = (await ctx.db.get("memberships", f.membershipA))!;
    return ctx.db.insert("staffLineBindings", {
      orgId: f.world.orgA,
      connectionId: f.connection._id,
      lineUserId: LINE_B,
      membershipId: f.membershipA,
      userId: member.userId,
      generation: 0,
      state: "active",
      reachable: true,
      reachabilityAt: 0,
      linkedAt: Date.now(),
    });
  });

describe("chat messages", () => {
  it("stores text only for an active binding and reads one binding's recent window", async () => {
    const f = await fixture();
    const binding = await linkMemberB(f);
    const other = await bystander(f);
    const now = Date.now();
    await record(f, binding._id, [now - 20 * 60_000, now - 5 * 60_000, now]);
    await record(f, other, [now - 60_000], "someone else");
    const recent = await f.t.run((ctx) =>
      recentChatMessages(
        tenantWriter(ctx.db, f.world.orgA),
        binding._id,
        now - 10 * 60_000,
      ),
    );
    expect(recent.map((row) => row.createdAt)).toEqual([now - 5 * 60_000, now]);
    expect(recent[0]).toEqual({
      direction: "in",
      text: "secret text",
      agent: undefined,
      topic: undefined,
      createdAt: now - 5 * 60_000,
    });

    await f.t.withIdentity(MEMBER_B).mutation(api.unlink, {});
    const refused = await f.t.run((ctx) =>
      recordChatMessage(tenantWriter(ctx.db, f.world.orgA), {
        bindingId: binding._id,
        direction: "out",
        text: "late reply",
      }),
    );
    expect(refused).toBeNull();
    await drainAll(f);
    expect((await messages(f)).map((row) => row.text)).toEqual([
      "someone else",
    ]);
  });

  it("caps stored text at LINE's limit", async () => {
    const f = await fixture();
    const binding = await linkMemberB(f);
    await record(
      f,
      binding._id,
      [Date.now()],
      "x".repeat(CHAT_LIMITS.textMax + 10),
    );
    expect((await messages(f))[0]!.text).toHaveLength(CHAT_LIMITS.textMax);
  });
});

describe("daily retention", () => {
  it("deletes text older than 30 days and keeps the boundary and newer", async () => {
    const f = await fixture();
    const binding = await linkMemberB(f);
    const now = Date.now();
    const cutoff = now - CHAT_RETENTION_MS;
    await record(f, binding._id, [
      cutoff - 1,
      cutoff,
      cutoff + 1,
      now - DAY,
      now,
    ]);
    await f.t.mutation(retention.dispatch, {});
    await drainAll(f);
    expect((await messages(f)).map((row) => row.createdAt)).toEqual([
      cutoff,
      cutoff + 1,
      now - DAY,
      now,
    ]);
  });

  it("never deletes newer than 30 days whatever cutoff it is given", async () => {
    const f = await fixture();
    const binding = await linkMemberB(f);
    await record(f, binding._id, [Date.now() - DAY]);
    await f.t.mutation(retention.runOrg, {
      orgId: f.world.orgA,
      cutoff: Date.now(),
      sweepMembers: false,
    });
    expect(await messages(f)).toHaveLength(1);
  });

  it("deletes in bounded batches that reschedule themselves", async () => {
    const f = await fixture();
    const binding = await linkMemberB(f);
    const old = Date.now() - CHAT_RETENTION_MS - 10 * DAY;
    await bulk(f, binding._id, CHAT_LIMITS.batch * 2 + 50, old);
    await record(f, binding._id, [Date.now()]);
    const cutoff = Date.now() - CHAT_RETENTION_MS;
    await f.t.mutation(retention.runOrg, {
      orgId: f.world.orgA,
      cutoff,
      sweepMembers: false,
    });
    expect(await messages(f)).toHaveLength(CHAT_LIMITS.batch + 51);
    await drainAll(f);
    expect(await messages(f)).toHaveLength(1);
  });

  it("prunes Staff LINE events and work older than 30 days", async () => {
    const f = await fixture();
    await linked(f);
    const old = Date.now() - CHAT_RETENTION_MS - 1;
    const [events, work] = await f.t.run(async (ctx) => [
      await ctx.db.query("staffLineEvents").collect(),
      await ctx.db.query("staffLineWork").collect(),
    ]);
    expect(events.length).toBeGreaterThan(1);
    expect(work.length).toBeGreaterThan(1);
    await f.t.run(async (ctx) => {
      await ctx.db.patch("staffLineEvents", events[0]!._id, {
        receivedAt: old,
      });
      await ctx.db.patch("staffLineWork", work[0]!._id, { receivedAt: old });
    });
    await f.t.mutation(retention.dispatch, {});
    await drainAll(f);
    const [eventsAfter, workAfter] = await f.t.run(async (ctx) => [
      await ctx.db.query("staffLineEvents").collect(),
      await ctx.db.query("staffLineWork").collect(),
    ]);
    expect(eventsAfter.map((row) => row._id)).toEqual(
      events.slice(1).map((row) => row._id),
    );
    expect(workAfter.map((row) => row._id)).toEqual(
      work.slice(1).map((row) => row._id),
    );
  });

  it("runs for an organization whose entitlement was turned off", async () => {
    const f = await fixture();
    const binding = await linkMemberB(f);
    await record(f, binding._id, [Date.now() - CHAT_RETENTION_MS - 1]);
    await f.t.mutation(api.disableForOrganization, { orgId: f.world.orgA });
    await f.t.mutation(retention.dispatch, {});
    await drainAll(f);
    expect(await messages(f)).toEqual([]);
  });
});

describe("text deleted at unlink", () => {
  const membership = (f: Fixture) => ({
    clerkOrganizationId: "org_fixture_a",
    name: "Tenant A",
    clerkUserId: f.b.clerkUserId,
    displayName: "Fixture A2",
    clerkMembershipId: "orgmem_fixture_a2",
  });
  const paths: Record<
    string,
    (f: Fixture, bindingId: Id<"staffLineBindings">) => Promise<unknown>
  > = {
    self: (f) => f.t.withIdentity(MEMBER_B).mutation(api.unlink, {}),
    admin: (f, bindingId) =>
      f.t.withIdentity(ADMIN).mutation(api.unlinkMember, { bindingId }),
    "no chat topics": (f) =>
      f.t
        .withIdentity(ADMIN)
        .mutation(publicApi.authorization.roles.updateRoleChatLevels, {
          requestId: "chat-off",
          roleId: f.auth.rolesA.get("CHAT")!,
          topic: "today",
          level: "off",
        }),
    "membership revoked": (f) =>
      f.t.mutation(internal.lib.identityMirrorConvex.applyClerkIdentityEvent, {
        event: {
          type: "membership.delete",
          eventId: "membership-removed",
          eventAt: NOW - 1,
          data: membership(f),
        },
      }),
    "membership ended by date": async (f) => {
      await f.t.run((ctx) =>
        ctx.db.patch("memberships", f.membershipB, {
          effectiveTo: Date.now() - 1,
        }),
      );
      await f.t.mutation(retention.dispatch, {});
    },
  };

  it.each(Object.keys(paths))(
    "deletes only that member's text: %s",
    async (path) => {
      const f = await fixture();
      const binding = await linkMemberB(f);
      const other = await bystander(f);
      await record(f, binding._id, [Date.now() - DAY, Date.now()]);
      await record(f, other, [Date.now()], "keep me");
      await paths[path]!(f, binding._id);
      await drainAll(f);
      const after = await f.bindings();
      expect(after.find((row) => row._id === binding._id)).toMatchObject({
        state: "revoked",
      });
      expect((await messages(f)).map((row) => row.text)).toEqual(["keep me"]);
      expect(after.some((row) => row.chatPurgePending)).toBe(false);
    },
  );

  it.each(["key replacement with a different bot", "account removed"])(
    "deletes everyone's text: %s",
    async (path) => {
      const f = await fixture();
      const binding = await linkMemberB(f);
      const other = await bystander(f);
      await record(f, binding._id, [Date.now()]);
      await record(f, other, [Date.now()]);
      const admin = f.t.withIdentity(ADMIN);
      if (path === "account removed") await admin.action(api.remove, {});
      else {
        f.line.bot = LINE_B;
        await admin.action(api.connect, { ...keys, confirmEndLinks: true });
      }
      await drainAll(f);
      expect(await messages(f)).toEqual([]);
    },
  );

  it("deletes a long history in bounded runs after the unlink commits", async () => {
    const f = await fixture();
    const binding = await linkMemberB(f);
    await bulk(f, binding._id, CHAT_LIMITS.batch * 2 + 50, Date.now() - DAY);
    await f.t.withIdentity(ADMIN).mutation(api.unlinkMember, {
      bindingId: binding._id,
    });
    const flagged = await f.t.run((ctx) =>
      ctx.db.get("staffLineBindings", binding._id),
    );
    expect(flagged?.chatPurgePending).toBe(true);
    await f.t.mutation(retention.purgeUnlinked, { orgId: f.world.orgA });
    expect(await messages(f)).toHaveLength(CHAT_LIMITS.batch + 50);
    await drainAll(f);
    expect(await messages(f)).toEqual([]);
    expect(
      (await f.t.run((ctx) => ctx.db.get("staffLineBindings", binding._id)))
        ?.chatPurgePending,
    ).toBeUndefined();
  });

  it("the daily job finishes a purge that no scheduler started", async () => {
    const f = await fixture();
    const binding = await linkMemberB(f);
    await record(f, binding._id, [Date.now()]);
    await f.t.run((ctx) =>
      ctx.db.patch("staffLineBindings", binding._id, {
        state: "revoked",
        chatPurgePending: true,
      }),
    );
    await f.t.mutation(retention.dispatch, {});
    await drainAll(f);
    expect(await messages(f)).toEqual([]);
  });
});

const lineUser = (n: number) => `U${n.toString(16).padStart(32, "0")}`;
const MANY = MEMBER_DIRECTORY_MAX + 1;

/** `n` linked people on member B, inserted in one transaction. */
const seedBindings = (
  f: Fixture,
  n: number,
  connectionId = f.connection._id,
  from = 0x100,
) =>
  f.t.run(async (ctx) => {
    for (let i = 0; i < n; i++)
      await ctx.db.insert("staffLineBindings", {
        orgId: f.world.orgA,
        connectionId,
        lineUserId: lineUser(from + i),
        membershipId: f.membershipB,
        userId: f.b.userId,
        generation: 0,
        state: "active",
        reachable: true,
        reachabilityAt: 0,
        linkedAt: Date.now(),
      });
  });
const active = async (f: Fixture) =>
  (await f.bindings()).filter((row) => row.state === "active");

describe(`more than ${MEMBER_DIRECTORY_MAX} linked people`, () => {
  it("the daily job unlinks ended memberships a page at a time", async () => {
    const f = await fixture();
    await seedBindings(f, MANY);
    const kept = await bystander(f);
    await f.t.run((ctx) =>
      ctx.db.patch("memberships", f.membershipB, {
        effectiveTo: Date.now() - 1,
      }),
    );
    await f.t.mutation(retention.runOrg, {
      orgId: f.world.orgA,
      cutoff: Date.now() - CHAT_RETENTION_MS,
      sweepMembers: true,
    });
    expect(await active(f)).toHaveLength(MANY + 1 - BINDING_BATCH);
    await drainAll(f);
    const after = await f.bindings();
    expect((await active(f)).map((row) => row._id)).toEqual([kept]);
    expect(
      after.filter((row) => row.revokedReason === "MEMBERSHIP_ENDED"),
    ).toHaveLength(MANY);
  });

  it("removing the account unlinks everyone after the first page", async () => {
    const f = await fixture();
    await seedBindings(f, MANY);
    await f.t.withIdentity(ADMIN).action(api.remove, {});
    expect(await active(f)).toHaveLength(MANY - BINDING_BATCH);
    await drainAll(f);
    expect(await active(f)).toEqual([]);
    expect(
      (await f.bindings()).every(
        (row) => row.revokedReason === "ACCOUNT_REMOVED",
      ),
    ).toBe(true);
  });

  it("replacing the bot keeps people who link to the new bot meanwhile", async () => {
    const f = await fixture();
    await seedBindings(f, MANY);
    f.line.bot = LINE_B;
    await f.t
      .withIdentity(ADMIN)
      .action(api.connect, { ...keys, confirmEndLinks: true });
    const next = await f.t.run(
      async (ctx) => (await ctx.db.query("staffLineConnections").collect())[0]!,
    );
    expect(next._id).not.toBe(f.connection._id);
    await seedBindings(f, 2, next._id, 0x900);
    await drainAll(f);
    expect(
      (await active(f)).map((row) => [row.connectionId, row.lineUserId]),
    ).toEqual([
      [next._id, lineUser(0x900)],
      [next._id, lineUser(0x901)],
    ]);
  });
});

describe("link attempts and reachability", () => {
  it("deletes link attempts after 30 days and reachability rows of a bot that is gone", async () => {
    const f = await fixture();
    await linked(f);
    const attempts = await f.t.run((ctx) =>
      ctx.db.query("staffLineLinkAttempts").collect(),
    );
    expect(attempts.length).toBeGreaterThan(0);
    const reachability = await f.t.run(async (ctx) => {
      // A connection that existed before the current one.
      const { _id, _creationTime, ...fields } = f.connection;
      const gone = await ctx.db.insert("staffLineConnections", {
        ...fields,
        botUserId: LINE_B,
      });
      await ctx.db.delete("staffLineConnections", gone);
      const row = (connectionId: typeof gone, lineUserId: string) =>
        ctx.db.insert("staffLineReachability", {
          orgId: f.world.orgA,
          connectionId,
          lineUserId,
          reachable: false,
          timestamp: Date.now(),
        });
      await ctx.db.patch("staffLineLinkAttempts", attempts[0]!._id, {
        createdAt: Date.now() - CHAT_RETENTION_MS - 1,
      });
      return {
        current: await row(f.connection._id, LINE_B),
        gone: [await row(gone, LINE_A), await row(gone, LINE_B)],
      };
    });
    await f.t.mutation(retention.dispatch, {});
    await drainAll(f);
    const [attemptsAfter, reachabilityAfter] = await f.t.run(async (ctx) => [
      await ctx.db.query("staffLineLinkAttempts").collect(),
      await ctx.db.query("staffLineReachability").collect(),
    ]);
    expect(attemptsAfter.map((row) => row._id)).toEqual(
      attempts.slice(1).map((row) => row._id),
    );
    expect(reachabilityAfter.map((row) => row._id)).toEqual([
      reachability.current,
    ]);
  });
});

describe("reply count", () => {
  const status = (f: Fixture) =>
    f.t
      .withIdentity(ADMIN)
      .query(api.status, {})
      .then((result) => success(result).value);
  const sticker = (f: Fixture) =>
    f.event("message", LINE_A, {
      message: { id: "s1", type: "sticker", packageId: "1", stickerId: "1" },
    });

  it("counts replies LINE accepted, per Bangkok month", async () => {
    const f = await fixture();
    expect((await status(f)).replies).toBeNull();
    await linked(f);
    // The link card and the Linked greeting.
    expect(f.line.replies).toHaveLength(2);
    expect((await status(f)).replies).toEqual({ month: "2026-11", count: 2 });

    f.line.replyStatus.push(400);
    await f.post([sticker(f)]);
    expect(f.line.replies).toHaveLength(3);
    expect((await status(f)).replies).toEqual({ month: "2026-11", count: 2 });

    // 00:00 on 1 December in Bangkok is 17:00 UTC on 30 November.
    vi.setSystemTime(Date.UTC(2026, 10, 30, 17));
    await f.post([sticker(f)]);
    expect(f.line.replies).toHaveLength(4);
    expect((await status(f)).replies).toEqual({ month: "2026-12", count: 1 });
    const rows = await f.t.run((ctx) =>
      ctx.db.query("staffLineReplyCounts").collect(),
    );
    expect(rows.map(({ month, count }) => ({ month, count }))).toEqual([
      { month: "2026-11", count: 2 },
      { month: "2026-12", count: 1 },
    ]);
  });

  it("starts again for a different bot and is hidden from members without Staff LINE Read", async () => {
    const f = await fixture();
    await linked(f);
    f.line.bot = LINE_B;
    await f.t
      .withIdentity(ADMIN)
      .action(api.connect, { ...keys, confirmEndLinks: true });
    expect((await status(f)).replies).toBeNull();
    const denied = await f.t.withIdentity(MEMBER_B).query(api.status, {});
    expect(denied.ok).toBe(false);
  });
});
