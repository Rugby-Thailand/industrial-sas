import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { convexTest } from "convex-test";
import { v } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import {
  internalMutation,
  internalQuery,
} from "../../convex/_generated/server";
import { WEBHOOK_PATH_PREFIX } from "../../convex/customerLine/policy";
import {
  decryptLineCredential,
  encryptLineCredential,
} from "../../convex/customerLine/transportCrypto";
import { LINE_MAX_WEBHOOK_BYTES } from "../../convex/customerLine/transportInput";
import { pushLineMessage } from "../../convex/customerLine/transportProvider";
import {
  ADMIN,
  fixture as staffLineFixture,
  keys as lineKeys,
} from "./staff-line-fixture";

const secret = "line-channel-secret-fixture";
const token = "line-access-token-fixture";
const secretsKey = Buffer.alloc(32, 37).toString("base64");
const bot = `U${"1".repeat(32)}`;
const sender = `U${"2".repeat(32)}`;
const group = `C${"3".repeat(32)}`;
const key = "a84c0023-05dd-4ee8-ae71-10643dab62fb";
const webhook = `${WEBHOOK_PATH_PREFIX}${key}`;
const text = { type: "text" as const, text: "Reviewed reply" };
const message = { to: group, messages: [text], retryKey: key };
const readinessTarget = { connectionId: "connection", chatId: "chat" };

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function webhookFixture() {
  vi.stubEnv("LINE_SECRETS_KEY", secretsKey);
  const secretCiphertext = await encryptLineCredential(
    secret,
    "channel-secret",
    secretsKey,
  );
  const processed = vi.fn();
  /** How many events of a call could not be saved. */
  const failed = vi.fn(() => 0);
  const lookup = vi.fn();
  const findConnection = internalQuery({
    args: { webhookKey: v.string() },
    handler: (_ctx, args) => {
      lookup(args.webhookKey);
      return args.webhookKey === key
        ? {
            _id: "connection",
            botUserId: bot,
            revision: 3,
            secretCiphertext,
            state: "setup",
          }
        : null;
    },
  });
  const acceptEvents = internalMutation({
    args: {
      connectionId: v.string(),
      destination: v.string(),
      revision: v.number(),
      events: v.array(v.any()),
    },
    handler: (_ctx, args) => {
      processed(args);
      return { status: "ok", failed: failed() };
    },
  });
  const test = convexTest({
    modules: {
      "../convex/_generated/server.js": async () => ({}),
      "../convex/http.ts": () => import("../../convex/http"),
      "../convex/customerLine/events.ts": async () => ({
        findConnection,
        acceptEvents,
      }),
    },
  });
  const post = (body: string, signature = sign(body)) =>
    test.fetch(webhook, {
      method: "POST",
      body,
      headers: { "x-line-signature": signature },
    });
  return { post, lookup, processed, failed };
}

function sign(body: string) {
  return createHmac("sha256", secret).update(body).digest("base64");
}

