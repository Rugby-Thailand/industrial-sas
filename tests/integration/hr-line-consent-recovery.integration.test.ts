import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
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

const SECRET = "hr-line-channel-secret";
const BOT = `U${"a".repeat(32)}`;
const LINE_A = `U${"1".repeat(32)}`;
const LINE_B = `U${"2".repeat(32)}`;
const ADMIN = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const NOW = Date.UTC(2026, 10, 30, 3);

const fn = <K extends "query" | "mutation" | "action">(
  _kind: K,
  name: string,
) => makeFunctionReference<K, any, any>(name);
const api = {
  connect: fn("action", "hrLine/transport:connect"),
  setEnabled: fn("mutation", "hrLine/admin:setEnabled"),
  context: fn("query", "hrLine/self:context"),
  confirmLink: fn("mutation", "hrLine/self:confirmLink"),
  unlink: fn("mutation", "hrLine/self:unlink"),
  claimWork: fn("mutation", "hrLine/dispatch:claimWork"),
  prepareWork: fn("mutation", "hrLine/dispatch:prepareWork"),
  authorizeLinkIssue: fn("mutation", "hrLine/dispatch:authorizeLinkIssue"),
  authorizeDispatch: fn("mutation", "hrLine/dispatch:authorizeDispatch"),
};

interface Line {
  replies: { replyToken: string; messages: unknown[] }[];
  replyStatus: number[];
  linkTokens: number;
  /** Runs inside the link-token call, before LINE answers. */
  duringLinkToken?: () => Promise<void>;
}

function stubLine(): Line {
  const line: Line = { replies: [], replyStatus: [], linkTokens: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/v2/bot/info")
        return Response.json({
          userId: BOT,
          basicId: "@hr",
          displayName: "HR",
        });
      if (url.pathname.endsWith("/linkToken")) {
        line.linkTokens += 1;
        await line.duringLinkToken?.();
        return Response.json({ linkToken: "LinkHandle123" });
      }
      if (url.pathname === "/v2/bot/message/reply") {
        line.replies.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: line.replyStatus.shift() ?? 200 });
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
  vi.stubEnv("HR_LINE_APP_ORIGIN", "https://app.example.test");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function fixture() {
  const line = stubLine();
  const world = await createConvexTenantWorld(MODULES);
  await seedConvexAuthorization(world, { roleA: "HR_ADMIN" });
  const b = await seedSecondActorForOrgA(world, "HR_EMPLOYEE");
  const hire = (userId: Id<"users">, code: string) =>
    world.t.run((ctx) =>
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
  const employeeA = await hire(world.userA, "E001");
  const employeeB = await hire(b.userId, "E002");
  const t = world.t;
  await t
    .withIdentity(ADMIN)
    .action(api.connect, { channelSecret: SECRET, accessToken: "token" });
  await t.withIdentity(ADMIN).mutation(api.setEnabled, { enabled: true });
  const connection = await t.run(async (ctx) =>
    (await ctx.db.query("hrLineConnections").collect()).at(0)!,
  );
  let sequence = 0;
  const step = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
  };
  const drain = async () => {
    for (const ms of [1, 17_000, 40_000]) await step(ms);
  };
  /** Signed webhook; scheduled work runs only on `drain`/`step`. */
  const deliver = async (events: Record<string, unknown>[]) => {
    const body = JSON.stringify({ destination: BOT, events });
    const response = await t.fetch(
      `/webhooks/hr-line/${connection.webhookKey}`,
      {
        method: "POST",
        body,
        headers: {
          "x-line-signature": createHmac("sha256", SECRET)
            .update(body)
            .digest("base64"),
        },
      },
    );
    expect(response.status).toBe(200);
  };
  const post = async (events: Record<string, unknown>[]) => {
    await deliver(events);
    await drain();
  };
  const event = (
    type: string,
    lineUserId: string,
    extra: Record<string, unknown> = {},
  ) => ({
    type,
    webhookEventId: `event${++sequence}`,
    timestamp: Date.now(),
    mode: "active",
    source: { type: "user", userId: lineUserId },
    replyToken: `reply${sequence}`,
    ...extra,
  });
  const text = (lineUserId: string) =>
    event("message", lineUserId, {
      message: { id: "m1", type: "text", text: "เมนู" },
    });
  const work = () => t.run((ctx) => ctx.db.query("hrLineWork").collect());
  const bindings = () =>
    t.run((ctx) => ctx.db.query("hrLineBindings").collect());
  const lastLinkRef = () => {
    const uri = /"uri":"([^"]+)"/.exec(
      JSON.stringify(line.replies.at(-1)),
    )![1]!;
    return new URL(uri).searchParams.get("link")!;
  };
  /** Bind LINE_A to employee A through the real flow. */
  const linkA = async () => {
    await post([text(LINE_A)]);
    const confirmed = await t
      .withIdentity(ADMIN)
      .mutation(api.confirmLink, { link: lastLinkRef(), replace: false });
    expect(confirmed.value.ok).toBe(true);
    const nonce = new URL(confirmed.value.redirectUrl).searchParams.get(
      "nonce",
    );
    await post([
      event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
    ]);
  };
  const bindDirectly = (lineUserId: string, employeeId: Id<"hrEmployees">) =>
    t.run((ctx) =>
      ctx.db.insert("hrLineBindings", {
        orgId: world.orgA,
        connectionId: connection._id,
        lineUserId,
        employeeId,
        userId: b.userId,
        generation: 0,
        state: "active",
        reachable: true,
        reachabilityAt: 0,
        linkedAt: Date.now(),
      }),
    );
  return {
    t,
    world,
    line,
    step,
    drain,
    deliver,
    post,
    event,
    text,
    work,
    bindings,
    lastLinkRef,
    linkA,
    bindDirectly,
    employeeA,
    employeeB,
  };
}

