import { describe, it, expect } from "vitest";
import { api as publicApi, internal } from "../../convex/_generated/api";
import {
  encryptLineCredential,
  decryptLineCredential,
} from "../../convex/customerLine/transportCrypto";
import { normalizeStaffEvent } from "../../convex/staffLine/webhook";
import {
  fixture,
  setup,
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
  uris,
  param,
  BOT,
} from "./staff-line-fixture";
describe("Staff LINE first-time linking", () => {
  it("first-time sender with no binding gets a link card, confirms, receives ok with replyToken and gets linked reply", async () => {
    const f = await fixture();
    const { ref, redirectUrl, nonce } = await link(f);
    const unbound = JSON.stringify(f.line.replies[0]);
    expect(unbound).toContain("เชื่อมบัญชีโยงกิจของคุณ");
    // The lock screen shows only the fixed preview text (7.2).
    expect(f.line.replies[0]!.messages).toMatchObject([
      { type: "flex", altText: "โยงกิจ: ข้อความใหม่" },
    ]);
    expect(unbound).not.toContain("สวัสดี");
    expect(f.line.replies[0]!.replyToken).toBe("reply1");

    const preview = await f.t
      .withIdentity(ADMIN)
      .query(api.context, { link: ref });
    expect(success(preview).value).toMatchObject({
      available: true,
      status: "linking",
      basicId: "@staff",
      link: {
        ok: true,

        organizationName: "Tenant A",
        replacesOther: false,
      },
    });
    const redirect = new URL(redirectUrl);
    expect(redirect.origin + redirect.pathname).toBe(
      "https://access.line.me/dialog/bot/accountLink",
    );
    expect(redirect.searchParams.get("linkToken")).toBe("LinkHandle123");

    expect(uris(f.line.replies[0]!)).toHaveLength(1);
    expect(await f.bindings()).toEqual([]);
    expect(JSON.stringify(await f.work())).not.toContain("สวัสดี");
    expect(
      JSON.stringify(
        await f.t.run((ctx) => ctx.db.query("staffLineLinkAttempts").collect()),
      ),
    ).not.toMatch(new RegExp(ref + "|" + nonce));
    expect(
      await f.t
        .withIdentity(ADMIN)
        .mutation(api.confirmLink, { link: ref, replace: false }),
    ).toMatchObject({ value: { ok: false } });
    await f.post([
      f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
    ]);
    expect(JSON.stringify(f.line.replies.at(-1))).toContain("เชื่อมแล้ว");
    expect(await f.bindings()).toHaveLength(1);
    await f.post([
      f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
    ]);
    expect(f.line.replies).toHaveLength(2);
    expect((await f.work()).every((row) => row.state === "accepted")).toBe(
      true,
    );
  });

  it("ok without replyToken links and sends nothing", async () => {
    const f = await fixture();
    const { nonce } = await link(f);
    const sent = f.line.replies.length;
    const ok = f.event("accountLink", LINE_A, {
      link: { result: "ok", nonce },
    });
    delete (ok as Record<string, unknown>).replyToken;
    await f.post([ok]);
    expect(f.line.replies).toHaveLength(sent);
    const status = await f.t.withIdentity(ADMIN).query(api.context, {});
    expect(success(status).value.status).toBe("linked");
  });

  it("failed event without source or replyToken marks the confirmed attempt failed and sends nothing", async () => {
    const f = await fixture();
    const { nonce } = await link(f);
    const sent = f.line.replies.length;
    const failed = f.event("accountLink", null, {
      link: { result: "failed", nonce },
    });
    delete (failed as Record<string, unknown>).replyToken;
    await f.post([failed]);
    expect(f.line.replies).toHaveLength(sent);
    const status = await f.t.withIdentity(ADMIN).query(api.context, {});
    expect(success(status).value.status).toBe("failed");
  });

  it("an ok with the right nonce from a different LINE sender links nothing", async () => {
    const f = await fixture();
    const { nonce } = await link(f);
    await f.post([
      f.event("accountLink", LINE_B, { link: { result: "ok", nonce } }),
    ]);
    expect(
      await f.t.run((ctx) => ctx.db.query("staffLineBindings").collect()),
    ).toEqual([]);
  });

  it("a link opened by another member or after a newer tap shows the neutral page", async () => {
    const f = await fixture();
    const { ref } = await link(f);
    // B cannot take over a link A already confirmed.
    const forwarded = await f.t
      .withIdentity(MEMBER_B)
      .query(api.context, { link: ref });
    expect(success(forwarded).value.link).toEqual({ ok: false });
    await f.post([f.text(LINE_A, "เมนู")]);
    const superseded = await f.t
      .withIdentity(ADMIN)
      .query(api.context, { link: ref });
    expect(success(superseded).value.link).toEqual({ ok: false });
  });

  it("unlink between confirm and webhook moves the fence and links nothing", async () => {
    const f = await fixture();
    await linked(f);
    // Re-link with a replacement LINE account, then unlink before LINE calls back.
    await f.post([f.text(LINE_B, "สวัสดี")]);
    const ref = param(uris(f.line.replies.at(-1)!)[0]!, "ref");
    const refused = await f.t
      .withIdentity(ADMIN)
      .mutation(api.confirmLink, { link: ref, replace: false });
    expect(success(refused).value).toEqual({
      ok: false,
      code: "LINKED_ELSEWHERE",
    });
    const seen = await f.t
      .withIdentity(ADMIN)
      .query(api.context, { link: ref });
    const confirmed = await f.t.withIdentity(ADMIN).mutation(api.confirmLink, {
      link: ref,
      replace: true,
      replacementRef: success(success(seen).value.link!).replacementRef!,
    });
    expect(success(confirmed).value.ok).toBe(true);
    await f.t.withIdentity(ADMIN).mutation(api.unlink, {});
    await f.post([
      f.event("accountLink", LINE_B, {
        link: {
          result: "ok",
          nonce: param(success(success(confirmed).value).redirectUrl, "nonce"),
        },
      }),
    ]);
    const active = await f.t.run(async (ctx) =>
      (await ctx.db.query("staffLineBindings").collect()).filter(
        (row) => row.state === "active",
      ),
    );
    expect(active).toEqual([]);
  });
});