describe("signed LINE webhook", () => {
  it("verifies the exact bytes and the intended OA before accepting signed readiness proof", async () => {
    const { post, processed } = await webhookFixture();
    const empty = `{"destination":"${bot}", "events":[] }\n`;
    expect((await post(empty, sign(empty.trim()))).status).toBe(401);
    expect((await post('{"destination":"elsewhere","events":[]}')).status).toBe(
      401,
    );
    expect(processed).not.toHaveBeenCalled();
    expect((await post(empty)).status).toBe(200);
    expect(processed).toHaveBeenCalledExactlyOnceWith({
      connectionId: "connection",
      destination: bot,
      revision: 3,
      events: [],
    });
  });

  it("passes on what customers write, and only what it needs of it", async () => {
    const { post, processed } = await webhookFixture();
    const timestamp = Date.now();
    const source = { type: "group", groupId: group, userId: sender };
    const wrote = {
      type: "message",
      webhookEventId: "in-group",
      timestamp,
      source,
      replyToken: "free-answer",
      message: {
        id: "sender-message",
        type: "text",
        text: "ขอทราบสถานะงาน",
        quoteToken: "not needed",
      },
    };
    const events = [
      wrote,
      {
        ...wrote,
        webhookEventId: "direct",
        source: { type: "user", userId: sender },
        message: {
          id: "photo",
          type: "image",
          contentProvider: { type: "line" },
        },
      },
      { ...wrote, webhookEventId: "standby", mode: "standby" },
      {
        ...wrote,
        webhookEventId: "room",
        source: { type: "room", roomId: "R1" },
      },
      { ...wrote, webhookEventId: undefined },
      null,
      {
        type: "join",
        webhookEventId: "joined",
        timestamp: timestamp - 1,
        source,
        groupName: "untrusted",
      },
      {
        type: "unsend",
        webhookEventId: "unsent",
        timestamp: timestamp + 1,
        source,
        unsend: { messageId: "sender-message" },
      },
    ];
    expect(
      (await post(JSON.stringify({ destination: bot, events }))).status,
    ).toBe(200);
    const inGroup = { kind: "GROUP", lineId: group, senderId: sender };
    expect(processed).toHaveBeenCalledExactlyOnceWith({
      connectionId: "connection",
      destination: bot,
      revision: 3,
      // In the order of LINE's clock, whatever order they came in.
      events: [
        {
          ...inGroup,
          type: "join",
          eventId: "joined",
          timestamp: timestamp - 1,
        },
        {
          ...inGroup,
          type: "message",
          eventId: "in-group",
          timestamp,
          replyToken: "free-answer",
          messageId: "sender-message",
          message: { kind: "TEXT", text: wrote.message.text },
        },
        {
          kind: "PERSON",
          lineId: sender,
          senderId: sender,
          type: "message",
          eventId: "direct",
          timestamp,
          replyToken: "free-answer",
          messageId: "photo",
          message: { kind: "IMAGE", file: { atLine: true } },
        },
        {
          ...inGroup,
          type: "unsend",
          eventId: "unsent",
          timestamp: timestamp + 1,
          messageId: "sender-message",
        },
      ],
    });
  });

  it("asks LINE to send a call again when one of its events was not saved", async () => {
    const { post, failed } = await webhookFixture();
    const body = `{"destination":"${bot}","events":[]}`;
    failed.mockReturnValueOnce(1);
    expect((await post(body)).status).toBe(503);
    expect((await post(body)).status).toBe(200);
  });

  it("rejects unsigned and oversized requests before a route lookup", async () => {
    const { post, lookup, processed } = await webhookFixture();
    expect((await post("{}", "invalid")).status).toBe(401);
    expect((await post("a".repeat(LINE_MAX_WEBHOOK_BYTES + 1))).status).toBe(
      413,
    );
    expect(lookup).not.toHaveBeenCalled();
    expect(processed).not.toHaveBeenCalled();
  });
});

describe("LINE provider boundary", () => {
  it("pushes to a group with the key that LINE knows a second try by", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        new Response(null, {
          status: 409,
          headers: {
            "x-line-request-id": "retry-request",
            "x-line-accepted-request-id": "original-request",
          },
        }),
      );
    vi.stubGlobal("fetch", fetch);
    expect(await pushLineMessage(token, message)).toEqual({ state: "unknown" });
    expect(await pushLineMessage(token, message)).toEqual({
      state: "accepted",
      acceptedRequestId: "original-request",
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [url, options] of fetch.mock.calls) {
      const request = new Request(url, options);
      expect(request.url).toBe("https://api.line.me/v2/bot/message/push");
      expect(request.headers.get("authorization")).toBe(`Bearer ${token}`);
      expect(request.headers.get("x-line-retry-key")).toBe(key);
      expect(request.redirect).toBe("error");
      expect(await request.json()).toEqual({ to: group, messages: [text] });
    }
  });

  it("says apart what LINE refused, what it may have, and what can go later", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("fetch", fetch);
    const answers = [
      [403, {}, { state: "failed" }],
      [401, {}, { state: "failed", unauthorized: true }],
      [408, {}, { state: "unknown" }],
      // Already sent, without a word about which request did it.
      [409, {}, { state: "unknown" }],
      [429, {}, { state: "rate_limited" }],
      [
        429,
        { message: "You have reached your monthly limit." },
        { state: "rate_limited", monthlyLimit: true },
      ],
    ] as const;
    for (const [status, body, result] of answers) {
      fetch.mockResolvedValueOnce(Response.json(body, { status }));
      expect(await pushLineMessage(token, message)).toEqual(result);
    }
    fetch.mockRejectedValueOnce(new Error("simulated connection reset"));
    expect(await pushLineMessage(token, message)).toEqual({ state: "unknown" });
  });

  it("sends nothing that LINE would refuse, or that is for nobody", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("fetch", fetch);
    const image = (originalContentUrl: string) => ({
      type: "image" as const,
      originalContentUrl,
      previewImageUrl: "https://files.test/small",
    });
    for (const wrong of [
      { to: "everybody" },
      { retryKey: "again" },
      { messages: [] },
      { messages: Array.from({ length: 6 }, () => text) },
      { messages: [{ type: "text" as const, text: " " }] },
      { messages: [image("http://files.test/open")] },
    ])
      expect(await pushLineMessage(token, { ...message, ...wrong })).toEqual({
        state: "failed",
      });
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(Response.json({}));
    expect(
      await pushLineMessage(token, {
        ...message,
        to: sender,
        messages: [image("https://files.test/whole")],
      }),
    ).toEqual({ state: "accepted" });
  });

  it("aborts a stalled provider call and marks its acceptance unknown", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () =>
            reject(options.signal?.reason),
          );
        }),
    );
    vi.stubGlobal("fetch", fetch);
    const result = pushLineMessage(token, message);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toEqual({ state: "unknown" });
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("seals credentials with randomized encryption and binds ciphertext to the credential type", async () => {
    const encrypted = await encryptLineCredential(
      token,
      "access-token",
      secretsKey,
    );
    expect(encrypted).not.toContain(token);
    expect(
      await encryptLineCredential(token, "access-token", secretsKey),
    ).not.toBe(encrypted);
    expect(
      await decryptLineCredential(encrypted, "access-token", secretsKey),
    ).toBe(token);
    await expect(
      decryptLineCredential(encrypted, "channel-secret", secretsKey),
    ).rejects.toThrow();
    await expect(
      decryptLineCredential(encrypted, "access-token", undefined),
    ).rejects.toThrow();
  });
});