const confirm = (
  f: Awaited<ReturnType<typeof fixture>>,
  args: { link: string; replace: boolean; replacementRef?: string | undefined },
) => f.t.withIdentity(ADMIN).mutation(api.confirmLink, args);
const preview = async (f: Awaited<ReturnType<typeof fixture>>, link: string) =>
  (await f.t.withIdentity(ADMIN).query(api.context, { link })).value;

describe("HR LINE replace consent", () => {
  it("replace requires the exact replacementRef the user saw", async () => {
    const f = await fixture();
    await f.linkA();
    await f.post([f.text(LINE_B)]);
    const ref = f.lastLinkRef();
    const seen = await preview(f, ref);
    expect(seen.link).toMatchObject({ ok: true, replacesOther: true });
    expect(seen.link.replacementRef).toMatch(/^[0-9a-f]{64}$/);

    expect((await confirm(f, { link: ref, replace: false })).value).toEqual({
      ok: false,
      code: "REPLACE_REQUIRED",
    });
    for (const replacementRef of [undefined, "0".repeat(64)])
      expect(
        (await confirm(f, { link: ref, replace: true, replacementRef })).value,
      ).toEqual({ ok: false, code: "REPLACEMENT_CHANGED" });
    const accepted = await confirm(f, {
      link: ref,
      replace: true,
      replacementRef: seen.link.replacementRef,
    });
    expect(accepted.value.ok).toBe(true);
  });

  it("consent goes stale when the conflicting binding is replaced by a newer one", async () => {
    const f = await fixture();
    await f.linkA();
    await f.post([f.text(LINE_B)]);
    const ref = f.lastLinkRef();
    const before = (await preview(f, ref)).link.replacementRef;
    // A's LINE is unlinked and linked again: same LINE, new binding/generation.
    await f.t.withIdentity(ADMIN).mutation(api.unlink, {});
    await f.linkA();
    expect(
      (await confirm(f, { link: ref, replace: true, replacementRef: before }))
        .value,
    ).toEqual({ ok: false, code: "REPLACEMENT_CHANGED" });
    const after = (await preview(f, ref)).link.replacementRef;
    expect(after).not.toBe(before);
    expect(
      (await confirm(f, { link: ref, replace: true, replacementRef: after }))
        .value.ok,
    ).toBe(true);
  });

  it("stale consent is refused even after the conflict disappeared", async () => {
    const f = await fixture();
    await f.linkA();
    await f.post([f.text(LINE_B)]);
    const ref = f.lastLinkRef();
    const seen = (await preview(f, ref)).link.replacementRef;
    await f.t.withIdentity(ADMIN).mutation(api.unlink, {});
    expect((await preview(f, ref)).link).toEqual({
      ok: true,
      employeeName: "พนักงาน E001",
      organizationName: "Tenant A",
      replacesOther: false,
    });
    expect(
      (await confirm(f, { link: ref, replace: true, replacementRef: seen }))
        .value,
    ).toEqual({ ok: false, code: "REPLACEMENT_CHANGED" });
    expect((await confirm(f, { link: ref, replace: false })).value.ok).toBe(
      true,
    );
  });

  it("a confirmed ref cannot be re-confirmed under a moved fence and its nonce links nothing", async () => {
    const f = await fixture();
    await f.post([f.text(LINE_A)]);
    const ref = f.lastLinkRef();
    const first = await confirm(f, { link: ref, replace: false });
    const nonce = new URL(first.value.redirectUrl).searchParams.get("nonce");
    expect(
      (await f.t.withIdentity(ADMIN).query(api.context, {})).value.status,
    ).toBe("linking");
    // Lifecycle (offboard → restore, membership loss → restore) moves the fence.
    await f.t.run((ctx) =>
      ctx.db.insert("hrLineFences", {
        orgId: f.world.orgA,
        employeeId: f.employeeA,
        generation: 1,
      }),
    );
    expect((await preview(f, ref)).link).toEqual({ ok: false });
    expect((await preview(f, ref)).status).not.toBe("linking");
    expect((await confirm(f, { link: ref, replace: false })).value).toEqual({
      ok: false,
      code: "LINK_UNAVAILABLE",
    });
    await f.post([
      f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
    ]);
    expect(await f.bindings()).toEqual([]);
  });
});