describe("Staff LINE webhook", () => {
  it("rejects bad signatures and other destinations, leaves groups and replies once to a redelivery", async () => {
    const f = await fixture();
    const forged = f.text(LINE_A, "เมนู");
    expect(await f.post([forged], { signature: "A".repeat(43) + "=" })).toBe(
      401,
    );
    expect(await f.post([forged], { destination: LINE_B })).toBe(401);
    const group = {
      ...f.text(LINE_A, "เมนู"),
      source: { type: "group", groupId: `C${"3".repeat(32)}`, userId: LINE_A },
    };
    expect(await f.post([group])).toBe(200);
    expect(f.line.replies).toHaveLength(0);
    expect(f.line.leaves).toEqual([
      "/v2/bot/group/" + group.source.groupId + "/leave",
    ]);
    // The same signed event delivered twice in one reply window.
    const message = f.text(LINE_A, "เมนู");
    expect(await f.post([message, message])).toBe(200);
    expect(await f.post([message])).toBe(200);
    expect(f.line.replies).toHaveLength(1);
  });

  it("stays silent while the organization flag is off", async () => {
    const f = await fixture();
    await linked(f);
    await f.t.withIdentity(ADMIN).mutation(api.setEnabled, { enabled: false });
    await f.post([f.postback(LINE_A, "hr:LEAVE"), f.text(LINE_B, "ลา")]);
    expect(f.line.replies).toHaveLength(2);
  });
  it("answers in the person's language unless the text is Thai or plain English", async () => {
    const f = await fixture();
    await linked(f);
    await f.bindDirectly(LINE_B, f.membershipB);
    await f.t.run(async (ctx) => {
      await ctx.db.patch("users", f.world.userA, { preferredLocale: "th" });
      await ctx.db.patch("users", f.b.userId, { preferredLocale: "en" });
    });
    const unbound = `U${"3".repeat(32)}`;
    const cases = [
      [f.text(LINE_A, "SKU-123"), "th"],
      [f.text(LINE_A, "ok"), "th"],
      [f.text(LINE_A, "where is my order"), "en"],
      [f.postback(LINE_A, "ask=today.attention"), "th"],
      [f.text(LINE_B, "สต็อกเหลือเท่าไหร่"), "th"],
      [f.text(LINE_B, "SKU-123"), "en"],
      [f.text(LINE_B, "where is my order"), "en"],
      [f.postback(LINE_B, "ask=today.attention"), "en"],
    ] as const;
    await f.post(cases.map(([event]) => event));
    // No profile language, linked or not; a newer unbound message cancels
    // an older reply, so each goes alone.
    await f.t.run((ctx) =>
      ctx.db.patch("users", f.world.userA, { preferredLocale: undefined }),
    );
    const later = [];
    for (const [lineUserId, text, language] of [
      [LINE_A, "SKU-123", "th"],
      [unbound, "SKU-123", "th"],
      [unbound, "where is my order", "en"],
    ] as const) {
      const event = f.text(lineUserId, text);
      await f.post([event]);
      later.push([event, language] as const);
    }

    const work = await f.work();
    for (const [event, language] of [...cases, ...later]) {
      const label = JSON.stringify(event);
      expect(
        work.find((row) => row.eventId === event.webhookEventId)?.language,
        label,
      ).toBe(language);
      const reply = f.line.replies.find(
        (sent) => sent.replyToken === event.replyToken,
      );
      const sender = (reply?.messages[0] as { sender?: { name: string } })
        ?.sender?.name;
      expect(sender, label).toMatch(language === "th" ? /โยงกิจ/ : /Yongkit/);
    }
  });
  it("returns 503 so LINE redelivers when a reconnect raced the delivery", async () => {
    const f = await fixture();
    const connection = await f.t.run(
      async (ctx) => (await ctx.db.query("staffLineConnections").collect())[0]!,
    );
    const accepted = await f.t.mutation(
      internal.staffLine.events.acceptEvents,
      {
        connectionId: connection._id,
        revision: connection.revision - 1,
        destination: BOT,
        events: [],
      },
    );
    expect(accepted.status).toBe("stale");
  });
});