async function readinessFixture() {
  vi.stubEnv("LINE_SECRETS_KEY", secretsKey);
  const tokenCiphertext = await encryptLineCredential(
    token,
    "access-token",
    secretsKey,
  );
  const actor = { orgId: "trustedorg", actorId: "staffactor" };
  const target = vi.fn(
    async (): Promise<{
      to: string;
      tokenCiphertext: string;
      revision: number;
      chatVersion: number;
    } | null> => ({
      to: group,
      tokenCiphertext,
      revision: 3,
      chatVersion: 2,
    }),
  );
  const recordProof = vi.fn();
  const testArgs = {
    orgId: v.string(),
    actorId: v.string(),
    connectionId: v.string(),
    chatId: v.string(),
  };
  const t = convexTest({
    modules: {
      "../convex/_generated/server.js": async () => ({}),
      "../convex/customerLine/transport.ts": () =>
        import("../../convex/customerLine/transport"),
      "../convex/customerLine/setup.ts": async () => ({
        authorizeConnection: internalQuery({
          args: {},
          handler: async (ctx) =>
            (await ctx.auth.getUserIdentity())?.subject === "staff"
              ? actor
              : null,
        }),
        readConnectionTest: internalQuery({
          args: testArgs,
          handler: (_ctx, args) => {
            expect(args).toEqual({ ...actor, ...readinessTarget });
            return target();
          },
        }),
        finishConnectionTest: internalMutation({
          args: { ...testArgs, revision: v.number(), chatVersion: v.number() },
          handler: (_ctx, args) => {
            recordProof(args);
            return true;
          },
        }),
      }),
    },
  });
  return { t, actor, target, recordProof };
}

describe("LINE readiness action", () => {
  it("denies unauthorized callers and skips a chat that changed before the send", async () => {
    const { t, target, recordProof } = await readinessFixture();
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("fetch", fetch);
    const action = api.customerLine.transport.testConnection;
    expect(await t.action(action, readinessTarget)).toMatchObject({
      ok: false,
    });
    expect(
      await t
        .withIdentity({ subject: "viewer" })
        .action(action, readinessTarget),
    ).toMatchObject({ ok: false });
    expect(target).not.toHaveBeenCalled();

    const initial = await target();
    target.mockClear();
    target.mockResolvedValueOnce(initial).mockResolvedValueOnce(null);
    await expect(
      t.withIdentity({ subject: "staff" }).action(action, readinessTarget),
    ).rejects.toThrow("LINE_TEST_TARGET_UNAVAILABLE");
    expect(target).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
    expect(recordProof).not.toHaveBeenCalled();
  });

  it("sends only the neutral test to the selected chat and records proof on acceptance", async () => {
    const { t, actor, recordProof } = await readinessFixture();
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const staff = t.withIdentity({ subject: "staff" });
    const action = api.customerLine.transport.testConnection;
    await expect(staff.action(action, readinessTarget)).rejects.toThrow(
      "LINE_TEST_UNCONFIRMED",
    );
    expect(recordProof).not.toHaveBeenCalled();
    expect(await staff.action(action, readinessTarget)).toMatchObject({
      ok: true,
      value: null,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetch.mock.calls) {
      expect(await new Request(url, init).json()).toEqual({
        to: group,
        messages: [
          { type: "text", text: "ข้อความทดสอบการเชื่อมต่อ LINE จาก Yongkit" },
        ],
      });
    }
    expect(recordProof).toHaveBeenCalledExactlyOnceWith({
      ...actor,
      ...readinessTarget,
      revision: 3,
      chatVersion: 2,
    });
  });
});

describe("LINE account conflicts", () => {
  it("names the conflict when Customer LINE connects the LINE account Staff LINE uses", async () => {
    const f = await staffLineFixture();
    await expect(
      f.t
        .withIdentity(ADMIN)
        .action(api.customerLine.transport.connectPrimary, lineKeys),
    ).rejects.toThrow(/BOT_CONFLICT/);
  });
});