describe("HR LINE delivery recovery", () => {
  it("a worker dying under a lease extended past the sweep is still closed", async () => {
    const f = await fixture();
    await f.deliver([f.text(LINE_A)]);
    const [queued] = await f.work();
    const ref = { orgId: f.world.orgA, workId: queued!._id };
    const claim = await f.t.mutation(api.claimWork, ref);
    const issue = await f.t.mutation(api.authorizeLinkIssue, {
      ...ref,
      leaseId: claim.leaseId,
    });
    expect(issue).toEqual({ ok: true, issue: true, lineUserId: LINE_A });
    await f.t.mutation(api.prepareWork, {
      ...ref,
      leaseId: claim.leaseId,
      linkHandle: "LinkHandle123",
    });
    // A slow worker keeps extending the lease, then dies holding it past the
    // fixed sweep at 55s; nothing is sent from this test.
    for (const at of [14_000, 14_000, 14_000]) {
      await f.step(at);
      const authorized = await f.t.mutation(api.authorizeDispatch, {
        ...ref,
        leaseId: claim.leaseId,
      });
      expect(authorized.ok).toBe(true);
    }
    await f.step(14_000); // 56s: the sweep finds the lease still held.
    expect((await f.work())[0]!.state).toBe("dispatching");
    await f.step(5_000); // Recovery scheduled with the last lease.
    expect(await f.work()).toMatchObject([{ state: "uncertain", attempts: 3 }]);
    expect(f.line.replies).toHaveLength(0);
  });

  it("the attempt budget is total across worker runs", async () => {
    const f = await fixture();
    f.line.replyStatus.push(500, 500, 500);
    await f.deliver([f.text(LINE_A)]);
    const [queued] = await f.work();
    const ref = { orgId: f.world.orgA, workId: queued!._id };
    const claim = await f.t.mutation(api.claimWork, ref);
    await f.t.mutation(api.prepareWork, {
      ...ref,
      leaseId: claim.leaseId,
      linkHandle: "LinkHandle123",
    });
    // Two earlier attempts were authorized; the worker crashed each time.
    for (let i = 0; i < 2; i += 1)
      await f.t.mutation(api.authorizeDispatch, {
        ...ref,
        leaseId: claim.leaseId,
      });
    await f.drain();
    expect(f.line.replies).toHaveLength(1);
    expect(await f.work()).toMatchObject([{ state: "uncertain", attempts: 3 }]);
  });

  it("issues no link token once the sender is bound before the call", async () => {
    const f = await fixture();
    await f.deliver([f.text(LINE_B)]);
    await f.bindDirectly(LINE_B, f.employeeB);
    await f.drain();
    expect(f.line.linkTokens).toBe(0);
    expect(f.line.replies).toHaveLength(0);
    expect((await f.work()).map((row) => row.state)).toEqual(["cancelled"]);
  });

  it("issues no link token while the flag is off and answers with the disabled card", async () => {
    const f = await fixture();
    await f.deliver([f.text(LINE_B)]);
    await f.t.withIdentity(ADMIN).mutation(api.setEnabled, { enabled: false });
    await f.drain();
    expect(f.line.linkTokens).toBe(0);
    expect(JSON.stringify(f.line.replies)).toContain(
      "ยังไม่เปิดใช้ในองค์กรนี้",
    );
  });

  it("revalidates after the link token call and records no attempt for a sender bound meanwhile", async () => {
    const f = await fixture();
    f.line.duringLinkToken = async () => {
      await f.bindDirectly(LINE_B, f.employeeB);
    };
    await f.post([f.text(LINE_B)]);
    expect(f.line.linkTokens).toBe(1);
    expect(f.line.replies).toHaveLength(0);
    expect((await f.work()).map((row) => row.state)).toEqual(["cancelled"]);
    expect(
      await f.t.run((ctx) => ctx.db.query("hrLineLinkAttempts").collect()),
    ).toEqual([]);
  });
});