describe("Staff LINE reply transport", () => {
  it("worker paused after lease and revoked before authorizeDispatch sends nothing", async () => {
    const f = await fixture();
    const { nonce } = await link(f);
    const sent = f.line.replies.length;
    await f.deliver([
      f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
    ]);
    const queued = (await f.work()).find((row) => row.state === "queued")!;
    const ref = { orgId: f.world.orgA, workId: queued._id };
    const claim = await f.t.mutation(api.claimWork, ref);
    expect(claim.ok).toBe(true);
    await f.t.mutation(api.prepareWork, {
      ...ref,
      leaseId: success(claim).leaseId,
    });
    await f.t.withIdentity(ADMIN).mutation(api.unlink, {});
    const authorized = await f.t.mutation(api.authorizeDispatch, {
      ...ref,
      leaseId: success(claim).leaseId,
    });
    expect(authorized).toEqual({ ok: false });
    await f.drain();
    expect(f.line.replies).toHaveLength(sent);
    const row = (await f.work()).find((item) => item._id === queued._id)!;
    expect(row.state).toBe("cancelled");
    expect(row.replyHandle).toBeUndefined();
  });
  it("a crash after authorizeDispatch resumes after the lease with the same reply handle", async () => {
    const f = await fixture();
    await f.deliver([f.text(LINE_A)]);
    const [queued] = await f.work();
    const ref = { orgId: f.world.orgA, workId: queued!._id };
    const claim = await f.t.mutation(api.claimWork, ref);
    await f.t.mutation(api.prepareWork, {
      ...ref,
      leaseId: success(claim).leaseId,
      linkHandle: "LinkHandle123",
    });
    const first = await f.t.mutation(api.authorizeDispatch, {
      ...ref,
      leaseId: success(claim).leaseId,
    });
    expect(first.ok).toBe(true);
    // The worker dies here; the scheduled run at 0 finds the lease held.
    await f.drain();
    expect(f.line.replies).toHaveLength(1);
    expect(f.line.replies[0]!.replyToken).toBe(success(first).replyHandle);
    const [row] = await f.work();
    expect(row).toMatchObject({ state: "accepted", attempts: 2 });
  });

  it("an invalid reply token on the first attempt ends expired", async () => {
    const f = await fixture();
    f.line.replyStatus.push(400);
    await f.post([f.text(LINE_A, "เมนู")]);
    expect((await f.work()).map((row) => row.state)).toEqual(["expired"]);
  });

  it("retries 5xx with the same handle and body and ends uncertain after the last ambiguous attempt", async () => {
    const f = await fixture();
    f.line.replyStatus.push(500, 500, 500);
    await f.post([f.text(LINE_A, "เมนู")]);
    expect(f.line.replies).toHaveLength(3);
    expect(
      new Set(f.line.replies.map((reply) => JSON.stringify(reply))).size,
    ).toBe(1);
    expect((await f.work()).map((row) => row.state)).toEqual(["uncertain"]);
  });

  it("a definite refusal after an ambiguous attempt is uncertain, not expired", async () => {
    const f = await fixture();
    f.line.replyStatus.push(500, 400);
    await f.post([f.text(LINE_A, "เมนู")]);
    expect((await f.work()).map((row) => row.state)).toEqual(["uncertain"]);
  });
});

