import { CUSTOMER_LINE_PERMISSION } from "../../convex/lib/permissions";
import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { api as publicApi, internal } from "../../convex/_generated/api";
import { FX_SOURCE_URL } from "../../convex/model/aiUsage/fxQuote";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import { afterEach, beforeEach, expect, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";

import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
} from "../fixtures/convex-tenant-world";

// Real registered handlers on convex-test; only LINE's HTTP API is mocked.
export const MODULES = Object.fromEntries(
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

export const ORIGIN = "https://app.example.test";
export const SECRET = "staff-line-channel-secret";
export const ACCESS = "staff-line-access-token";
export const BOT = `U${"a".repeat(32)}`;
export const LINE_A = `U${"1".repeat(32)}`;
export const LINE_B = `U${"2".repeat(32)}`;
export const ADMIN = { subject: "user_fixture_a", org_id: "org_fixture_a" };
export const MEMBER_B = { subject: "user_fixture_a2", org_id: "org_fixture_a" };
export const ADMIN_IN_B = {
  subject: "user_fixture_a",
  org_id: "org_fixture_b",
};
export const NOW = Date.UTC(2026, 10, 30, 3);

export const api = {
  connect: publicApi.staffLine.transport.connect,
  remove: publicApi.staffLine.transport.remove,
  status: publicApi.staffLine.admin.status,
  linkedPeople: publicApi.staffLine.admin.linkedPeople,
  unlinkMember: publicApi.staffLine.admin.unlinkMember,
  setEnabled: publicApi.staffLine.admin.setEnabled,
  disconnect: publicApi.staffLine.admin.disconnect,
  context: publicApi.staffLine.self.context,
  confirmLink: publicApi.staffLine.self.confirmLink,
  unlink: publicApi.staffLine.self.unlink,
  claimWork: internal.staffLine.dispatch.claimWork,
  prepareWork: internal.staffLine.dispatch.prepareWork,
  authorizeDispatch: internal.staffLine.dispatch.authorizeDispatch,
  authorizeLinkIssue: internal.staffLine.dispatch.authorizeLinkIssue,
  enableForOrganization: internal.staffLine.provision.enableForOrganization,
  disableForOrganization: internal.staffLine.provision.disableForOrganization,
};
export function success<T extends { ok: boolean }>(
  result: T,
): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error("Expected success");
  return result as Extract<T, { ok: true }>;
}
export const keys = { channelSecret: SECRET, accessToken: ACCESS };
interface Line {
  replies: { replyToken: string; messages: unknown[] }[];
  replyStatus: number[];
  botInfo: boolean;
  bot: string;
  leaves: string[];
  linkTokens: number;
  duringLinkToken?: () => Promise<void>;
  /** The mocked USD/THB source's answer: a body, an HTTP status or an Error. */
  fx: unknown;
}

export const FX_BODY = {
  date: "2026-11-27",
  base: "USD",
  quote: "THB",
  rate: 33.5,
};

