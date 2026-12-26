import { describe, it, expect, vi } from "vitest";
import { api as publicApi, internal } from "../../convex/_generated/api";
import { asAccessPage } from "../fixtures/access-page";
import {
  fixture,
  ADMIN,
  ADMIN_IN_B,
  MEMBER_B,
  LINE_A,
  LINE_B,
  api,
  success,
  keys,
  link,
  linked,
  param,
  NOW,
} from "./staff-line-fixture";

describe("Staff LINE access revocation", () => {
  it.each([true, false])(
    "keeps old confirmations invalid across membership removal and re-add (linked %s)",
    async (bound) => {
      const f = await fixture();
      const { nonce } = await link(f, LINE_A, MEMBER_B);
      const callback = () =>
        f.post([
          f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
        ]);
      if (bound) await callback();
      const membership = {
        clerkOrganizationId: "org_fixture_a",
        name: "Tenant A",
        clerkUserId: f.b.clerkUserId,
        displayName: "Fixture A2",
        clerkMembershipId: "orgmem_fixture_a2",
      };
      const removed = {
        type: "membership.delete" as const,
        eventId: "membership-removed",
        eventAt: NOW - 2,
        data: membership,
      };
      const mirror = internal.lib.identityMirrorConvex.applyClerkIdentityEvent;
      expect(await f.t.mutation(mirror, { event: removed })).toMatchObject({
        outcome: "APPLIED",
      });
      const fence = () =>
        f.t.run((ctx) => ctx.db.query("staffLineFences").unique());
      expect(await fence()).toMatchObject({
        membershipId: f.membershipB,
        generation: 1,
      });
      expect(
        await f.t.mutation(mirror, {
          event: {
            type: "membership.upsert",
            eventId: "membership-readded",
            eventAt: NOW - 1,
            data: {
              ...membership,
              clerkMembershipId: "orgmem_fixture_readded",
            },
          },
        }),
      ).toMatchObject({ outcome: "APPLIED" });
      expect(await f.t.mutation(mirror, { event: removed })).toMatchObject({
        outcome: "REPLAY",
      });
      expect((await fence())?.generation).toBe(1);
      await callback();
      expect((await f.bindings()).filter((b) => b.state === "active")).toEqual(
        [],
      );
    },
  );
  it.each(["chat", "assignment", "archive", "codes"])(
    "unlinks on losing the last topic via %s",
    async (change) => {
      const f = await fixture();
      const { nonce } = await link(f, LINE_A, MEMBER_B);
      await f.post([
        f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
      ]);
      const admin = asAccessPage(f.t.withIdentity(ADMIN));
      const roles = publicApi.authorization.roles;
      const roleId = f.auth.rolesA.get("CHAT")!;
      const assign = (roleIds: string[]) =>
        admin.mutation(roles.assignMemberRoles, {
          membershipId: f.membershipB,
          roleIds,
          requestId: "assign-" + roleIds.length,
        });
      await assign([roleId, f.auth.rolesA.get("HR_EMPLOYEE")!]);
      await assign([roleId]);
      expect(await f.bindings()).toMatchObject([{ state: "active" }]);
      const args = { requestId: "remove-final", roleId };
      if (change === "chat")
        await admin.mutation(roles.updateRoleChatLevels, {
          ...args,
          topic: "today",
          level: "off",
        });
      if (change === "codes")
        await admin.mutation(roles.updateRoleCells, {
          ...args,
          permissionCodes: [],
        });
      if (change === "assignment") await assign([]);
      if (change === "archive") await admin.mutation(roles.archiveRole, args);
      expect(await f.bindings()).toMatchObject([{ state: "revoked" }]);
    },
  );
  it("blocks old callbacks after last topic loss and restoration", async () => {
    const f = await fixture();
    const { nonce } = await link(f, LINE_A, MEMBER_B);
    for (const level of ["off", "ask"] as const)
      await f.t
        .withIdentity(ADMIN)
        .mutation(publicApi.authorization.roles.updateRoleChatLevels, {
          level,
          requestId: "set-level-" + level,
          roleId: f.auth.rolesA.get("CHAT")!,
          topic: "today",
        });
    await f.post([
      f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
    ]);
    expect(await f.bindings()).toEqual([]);
  });
  it("admin unlinks by binding and the next message offers a new link", async () => {
    const f = await fixture();
    await linked(f);
    const admin = f.t.withIdentity(ADMIN);
    const bindingId = (await f.bindings())[0]!._id;
    expect(await admin.query(api.linkedPeople, {})).toMatchObject({
      value: { people: [{ bindingId }] },
    });
    await admin.mutation(api.unlinkMember, { bindingId });
    expect(await f.bindings()).toMatchObject([{ state: "revoked" }]);
    await f.post([f.text(LINE_A)]);
    expect(f.lastLinkRef()).toHaveLength(22);
  });
  it.each([
    ["recent", 0, "LINE นี้ไม่ได้เชื่อมกับโยงกิจแล้ว"],
    [
      "older than retention",
      31 * 24 * 60 * 60 * 1000,
      "เชื่อมบัญชีโยงกิจของคุณ",
    ],
  ])(
    "after retention deleted the link attempts, an unlink that is %s gets the right card",
    async (_label, age, title) => {
      const f = await fixture();
      await linked(f);
      const bindingId = (await f.bindings())[0]!._id;
      await f.t.withIdentity(ADMIN).mutation(api.unlinkMember, { bindingId });
      await f.t.run(async (ctx) => {
        for (const row of await ctx.db.query("staffLineLinkAttempts").collect())
          await ctx.db.delete("staffLineLinkAttempts", row._id);
        await ctx.db.patch("staffLineBindings", bindingId, {
          revokedAt: Date.now() - age,
        });
      });
      await f.post([f.text(LINE_A)]);
      expect(JSON.stringify(f.line.replies.at(-1))).toContain(title);
    },
  );
  it("a single LINE account can serve two orgs, without accepting the other org's ref", async () => {
    const f = await fixture();
    await linked(f);
    const other = f.t.withIdentity(ADMIN_IN_B);
    await f.t.mutation(api.enableForOrganization, { orgId: f.world.orgB });
    f.line.bot = LINE_B;
    await other.action(api.connect, keys);
    await other.mutation(api.setEnabled, { enabled: true });
    const connection = success(await other.query(api.status, {})).value
      .connection!;
    const key = connection.webhookPath.split("/").at(-1)!;
    await f.post([f.text(LINE_A)], { key });
    const ref = f.lastLinkRef();
    expect(
      await f.t.withIdentity(ADMIN).mutation(api.confirmLink, { link: ref }),
    ).toMatchObject({ value: { ok: false } });
    const confirmed = success(
      success(await other.mutation(api.confirmLink, { link: ref })).value,
    );
    await f.post(
      [
        f.event("accountLink", LINE_A, {
          link: { result: "ok", nonce: param(confirmed.redirectUrl, "nonce") },
        }),
      ],
      { key },
    );
    expect((await f.bindings()).map((row) => row.orgId)).toEqual([
      f.world.orgA,
      f.world.orgB,
    ]);
    await other.mutation(api.unlink, {});
    expect((await f.bindings()).map((row) => row.state)).toEqual([
      "active",
      "revoked",
    ]);
  });
  it("keeps links on key rotation, requires confirmation and ends them on bot replacement", async () => {
    const f = await fixture();
    await linked(f);
    const admin = f.t.withIdentity(ADMIN);
    await admin.action(api.connect, { ...keys, accessToken: "new" });
    expect(await f.bindings()).toMatchObject([{ state: "active" }]);
    f.line.bot = LINE_B;
    await expect(admin.action(api.connect, keys)).rejects.toThrow(
      /CONFIRM_END_LINKS/,
    );
    expect(await f.bindings()).toMatchObject([{ state: "active" }]);
    await admin.action(api.connect, { ...keys, confirmEndLinks: true });
    expect(await f.bindings()).toMatchObject([{ state: "revoked" }]);
    expect(
      success(await admin.query(api.status, {})).value.connection?.enabled,
    ).toBe(false);
  });
  it("ignores a binding from a replaced bot while paginated release is still running", async () => {
    const f = await fixture();
    await linked(f);
    const oldConnectionId = f.connection._id;
    const admin = f.t.withIdentity(ADMIN);
    f.line.bot = LINE_B;
    await admin.action(api.connect, { ...keys, confirmEndLinks: true });
    await admin.mutation(api.setEnabled, { enabled: true });
    const newConnection = (await f.t.run((ctx) =>
      ctx.db.query("staffLineConnections").unique(),
    ))!;
    // Simulate a still-active binding from the old bot (beyond page 1 of release).
    const [revoked] = await f.bindings();
    await f.t.run((ctx) =>
      ctx.db.patch("staffLineBindings", revoked!._id, {
        state: "active",
        connectionId: oldConnectionId,
      }),
    );
    const beforeReplies = f.line.replies.length;
    await f.post([f.text(LINE_A, "hello there")], {
      key: newConnection.webhookKey,
    });
    const reply = JSON.stringify(f.line.replies.slice(beforeReplies).at(-1));
    expect(reply).toContain("Link your Yongkit account");
  });
  it("stays silent on block and accepts a later follow without changing the binding", async () => {
    const f = await fixture();
    await linked(f);
    const blocked = f.event("unfollow", LINE_A);
    await f.post([blocked, f.text(LINE_A)]);
    expect(await f.bindings()).toMatchObject([
      { state: "active", reachable: false },
    ]);
    await f.post([
      f.event("follow", LINE_A),
      { ...blocked, webhookEventId: "late" },
    ]);
    expect(await f.bindings()).toMatchObject([
      { state: "active", reachable: true },
    ]);
    expect(f.line.replies).toHaveLength(2);
  });
  it("starts Off, expires refs and nonces, and leaves rooms without a reply", async () => {
    const f = await fixture({ enabled: false });
    await f.post([f.text(LINE_A)]);
    expect(f.line.replies).toHaveLength(0);
    await f.t.withIdentity(ADMIN).mutation(api.setEnabled, { enabled: true });
    const roomId = "R" + "1".repeat(32);
    await f.post([f.event("join", null, { source: { type: "room", roomId } })]);
    expect(f.line.leaves).toEqual(["/v2/bot/room/" + roomId + "/leave"]);
    const { nonce, ref } = await link(f);
    vi.setSystemTime(Date.now() + 600001);
    expect(
      await f.t.withIdentity(ADMIN).query(api.context, { link: ref }),
    ).toMatchObject({ value: { link: { ok: false } } });
    await f.post([
      f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
    ]);
    expect(await f.bindings()).toEqual([]);
  });
  it("refuses every public entry and pending delivery with entitlement off", async () => {
    const f = await fixture();
    await linked(f);
    const bindingId = (await f.bindings())[0]!._id;
    await f.deliver([f.text(LINE_B)]);
    await f.t.mutation(api.disableForOrganization, { orgId: f.world.orgA });
    const admin = f.t.withIdentity(ADMIN);
    for (const result of [
      await admin.query(api.context, {}),
      await admin.mutation(api.confirmLink, { link: "bad" }),
      await admin.mutation(api.unlink, {}),
      await admin.query(api.status, {}),
      await admin.query(api.linkedPeople, {}),
      await admin.mutation(api.unlinkMember, { bindingId }),
      await admin.mutation(api.disconnect, {}),
      await admin.mutation(api.setEnabled, { enabled: true }),
      await admin.action(api.connect, keys),
      await admin.action(api.remove, {}),
    ])
      expect(result.ok).toBe(false);
    expect(await f.post([f.text(LINE_B)])).toBe(404);
    expect(f.line.linkTokens).toBe(1);
  });
});
