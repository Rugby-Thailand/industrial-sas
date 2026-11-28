import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { categoryCard, MENU_TARGETS } from "../../convex/hrLine/cards";
import { checkLineOaClaim } from "../../convex/hrLine/claims";
import { postbackCategory, textCategory } from "../../convex/hrLine/intent";
import { normalizeHrEvent } from "../../convex/hrLine/webhook";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

// Real registered handlers on convex-test; only LINE's HTTP API is mocked.
const MODULES = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../convex/**/*.ts",
      "!../../convex/_generated/**",
      "!../../convex/model/**",
      "!../../convex/**/*.test.ts",
      "!../../convex/schema.ts",
      "!../../convex/auth.config.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../convex/", "../convex/"), load]),
);

const ORIGIN = "https://app.example.test";
const SECRET = "hr-line-channel-secret";
const ACCESS = "hr-line-access-token";
const BOT = `U${"a".repeat(32)}`;
const LINE_A = `U${"1".repeat(32)}`;
const LINE_B = `U${"2".repeat(32)}`;
const ADMIN = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const EMPLOYEE_B = { subject: "user_fixture_a2", org_id: "org_fixture_a" };
const ADMIN_IN_B = { subject: "user_fixture_a", org_id: "org_fixture_b" };
const NOW = Date.UTC(2026, 10, 30, 3);

type Outcome<T> = { ok: true; value: T } | { ok: false };
const fn = <K extends "query" | "mutation" | "action">(
  _kind: K,
  name: string,
) => makeFunctionReference<K, any, any>(name);
const api = {
  connect: fn("action", "hrLine/transport:connect"),
  setEnabled: fn("mutation", "hrLine/admin:setEnabled"),
  disconnect: fn("mutation", "hrLine/admin:disconnect"),
  context: fn("query", "hrLine/self:context"),
  confirmLink: fn("mutation", "hrLine/self:confirmLink"),
  resolveHandoff: fn("mutation", "hrLine/self:resolveHandoff"),
  unlink: fn("mutation", "hrLine/self:unlink"),
  claimWork: fn("mutation", "hrLine/dispatch:claimWork"),
  prepareWork: fn("mutation", "hrLine/dispatch:prepareWork"),
  authorizeDispatch: fn("mutation", "hrLine/dispatch:authorizeDispatch"),
};

interface Line {
  replies: { replyToken: string; messages: unknown[] }[];
  replyStatus: number[];
  botInfo: boolean;
}

function stubLine(): Line {
  const line: Line = { replies: [], replyStatus: [], botInfo: true };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe("https://api.line.me");
      if (url.pathname === "/v2/bot/info")
        return line.botInfo
          ? Response.json({ userId: BOT, basicId: "@hr", displayName: "HR" })
          : new Response(null, { status: 401 });
      if (url.pathname.endsWith("/linkToken"))
        return Response.json({ linkToken: "LinkHandle123" });
      if (url.pathname === "/v2/bot/message/reply") {
        line.replies.push(JSON.parse(String(init?.body)));
        const status = line.replyStatus.shift() ?? 200;
        return status === 400
          ? Response.json({ message: "Invalid reply token" }, { status })
          : new Response("{}", { status });
      }
      throw new Error(`unexpected LINE call ${url.pathname}`);
    }),
  );
  return line;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("LINE_SECRETS_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("HR_LINE_APP_ORIGIN", ORIGIN);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function hire(
  world: ConvexTenantWorld,
  userId: Id<"users">,
  code: string,
) {
  return await world.t.run((ctx) =>
    ctx.db.insert("hrEmployees", {
      orgId: world.orgA,
      warehouseId: world.warehouses.alphaA,
      code,
      displayName: `พนักงาน ${code}`,
      userId,
      employmentStartDate: "2026-01-01",
      status: "ACTIVE",
      version: 1,
      createdAt: 0,
      createdByUserId: userId,
      updatedAt: 0,
      updatedByUserId: userId,
    }),
  );
}