export function stubLine(): Line {
  const line: Line = {
    replies: [],
    replyStatus: [],
    botInfo: true,
    bot: BOT,
    leaves: [],
    linkTokens: 0,
    fx: FX_BODY,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      // The daily USD/THB rate (convex/chat/usdThbRate.ts); never the real API.
      if (url.href === FX_SOURCE_URL) {
        if (line.fx instanceof Error) throw line.fx;
        return typeof line.fx === "number"
          ? new Response(null, { status: line.fx })
          : Response.json(line.fx);
      }
      expect(url.origin).toBe("https://api.line.me");
      if (url.pathname === "/v2/bot/chat/loading/start")
        return Response.json({});
      if (url.pathname === "/v2/bot/info")
        return line.botInfo
          ? Response.json({
              userId: line.bot,
              basicId: "@staff",
              displayName: "Staff",
            })
          : new Response(null, { status: 401 });
      if (url.pathname.endsWith("/leave")) {
        expect(init?.method).toBe("POST");
        line.leaves.push(url.pathname);
        return Response.json({});
      }
      if (url.pathname.endsWith("/linkToken")) {
        line.linkTokens++;
        await line.duringLinkToken?.();
        return Response.json({ linkToken: "LinkHandle123" });
      }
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
  vi.stubEnv("STAFF_LINE_APP_ORIGIN", ORIGIN);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

export async function setup() {
  const line = stubLine();
  const world = await createConvexTenantWorld(MODULES);
  const auth = await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    extraGrants: { ORG_ADMIN: [CUSTOMER_LINE_PERMISSION.manageConnection] },
    extraRoles: [
      {
        key: "CHAT",
        permissionCodes: [CODE.warehouses.read, CODE.inventoryDashboard.read],
      },
    ],
  });
  const b = await seedSecondActorForOrgA(world, "CHAT");
  const t = world.t;
  await t.mutation(api.enableForOrganization, { orgId: world.orgA });
  return { t, world, line, auth, b };
}
export async function fixture({ enabled = true } = {}) {
  const { t, world, line, auth, b } = await setup();
  const membershipA = auth.identities.membershipA;
  const membershipB = b.membershipId;
  const connected = await t
    .withIdentity(ADMIN)
    .action(api.connect, { channelSecret: SECRET, accessToken: ACCESS });
  expect(connected.ok).toBe(true);
  if (enabled)
    await t.withIdentity(ADMIN).mutation(api.setEnabled, { enabled: true });
  const connection = await t.run(async (ctx) =>
    (await ctx.db.query("staffLineConnections").collect()).at(0)!,
  );
  let sequence = 0;
  const step = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
  };
  const drain = async () => {
    for (const ms of [1, 17_000, 40_000]) await step(ms);
  };
  const deliver = async (
    events: Record<string, unknown>[],
    {
      signature,
      destination = line.bot,
      key = connection.webhookKey,
    }: { signature?: string; destination?: string; key?: string } = {},
  ) => {
    const body = JSON.stringify({ destination, events });
    const response = await t.fetch(`/webhooks/staff-line/${key}`, {
      method: "POST",
      body,
      headers: {
        "x-line-signature":
          signature ??
          createHmac("sha256", SECRET).update(body).digest("base64"),
      },
    });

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
  const text = (lineUserId: string, value = "เมนู") =>
    event("message", lineUserId, {
      message: { id: "m1", type: "text", text: value },
    });
  const postback = (lineUserId: string, data: string) =>
    event("postback", lineUserId, { postback: { data } });
  const work = () => t.run((ctx) => ctx.db.query("staffLineWork").collect());
  const post = async (...args: Parameters<typeof deliver>) => {
    const result = await deliver(...args);
    await drain();
    return result;
  };
  const bindings = () =>
    t.run((ctx) => ctx.db.query("staffLineBindings").collect());
  const lastLinkRef = () => {
    const uri = /"uri":"([^"]+)"/.exec(
      JSON.stringify(line.replies.at(-1)),
    )![1]!;
    return new URL(uri).searchParams.get("ref")!;
  };
  /** Bind LINE_A to member A through the real flow. */
  const linkA = async () => {
    await post([text(LINE_A)]);
    const confirmed = await t
      .withIdentity(ADMIN)
      .mutation(api.confirmLink, { link: lastLinkRef(), replace: false });
    expect(success(confirmed).value.ok).toBe(true);
    const nonce = new URL(
      success(success(confirmed).value).redirectUrl,
    ).searchParams.get("nonce");
    await post([
      event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
    ]);
  };
  const bindDirectly = (lineUserId: string, membershipId: Id<"memberships">) =>
    t.run((ctx) =>
      ctx.db.insert("staffLineBindings", {
        orgId: world.orgA,
        connectionId: connection._id,
        lineUserId,
        membershipId,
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
    auth,
    b,
    connection,
    postback,
    membershipA,
    membershipB,
  };
}

export type Fixture = Awaited<ReturnType<typeof fixture>>;

export const uris = (reply: { messages: unknown[] }) =>
  [...JSON.stringify(reply).matchAll(/"uri":"([^"]+)"/g)].map((m) => m[1]!);
export const param = (uri: string, name: string) =>
  new URL(uri).searchParams.get(name)!;

/** Unbound tap → link card → confirm → signed accountLink ok. */
export async function link(f: Fixture, lineUserId = LINE_A, identity = ADMIN) {
  await f.post([f.text(lineUserId, "สวัสดี")]);
  const card = f.line.replies.at(-1)!;
  const [uri] = uris(card);
  expect(uri).toMatch(
    new RegExp(`^${ORIGIN}/line/link\\?ref=[A-Za-z0-9_-]{22}$`),
  );
  const ref = param(uri!, "ref");
  const confirmed = await f.t
    .withIdentity(identity)
    .mutation(api.confirmLink, { link: ref, replace: false });
  expect(success(confirmed).value.ok).toBe(true);
  const nonce = param(success(success(confirmed).value).redirectUrl, "nonce");
  return {
    ref,
    nonce,
    redirectUrl: success(success(confirmed).value).redirectUrl as string,
  };
}

export async function linked(f: Fixture) {
  const { nonce } = await link(f);
  await f.post([
    f.event("accountLink", LINE_A, { link: { result: "ok", nonce } }),
  ]);
}