describe("Staff LINE OA provisioning", () => {
  it("stores and claims nothing when LINE cannot verify the bot", async () => {
    const { world, line } = await setup();
    line.botInfo = false;
    await expect(
      world.t.withIdentity(ADMIN).action(api.connect, keys),
    ).rejects.toThrow(/LINE_BOT_VERIFICATION_FAILED/);
    const rows = await world.t.run(async (ctx) => ({
      claims: await ctx.db.query("staffLineRoutes").collect(),
      connections: await ctx.db.query("staffLineConnections").collect(),
    }));
    expect(rows).toEqual({ claims: [], connections: [] });
  });

  it("lets the platform operator connect its own bot without an org admin", async () => {
    const { world } = await setup();
    const connect = (orgId: typeof world.orgA) =>
      world.t.action(internal.staffLine.transport.connectForOrganization, {
        orgId,
        operatorUserId: world.userA,
        ...keys,
      });
    expect(await connect(world.orgA)).toEqual({ ok: true });
    const [connection] = await world.t.run((ctx) =>
      ctx.db.query("staffLineConnections").collect(),
    );
    expect(connection).toMatchObject({
      orgId: world.orgA,
      updatedByUserId: world.userA,
      enabled: false,
      state: "active",
    });
    // Staff LINE is off for the other organization: nothing is claimed.
    expect(await connect(world.orgB)).toEqual({
      ok: false,
      code: "FORBIDDEN",
    });
  });

  it("refuses employees and a bot already used by Customer LINE", async () => {
    const { world } = await setup();
    const denied = await world.t
      .withIdentity(MEMBER_B)
      .action(api.connect, keys);
    expect(denied.ok).toBe(false);

    const { world: other } = await setup();
    await other.t.run(async (ctx) => {
      const connectionId = await ctx.db.insert("customerLineConnections", {
        orgId: other.orgB,
        botUserId: BOT,
        basicId: "@shop",
        name: "Shop",
        state: "disconnected",
        primary: true,
        webhookKey: "a84c0023-05dd-4ee8-ae71-10643dab62fb",
        revision: 1,
        identityVerifiedAt: 0,
        updatedAt: 0,
        updatedByUserId: other.userA,
      });
      await ctx.db.insert("customerLineRoutes", {
        webhookKey: "a84c0023-05dd-4ee8-ae71-10643dab62fb",
        botUserId: BOT,
        ownerOrganizationId: other.orgB,
        connectionId,
      });
    });
    await expect(
      other.t.withIdentity(ADMIN).action(api.connect, keys),
    ).rejects.toThrow(/LINE_OA_IN_USE/);
  });

  it("reserves a bot until removal for both domains", async () => {
    const f = await fixture();
    const customer = () =>
      f.t
        .withIdentity(ADMIN)
        .action(publicApi.customerLine.transport.connectPrimary, keys);
    await expect(customer()).rejects.toThrow(/BOT_CONFLICT/);
    await f.t.mutation(api.enableForOrganization, { orgId: f.world.orgB });
    await expect(
      f.t.withIdentity(ADMIN_IN_B).action(api.connect, keys),
    ).rejects.toThrow(/LINE_OA_IN_USE/);
    await f.t.withIdentity(ADMIN).action(api.remove, {});
    expect(await customer()).toMatchObject({ ok: true });
  });
  it("disconnect invalidates earlier refs and keeps the claim", async () => {
    const f = await fixture();
    const { ref } = await link(f);
    await f.t.withIdentity(ADMIN).mutation(api.disconnect, {});
    expect(
      await f.t.withIdentity(ADMIN).query(api.context, { link: ref }),
    ).toMatchObject({ value: { available: false, link: { ok: false } } });
    expect(
      await f.t.run((ctx) => ctx.db.query("staffLineRoutes").collect()),
    ).toHaveLength(1);
  });
  it("isolates sealed credentials in both directions", async () => {
    for (const domain of ["customer-line", "staff-line"] as const) {
      const cipher = await encryptLineCredential(
        "dummy",
        "channel-secret",
        process.env.LINE_SECRETS_KEY,
        domain,
      );
      await expect(
        decryptLineCredential(
          cipher,
          "channel-secret",
          process.env.LINE_SECRETS_KEY,
          domain === "staff-line" ? "customer-line" : "staff-line",
        ),
      ).rejects.toThrow();
    }
  });
  it("normalization carries typed text and drops standby, group and unsigned-shape events", () => {
    const base = {
      webhookEventId: "e1",
      timestamp: Date.now(),
      replyToken: "r1",
      source: { type: "user", userId: LINE_A },
    };
    const normalized = normalizeStaffEvent({
      ...base,
      type: "message",
      message: { type: "text", text: "ขอลาพรุ่งนี้ เกิด 12/3/2530" },
    });
    expect(normalized).toEqual({
      eventId: "e1",
      timestamp: base.timestamp,
      type: "message",
      lineUserId: LINE_A,
      replyHandle: "r1",
      languageHint: "th",
      content: "text",
      question: "ขอลาพรุ่งนี้ เกิด 12/3/2530",
    });
    const hint = (text: string) =>
      normalizeStaffEvent({
        ...base,
        type: "message",
        message: { type: "text", text },
      })?.languageHint;
    // Codes, numbers, one word and emoji carry no language of their own.
    for (const text of ["SKU-123", "PR-0012 PR-0013", "A12", "ok", "OK!", "👍"])
      expect(hint(text), text).toBeUndefined();
    expect(hint("where is my order")).toBe("en");
    expect(hint("Today's attention?")).toBe("en");
    expect(hint("check FG-10234 please")).toBe("en");
    expect(hint("SKU-123 เหลือเท่าไหร่")).toBe("th");
    expect(
      normalizeStaffEvent({
        ...base,
        type: "message",
        message: { type: "sticker", packageId: "1", stickerId: "2" },
      }),
    ).toMatchObject({ content: "other" });
    expect(
      normalizeStaffEvent({
        ...base,
        type: "postback",
        postback: { data: "x" },
      }),
    ).not.toHaveProperty("content");
    expect(
      normalizeStaffEvent({ ...base, type: "message", mode: "standby" }),
    ).toBeNull();
    expect(
      normalizeStaffEvent({
        ...base,
        type: "message",
        source: { type: "room", roomId: "R1", userId: LINE_A },
      }),
    ).toBeNull();
    expect(
      normalizeStaffEvent({
        ...base,
        type: "accountLink",
        link: { result: "ok" },
      }),
    ).toBeNull();
  });
});