async function fixture({ enabled = true } = {}) {
  const line = stubLine();
  const world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, { roleA: "HR_ADMIN" });
  const b = await seedSecondActorForOrgA(world, "HR_EMPLOYEE");
  const employeeA = await hire(world, world.userA, "E001");
  const employeeB = await hire(world, b.userId, "E002");
  const t = world.t;
  const connected = await t
    .withIdentity(ADMIN)
    .action(api.connect, { channelSecret: SECRET, accessToken: ACCESS });
  expect(connected.ok).toBe(true);
  if (enabled)
    await t.withIdentity(ADMIN).mutation(api.setEnabled, { enabled: true });
  const connection = await t.run(async (ctx) =>
    (await ctx.db.query("hrLineConnections").collect()).at(0)!,
  );
  let sequence = 0;
  // Step the scheduler through the worker run, the lease resume and the sweep
  // one at a time; jumping all timers would expire the reply window first.
  const drain = async () => {
    for (const step of [1, 17_000, 40_000]) {
      vi.advanceTimersByTime(step);
      await t.finishInProgressScheduledFunctions();
    }
  };
  const post = async (
    events: Record<string, unknown>[],
    {
      signature,
      destination = BOT,
    }: { signature?: string; destination?: string } = {},
  ) => {
    const body = JSON.stringify({ destination, events });
    const response = await t.fetch(
      `/webhooks/hr-line/${connection.webhookKey}`,
      {
        method: "POST",
        body,
        headers: {
          "x-line-signature":
            signature ??
            createHmac("sha256", SECRET).update(body).digest("base64"),
        },
      },
    );
    await drain();
    return response.status;
  };
  const event = (
    type: string,
    lineUserId: string | null,
    extra: Record<string, unknown> = {},
  ) => ({
    type,
    webhookEventId: `event${++sequence}`,
    timestamp: Date.now(),
    mode: "active",
    ...(lineUserId ? { source: { type: "user", userId: lineUserId } } : {}),
    replyToken: `reply${sequence}`,
    ...extra,
  });
  const text = (lineUserId: string, value: string) =>
    event("message", lineUserId, {
      message: { id: "m1", type: "text", text: value },
    });
  const postback = (lineUserId: string, data: string) =>
    event("postback", lineUserId, { postback: { data } });
  const work = () => t.run((ctx) => ctx.db.query("hrLineWork").collect());
  return {
    t,
    world,
    line,
    post,
    event,
    text,
    postback,
    work,
    drain,
    employeeA,
    employeeB,
    userB: b.userId,
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

const uris = (reply: { messages: unknown[] }) =>
  [...JSON.stringify(reply).matchAll(/"uri":"([^"]+)"/g)].map((m) => m[1]!);
const param = (uri: string, name: string) =>
  new URL(uri).searchParams.get(name)!;

/** Unbound tap → link card → confirm → signed accountLink ok. */
async function link(f: Fixture, lineUserId = LINE_A, identity = ADMIN) {
  await f.post([f.text(lineUserId, "สวัสดี")]);
  const card = f.line.replies.at(-1)!;
  const [uri] = uris(card);
  expect(uri).toMatch(
    new RegExp(`^${ORIGIN}/th/hr/line\\?link=[A-Za-z0-9_-]{22}$`),
  );
  const ref = param(uri!, "link");
  const confirmed = await f.t
    .withIdentity(identity)
    .mutation(api.confirmLink, { link: ref, replace: false });
  expect(confirmed.value.ok).toBe(true);
  const nonce = param(confirmed.value.redirectUrl, "nonce");
  return { ref, nonce, redirectUrl: confirmed.value.redirectUrl as string };
}

async function linked(f: Fixture) {
  const { nonce } = await link(f);
  await f.post([
    f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
  ]);
  const card = f.line.replies.at(-1)!;
  return uris(card).map((uri) => param(uri, "ref"));
}

describe("HR LINE first-time linking", () => {
  it("first-time sender with no binding gets a link card, confirms, receives ok with replyToken and gets linked reply", async () => {
    const f = await fixture();
    const { ref, redirectUrl } = await link(f);
    const unbound = JSON.stringify(f.line.replies[0]);
    expect(unbound).toContain("ยังไม่ได้เชื่อมบัญชีโยงกิจ");
    expect(unbound).not.toContain("สวัสดี");
    expect(f.line.replies[0]!.replyToken).toBe("reply1");

    const preview = await f.t
      .withIdentity(ADMIN)
      .query(api.context, { link: ref });
    expect(preview.value).toMatchObject({
      available: true,
      status: "linking",
      basicId: "@hr",
      link: {
        ok: true,
        employeeName: "พนักงาน E001",
        organizationName: "Tenant A",
        replacesOther: false,
      },
    });
    const redirect = new URL(redirectUrl);
    expect(redirect.origin + redirect.pathname).toBe(
      "https://access.line.me/dialog/bot/accountLink",
    );
    expect(redirect.searchParams.get("linkToken")).toBe("LinkHandle123");

    const refs = await linked(f);
    const linkedCard = JSON.stringify(f.line.replies.at(-1));
    expect(linkedCard).toContain("เชื่อมแล้ว");
    expect(refs).toHaveLength(MENU_TARGETS.length);
    const status = await f.t.withIdentity(ADMIN).query(api.context, {});
    expect(status.value.status).toBe("linked");

    const personal = await f.t
      .withIdentity(ADMIN)
      .mutation(api.resolveHandoff, { ref: refs[1] });
    expect(personal.value).toMatchObject({
      ok: true,
      target: "PERSONAL_LEAVE",
      path: "/hr/leave?new=1",
      fixedType: "PERSONAL",
    });
    const stored = await f.t.run((ctx) =>
      ctx.db.query("hrLineHandoffs").collect(),
    );
    expect(JSON.stringify(stored)).not.toContain(refs[1]);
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
    expect(status.value.status).toBe("linked");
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
    expect(status.value.status).toBe("failed");
  });

  it("an ok with the right nonce from a different LINE sender links nothing", async () => {
    const f = await fixture();
    const { nonce } = await link(f);
    await f.post([
      f.event("accountLink", LINE_B, { link: { result: "ok", nonce } }),
    ]);
    expect(
      await f.t.run((ctx) => ctx.db.query("hrLineBindings").collect()),
    ).toEqual([]);
  });

  it("a link opened by another employee or after a newer tap shows the neutral page", async () => {
    const f = await fixture();
    const { ref } = await link(f);
    // B cannot take over a link A already confirmed.
    const forwarded = await f.t
      .withIdentity(EMPLOYEE_B)
      .query(api.context, { link: ref });
    expect(forwarded.value.link).toEqual({ ok: false });
    await f.post([f.text(LINE_A, "เมนู")]);
    const superseded = await f.t
      .withIdentity(ADMIN)
      .query(api.context, { link: ref });
    expect(superseded.value.link).toEqual({ ok: false });
  });

  it("unlink between confirm and webhook moves the fence and links nothing", async () => {
    const f = await fixture();
    await linked(f);
    // Re-link with a replacement LINE account, then unlink before LINE calls back.
    await f.post([f.text(LINE_B, "สวัสดี")]);
    const ref = param(uris(f.line.replies.at(-1)!)[0]!, "link");
    const refused = await f.t
      .withIdentity(ADMIN)
      .mutation(api.confirmLink, { link: ref, replace: false });
    expect(refused.value).toEqual({ ok: false, code: "REPLACE_REQUIRED" });
    const seen = await f.t
      .withIdentity(ADMIN)
      .query(api.context, { link: ref });
    const confirmed = await f.t.withIdentity(ADMIN).mutation(api.confirmLink, {
      link: ref,
      replace: true,
      replacementRef: seen.value.link.replacementRef,
    });
    expect(confirmed.value.ok).toBe(true);
    await f.t.withIdentity(ADMIN).mutation(api.unlink, {});
    await f.post([
      f.event("accountLink", LINE_B, {
        link: {
          result: "ok",
          nonce: param(confirmed.value.redirectUrl, "nonce"),
        },
      }),
    ]);
    const active = await f.t.run(async (ctx) =>
      (await ctx.db.query("hrLineBindings").collect()).filter(
        (row) => row.state === "active",
      ),
    );
    expect(active).toEqual([]);
  });
});

describe("HR LINE handoff refs", () => {
  it("a forwarded ref, another organization, a revoked binding or an expired ref opens nothing", async () => {
    const f = await fixture();
    const refs = await linked(f);
    const resolve = (identity: typeof ADMIN, ref = refs[0]) =>
      f.t
        .withIdentity(identity)
        .mutation(api.resolveHandoff, { ref }) as Promise<
        Outcome<{ ok: boolean }>
      >;
    expect(await resolve(ADMIN)).toMatchObject({
      value: { ok: true, target: "LEAVE" },
    });
    expect(await resolve(EMPLOYEE_B)).toMatchObject({ value: { ok: false } });
    expect(await resolve(ADMIN_IN_B)).toMatchObject({ value: { ok: false } });
    expect(await resolve(ADMIN, "A".repeat(22))).toMatchObject({
      value: { ok: false },
    });
    vi.setSystemTime(Date.now() + 24 * 60 * 60_000 + 1);
    expect(await resolve(ADMIN)).toMatchObject({ value: { ok: false } });
  });

  it("an inactive employee closes LINE access and the next tap asks to link again", async () => {
    const f = await fixture();
    const refs = await linked(f);
    await f.t.run((ctx) =>
      ctx.db.patch("hrEmployees", f.employeeA, { status: "INACTIVE" }),
    );
    expect(
      await f.t
        .withIdentity(ADMIN)
        .mutation(api.resolveHandoff, { ref: refs[0] }),
    ).toMatchObject({ value: { ok: false } });
    await f.post([f.postback(LINE_A, "hr:REQUESTS")]);
    expect(JSON.stringify(f.line.replies.at(-1))).toContain("เชื่อมบัญชี");
    const bindings = await f.t.run((ctx) =>
      ctx.db.query("hrLineBindings").collect(),
    );
    expect(bindings.map((row) => row.state)).toEqual(["revoked"]);
  });

  it("menu postbacks map to their fixed targets and only ลากิจ carries the fixed type", async () => {
    const f = await fixture();
    await linked(f);
    const targets: Record<string, string> = {};
    for (const data of ["hr:PERSONAL_LEAVE", "hr:REQUESTS", "hr:TASKS"]) {
      await f.post([f.postback(LINE_A, data)]);
      const [uri] = uris(f.line.replies.at(-1)!);
      const resolved = await f.t
        .withIdentity(ADMIN)
        .mutation(api.resolveHandoff, { ref: param(uri!, "ref") });
      targets[data] =
        `${resolved.value.target}:${resolved.value.fixedType ?? "-"}`;
    }
    await f.post([f.text(LINE_A, "ขอลากิจพรุ่งนี้ ไปหาหมอ")]);
    const typed = await f.t.withIdentity(ADMIN).mutation(api.resolveHandoff, {
      ref: param(uris(f.line.replies.at(-1)!)[0]!, "ref"),
    });
    expect(targets).toEqual({
      "hr:PERSONAL_LEAVE": "PERSONAL_LEAVE:PERSONAL",
      "hr:REQUESTS": "REQUESTS:-",
      "hr:TASKS": "TASKS:-",
    });
    expect(typed.value).toMatchObject({ target: "LEAVE" });
    expect(typed.value.fixedType).toBeUndefined();
    expect(JSON.stringify(await f.work())).not.toContain("ไปหาหมอ");
  });
});

describe("HR LINE webhook", () => {
  it("rejects bad signatures and other destinations, ignores groups and replies once to a redelivery", async () => {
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
    // The same signed event delivered twice in one reply window.
    const message = f.text(LINE_A, "เมนู");
    expect(await f.post([message, message])).toBe(200);
    expect(await f.post([message])).toBe(200);
    expect(f.line.replies).toHaveLength(1);
  });

  it("answers both unbound and bound senders with the disabled card while the organization flag is off", async () => {
    const f = await fixture();
    await linked(f);
    await f.t.withIdentity(ADMIN).mutation(api.setEnabled, { enabled: false });
    await f.post([f.postback(LINE_A, "hr:LEAVE"), f.text(LINE_B, "ลา")]);
    const [bound, unbound] = f.line.replies.slice(-2);
    for (const reply of [bound!, unbound!]) {
      expect(JSON.stringify(reply)).toContain("ยังไม่เปิดใช้ในองค์กรนี้");
      expect(uris(reply)).toEqual([]);
    }
  });

  it("returns 503 so LINE redelivers when a reconnect raced the delivery", async () => {
    const f = await fixture();
    const connection = await f.t.run(
      async (ctx) => (await ctx.db.query("hrLineConnections").collect())[0]!,
    );
    const accepted = await f.t.mutation(
      makeFunctionReference<"mutation">("hrLine/events:acceptEvents"),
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

describe("HR LINE reply transport", () => {
  it("worker paused after lease and revoked before authorizeDispatch sends nothing", async () => {
    const f = await fixture();
    await linked(f);
    const sent = f.line.replies.length;
    // Queue without running the scheduled worker.
    const body = JSON.stringify({
      destination: BOT,
      events: [f.postback(LINE_A, "hr:REQUESTS")],
    });
    const connection = await f.t.run(
      async (ctx) => (await ctx.db.query("hrLineConnections").collect())[0]!,
    );
    await f.t.fetch(`/webhooks/hr-line/${connection.webhookKey}`, {
      method: "POST",
      body,
      headers: {
        "x-line-signature": createHmac("sha256", SECRET)
          .update(body)
          .digest("base64"),
      },
    });
    const queued = (await f.work()).find((row) => row.state === "queued")!;
    const ref = { orgId: f.world.orgA, workId: queued._id };
    const claim = await f.t.mutation(api.claimWork, ref);
    expect(claim.ok).toBe(true);
    await f.t.mutation(api.prepareWork, { ...ref, leaseId: claim.leaseId });
    await f.t.withIdentity(ADMIN).mutation(api.unlink, {});
    const authorized = await f.t.mutation(api.authorizeDispatch, {
      ...ref,
      leaseId: claim.leaseId,
    });
    expect(authorized).toEqual({ ok: false });
    await f.drain();
    expect(f.line.replies).toHaveLength(sent);
    const row = (await f.work()).find((item) => item._id === queued._id)!;
    expect(row.state).toBe("cancelled");
    expect(row.replyHandle).toBeUndefined();
    expect(row.preparedBody).toBeUndefined();
  });

  it("a crash after authorizeDispatch resumes after the lease with the same reply handle", async () => {
    const f = await fixture();
    const connection = await f.t.run(
      async (ctx) => (await ctx.db.query("hrLineConnections").collect())[0]!,
    );
    const body = JSON.stringify({
      destination: BOT,
      events: [f.text(LINE_A, "เมนู")],
    });
    await f.t.fetch(`/webhooks/hr-line/${connection.webhookKey}`, {
      method: "POST",
      body,
      headers: {
        "x-line-signature": createHmac("sha256", SECRET)
          .update(body)
          .digest("base64"),
      },
    });
    const [queued] = await f.work();
    const ref = { orgId: f.world.orgA, workId: queued!._id };
    const claim = await f.t.mutation(api.claimWork, ref);
    await f.t.mutation(api.prepareWork, {
      ...ref,
      leaseId: claim.leaseId,
      linkHandle: "LinkHandle123",
    });
    const first = await f.t.mutation(api.authorizeDispatch, {
      ...ref,
      leaseId: claim.leaseId,
    });
    expect(first.ok).toBe(true);
    // The worker dies here; the scheduled run at 0 finds the lease held.
    await f.drain();
    expect(f.line.replies).toHaveLength(1);
    expect(f.line.replies[0]!.replyToken).toBe(first.replyHandle);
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

describe("HR LINE OA provisioning", () => {
  it("stores and claims nothing when LINE cannot verify the bot", async () => {
    const line = stubLine();
    line.botInfo = false;
    const world = await createConvexTenantWorld(MODULES);
    await seedConvexAuthorization(world, { roleA: "HR_ADMIN" });
    await expect(
      world.t
        .withIdentity(ADMIN)
        .action(api.connect, { channelSecret: SECRET, accessToken: ACCESS }),
    ).rejects.toThrow(/LINE_BOT_VERIFICATION_FAILED/);
    const rows = await world.t.run(async (ctx) => ({
      claims: await ctx.db.query("lineOaClaims").collect(),
      connections: await ctx.db.query("hrLineConnections").collect(),
    }));
    expect(rows).toEqual({ claims: [], connections: [] });
  });

  it("refuses employees and a bot already used by Customer LINE", async () => {
    stubLine();
    const world = await createConvexTenantWorld(MODULES);
    await seedConvexAuthorization(world, { roleA: "HR_EMPLOYEE" });
    const denied = await world.t
      .withIdentity(ADMIN)
      .action(api.connect, { channelSecret: SECRET, accessToken: ACCESS });
    expect(denied.ok).toBe(false);

    const other = await createConvexTenantWorld(MODULES);
    await seedConvexAuthorization(other, { roleA: "HR_ADMIN" });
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
      other.t
        .withIdentity(ADMIN)
        .action(api.connect, { channelSecret: SECRET, accessToken: ACCESS }),
    ).rejects.toThrow(/LINE_OA_IN_USE/);
  });

  it("an HR claim blocks the Customer domain and the same domain in another organization", async () => {
    const f = await fixture();
    const verdicts = await f.t.run(async (ctx) => [
      await checkLineOaClaim(ctx.db, {
        botUserId: BOT,
        domain: "customer",
        ownerOrganizationId: f.world.orgA,
      }),
      await checkLineOaClaim(ctx.db, {
        botUserId: BOT,
        domain: "hr",
        ownerOrganizationId: f.world.orgB,
      }),
      await checkLineOaClaim(ctx.db, {
        botUserId: BOT,
        domain: "hr",
        ownerOrganizationId: f.world.orgA,
      }),
    ]);
    expect(verdicts).toEqual(["LINE_OA_IN_USE", "LINE_OA_IN_USE", "ok"]);
  });

  it("disconnect bumps the revision so earlier refs open nothing", async () => {
    const f = await fixture();
    const refs = await linked(f);
    await f.t.withIdentity(ADMIN).mutation(api.disconnect, {});
    expect(
      await f.t
        .withIdentity(ADMIN)
        .mutation(api.resolveHandoff, { ref: refs[0] }),
    ).toMatchObject({ value: { ok: false } });
    const claims = await f.t.run((ctx) =>
      ctx.db.query("lineOaClaims").collect(),
    );
    expect(claims).toHaveLength(1);
  });
});

describe("HR LINE pure input rules", () => {
  it.each([
    ["ขอลากิจพรุ่งนี้ ไปหาหมอ", "LEAVE"],
    ["เช็กสถานะคำขอ", "REQUESTS"],
    ["สถานะคำขอลา", "REQUESTS"],
    ["ลืมลงเวลาเมื่อวาน", "CORRECTION"],
    ["แก้เวลา", "CORRECTION"],
    ["งานที่ต้องทำ", "TASKS"],
    ["ลาออก", "MENU"],
    ["ขอลา แล้วแก้เวลา", "MENU"],
    ["", "MENU"],
    ["x".repeat(121), "MENU"],
  ])("typed %j → %s", (input, expected) => {
    expect(textCategory(input)).toBe(expected);
  });

  it("postback data is an exact allowlist", () => {
    expect(postbackCategory("hr:PERSONAL_LEAVE")).toBe("PERSONAL_LEAVE");
    expect(postbackCategory("hr:PERSONAL_LEAVE ")).toBe("MENU");
    expect(postbackCategory("__proto__")).toBe("MENU");
    expect(postbackCategory({ data: "hr:LEAVE" })).toBe("MENU");
  });

  it("normalization keeps no typed text and drops standby, group and unsigned-shape events", () => {
    const base = {
      webhookEventId: "e1",
      timestamp: Date.now(),
      replyToken: "r1",
      source: { type: "user", userId: LINE_A },
    };
    const normalized = normalizeHrEvent({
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
      category: "LEAVE",
    });
    expect(
      normalizeHrEvent({ ...base, type: "message", mode: "standby" }),
    ).toBeNull();
    expect(
      normalizeHrEvent({
        ...base,
        type: "message",
        source: { type: "room", roomId: "R1", userId: LINE_A },
      }),
    ).toBeNull();
    expect(
      normalizeHrEvent({
        ...base,
        type: "accountLink",
        link: { result: "ok" },
      }),
    ).toBeNull();
  });

  it("cards carry only fixed labels and the given URI", () => {
    const card = JSON.stringify(
      categoryCard({ target: "REQUESTS", url: `${ORIGIN}/th/hr/line?ref=x` }),
    );
    expect(card).toContain("ตรวจสถานะในโยงกิจ");
    expect(card).toContain(`${ORIGIN}/th/hr/line?ref=x`);
    expect(card.length).toBeLessThan(2_000);
  });
});
