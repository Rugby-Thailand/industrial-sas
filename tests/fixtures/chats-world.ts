import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { WEBHOOK_PATH_PREFIX } from "../../convex/customerLine/policy";
import { encryptLineCredential } from "../../convex/customerLine/transportCrypto";
import type * as PhotoStorage from "../../convex/lib/ticketPhotoStorage";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  seedSecondActorForOrgA,
  type ConvexAuthorizationOptions,
  type ConvexTenantWorld,
} from "./convex-tenant-world";

/**
 * The chats with customers, from LINE's signed event to the message that goes
 * back. LINE and the storage of files are stand-ins for `fetch`; nothing
 * leaves the test. Import this file before any Convex module.
 */
export const START = Date.UTC(2027, 0, 4, 3);
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const SITE = "https://fixture.convex.site";
const KEY = Buffer.alloc(32, 41).toString("base64");
const TOKEN = "line-access-token-fixture";
const SECRET = "line-channel-secret-fixture";

export const lineId = (prefix: "U" | "C", seed: number) =>
  `${prefix}${seed.toString(16).padStart(32, "0")}`;
export const GROUP = lineId("C", 1);
export const OTHER_GROUP = lineId("C", 2);
export const ALICE = lineId("U", 0x11);
export const BOB = lineId("U", 0x12);

/** What is in storage, by key. */
const stored = vi.hoisted(
  () => new Map<string, { type: string; size: number; bytes: ArrayBuffer }>(),
);
const deleted = vi.hoisted(() => [] as string[]);
vi.mock("../../convex/lib/ticketPhotoStorage", async (importOriginal) => ({
  ...(await importOriginal<typeof PhotoStorage>()),
  deleteTicketPhoto: async (_ctx: unknown, key: string) => {
    deleted.push(key);
    stored.delete(key);
  },
}));

/** Everything that Convex can start by its name. */
export const modules = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../convex/**/*.ts",
      "!../../convex/_generated/**",
      "!../../convex/**/*.test.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../convex/", "../convex/"), load]),
);

export type Reply = () => Response | Promise<Response>;
export const status =
  (code: number, message = ""): Reply =>
  () =>
    Response.json({ message }, { status: code });
export const reset: Reply = () => Promise.reject(new Error("connection reset"));
/** An answer that waits until the test lets it go. */
export function held(reply: Reply) {
  let go!: () => void;
  const open = new Promise<void>((resolve) => (go = resolve));
  let asked!: () => void;
  const arrived = new Promise<void>((resolve) => (asked = resolve));
  return {
    reply: async () => {
      asked();
      await open;
      return reply();
    },
    arrived,
    go: () => go(),
  };
}

type Part = {
  type: string;
  text?: string;
  originalContentUrl?: string;
  previewImageUrl?: string;
  altText?: string;
  template?: {
    text: string;
    actions: { label: string; data: string }[];
  };
};
type Push = { to: string; messages: Part[]; key: string };

function fakeServers() {
  const pushes: Push[] = [];
  /** What the customer sees, each key once. */
  const arrived: Push[] = [];
  const replies: { token: string; text: string }[] = [];
  const asked: string[] = [];
  const left: string[] = [];
  const names = new Map<string, string>([
    [GROUP, "Dispatch"],
    [ALICE, "Alice"],
    [BOB, "Bob"],
  ]);
  const month = { quota: { type: "limited", value: 300 } as object, used: 0 };
  /** Answers instead of the usual one, in order, by what is asked. */
  const answers = {
    push: [] as Reply[],
    reply: [] as Reply[],
    name: [] as Reply[],
    leave: [] as Reply[],
    content: [] as Reply[],
    store: [] as Reply[],
  };
  /** Files at LINE, by the ID of their message. */
  const files = new Map<string, Reply>();
  const next = async (
    from: keyof typeof answers,
    usual: () => Response | Promise<Response>,
  ) => (answers[from].shift() ?? usual)();
  const nameOf = (id: string, field: string) =>
    next("name", () =>
      names.has(id)
        ? Response.json({ [field]: names.get(id) })
        : new Response("{}", { status: 404 }),
    );

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const request = new Request(input, init);
      const { hostname, pathname } = new URL(request.url);
      if (hostname === "files-test.account.r2.test") {
        const key = decodeURIComponent(pathname.slice(1));
        if (request.method === "PUT") {
          const bytes = await request.arrayBuffer();
          return await next("store", () => {
            stored.set(key, {
              type: request.headers.get("content-type")!,
              size: bytes.byteLength,
              bytes,
            });
            return new Response(null);
          });
        }
        const file = stored.get(key);
        return file
          ? new Response(file.bytes, {
              headers: { "content-type": file.type, "x-amz-id": "not for you" },
            })
          : new Response("<Error/>", { status: 404 });
      }
      expect(request.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
      if (hostname === "api-data.line.me") {
        const messageId = pathname.split("/").at(-2)!;
        asked.push(pathname);
        return await next(
          "content",
          files.get(messageId) ?? (() => new Response("{}", { status: 404 })),
        );
      }
      expect(hostname).toBe("api.line.me");
      if (pathname === "/v2/bot/message/push") {
        const body = (await request.json()) as Omit<Push, "key">;
        const push = { ...body, key: request.headers.get("x-line-retry-key")! };
        pushes.push(push);
        return await next("push", () => {
          if (arrived.some(({ key }) => key === push.key))
            return new Response("{}", {
              status: 409,
              headers: { "x-line-accepted-request-id": "first-request" },
            });
          arrived.push(push);
          return Response.json(
            {},
            { headers: { "x-line-request-id": "first-request" } },
          );
        });
      }
      if (pathname === "/v2/bot/message/reply") {
        const body = (await request.json()) as {
          replyToken: string;
          messages: { text: string }[];
        };
        return await next("reply", () => {
          replies.push({
            token: body.replyToken,
            text: body.messages[0]!.text,
          });
          return Response.json({});
        });
      }
      if (pathname === "/v2/bot/message/quota")
        return Response.json(month.quota);
      if (pathname === "/v2/bot/message/quota/consumption")
        return Response.json({ totalUsage: month.used });
      if (pathname.endsWith("/members/count"))
        return Response.json({ count: 4 });
      asked.push(pathname);
      if (pathname.endsWith("/leave"))
        return await next("leave", () => {
          left.push(pathname.split("/").at(-2)!);
          return Response.json({});
        });
      if (pathname.endsWith("/summary"))
        return await nameOf(pathname.split("/").at(-2)!, "groupName");
      return await nameOf(pathname.split("/").at(-1)!, "displayName");
    }),
  );
  /** LINE takes the message, and the answer is lost on the way back. */
  const lost: Reply = () => {
    arrived.push(pushes.at(-1)!);
    return reset();
  };
  return {
    pushes,
    arrived,
    replies,
    asked,
    left,
    names,
    month,
    answers,
    files,
    lost,
    stored: stored as ReadonlyMap<
      string,
      { type: string; size: number; bytes: ArrayBuffer }
    >,
    deleted: deleted as readonly string[],
    /** What a browser does with an address to upload to. */
    put: (url: string, type: string, size: number) =>
      fetch(url, {
        method: "PUT",
        headers: { "content-type": type },
        body: new Uint8Array(size),
      }),
  };
}
export type Servers = ReturnType<typeof fakeServers>;

/** Call once in a test file. What it gives is new for every test. */
export function withFakeServers() {
  const current = {} as { servers: Servers };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    for (const [name, value] of Object.entries({
      LINE_SECRETS_KEY: KEY,
      CONVEX_SITE_URL: SITE,
      STAFF_LINE_APP_ORIGIN: "https://app.test",
      R2_ENDPOINT: "https://account.r2.test",
      R2_BUCKET: "files-test",
      R2_ACCESS_KEY_ID: "test-access-key",
      R2_SECRET_ACCESS_KEY: "test-secret-key",
    }))
      vi.stubEnv(name, value);
    stored.clear();
    deleted.length = 0;
    current.servers = fakeServers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  return current;
}

let sequence = 0;
/** LINE's events. Every one has an ID of its own, unless it is given. */
const nextId = () => String(600_000_000_000 + (sequence += 1));
export type Event = Record<string, unknown> & { timestamp: number };
interface From {
  /** A group, and who wrote there; without a group: a chat with that person. */
  readonly group?: string;
  /** Null: LINE does not say who. */
  readonly by?: string | null;
  readonly at?: number;
  readonly id?: string;
}
const event = (
  type: string,
  { group, by = ALICE, at = Date.now() }: From,
  fields: object,
): Event => ({
  type,
  mode: "active",
  timestamp: at,
  webhookEventId: `01H${nextId()}`,
  deliveryContext: { isRedelivery: false },
  replyToken: `reply-${nextId()}`,
  source:
    group === undefined
      ? { type: "user", userId: by }
      : { type: "group", groupId: group, ...(by ? { userId: by } : {}) },
  ...fields,
});
const withoutReply = ({ replyToken: _replyToken, ...rest }: Event) =>
  rest as Event;
export const sends = (message: object, from: From = {}) =>
  event("message", from, {
    message: { id: from.id ?? nextId(), quoteToken: "q", ...message },
  });
export const says = (text: string, from: From = {}) =>
  sends({ type: "text", text }, from);
/** Somebody presses the button of a message. */
export const presses = (data: string, from: From = {}) =>
  event("postback", from, { postback: { data } });
export const edits = (id: string, text: string, from: From = {}) =>
  event("messageEdited", from, { message: { id, type: "text", text } });
export const unsends = (messageId: string, from: From = {}) =>
  withoutReply(event("unsend", from, { unsend: { messageId } }));
export const joins = (group = GROUP, at?: number) =>
  event("join", { group, by: null, ...(at === undefined ? {} : { at }) }, {});
export const leaves = (group = GROUP, at?: number) =>
  withoutReply(
    event(
      "leave",
      { group, by: null, ...(at === undefined ? {} : { at }) },
      {},
    ),
  );
export const follows = (by = ALICE, at?: number) =>
  event("follow", { by, ...(at === undefined ? {} : { at }) }, {});
export const blocks = (by = ALICE, at?: number) =>
  withoutReply(
    event("unfollow", { by, ...(at === undefined ? {} : { at }) }, {}),
  );

type Answer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly denial?: unknown };
/** What an allowed call answered. */
export function allowed<T>(answer: Answer<T>): T {
  if (!answer.ok) throw new Error(`Denied: ${JSON.stringify(answer.denial)}`);
  return answer.value;
}

const BOTS = { a: lineId("U", 0xa), b: lineId("U", 0xb) };
const WEBHOOK_KEYS = {
  a: "00000000-0000-4000-8000-00000000000a",
  b: "00000000-0000-4000-8000-00000000000b",
};
/** The seeded role that may do everything in Customer LINE. */
const ADMIN = "ORG_ADMIN";

export async function chatsWorld(options: ConvexAuthorizationOptions = {}) {
  const world = await createConvexTenantWorld(modules);
  const authorization = await seedConvexAuthorization(world, {
    roleA: ADMIN,
    ...options,
  });
  return { ...(await chatsIn(world)), authorization };
}

/**
 * Two businesses, each with a LINE account that is on. `admin` and `second`
 * are two people of A who may do everything with its chats; `other` is B's.
 * The world has to know all `modules`.
 */
export async function chatsIn(world: ConvexTenantWorld) {
  const { t, orgA, orgB } = world;
  for (const orgId of [orgA, orgB])
    await t.mutation(internal.customerLine.provision.grantOrgAdminLineAccess, {
      orgId,
    });
  const colleague = await seedSecondActorForOrgA(world, ADMIN);
  const [sealedVerifier, sealedSender] = await Promise.all([
    encryptLineCredential(SECRET, "channel-secret", KEY),
    encryptLineCredential(TOKEN, "access-token", KEY),
  ]);
  const connect = (orgId: Id<"organizations">, which: "a" | "b") =>
    t.run(async (ctx) => {
      const account = {
        webhookKey: WEBHOOK_KEYS[which],
        botUserId: BOTS[which],
      };
      const connectionId = await ctx.db.insert("customerLineConnections", {
        orgId,
        ...account,
        basicId: "@fixture",
        name: "Fixture OA",
        state: "active",
        primary: true,
        revision: 1,
        sealedVerifier,
        sealedSender,
        identityVerifiedAt: 0,
        webhookVerifiedAt: 0,
        testSentAt: 0,
        updatedAt: 0,
        updatedByUserId: world.userA,
      });
      await ctx.db.insert("customerLineRoutes", {
        ...account,
        ownerOrganizationId: orgId,
        connectionId,
      });
      return connectionId;
    });
  const connectionId = await connect(orgA, "a");
  const connectionB = await connect(orgB, "b");
  const as = (subject: string, org: "a" | "b") =>
    t.withIdentity({ subject, org_id: `org_fixture_${org}` });
  const admin = as("user_fixture_a", "a");
  const second = as(colleague.clerkUserId, "a");
  const other = as("user_fixture_a", "b");

  /** LINE's call, signed. */
  const call = (events: readonly object[], which: "a" | "b" = "a") => {
    const body = JSON.stringify({ destination: BOTS[which], events });
    return t.fetch(`${WEBHOOK_PATH_PREFIX}${WEBHOOK_KEYS[which]}`, {
      method: "POST",
      body,
      headers: {
        "x-line-signature": createHmac("sha256", SECRET)
          .update(body)
          .digest("base64"),
      },
    });
  };
  const step = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  const planned = () =>
    t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect()).filter(
        ({ state }) => state.kind === "inProgress" || state.kind === "pending",
      ),
    );
  /** The next run of a planned action never starts, as Convex tries it once. */
  const lose = (name: string) =>
    t.run(async (ctx) => {
      const [next] = (
        await ctx.db.system.query("_scheduled_functions").collect()
      )
        .filter((run) => run.name === name && run.state.kind === "pending")
        .sort((a, b) => a.scheduledTime - b.scheduledTime);
      await ctx.scheduler.cancel(next!._id);
    });
  /** The work that starts at once, and what that starts at once. */
  const now = async () => {
    let due = "";
    for (let round = 0; round < 60; round += 1) {
      const before = due;
      due = (await planned())
        .filter(({ scheduledTime }) => scheduledTime <= Date.now())
        .map(({ name, state }) => `${name} ${state.kind}`)
        .join();
      if (!due) return;
      // A stand-in timer that is set while time moves waits one millisecond.
      await step(due === before ? 1 : 0);
    }
    throw new Error(`Work that starts at once never ends: ${due}`);
  };
  /**
   * Let time pass, with everything that is due in it, one time after the
   * other: a call to LINE ends before time moves on, as it has a limit too.
   */
  const pass = async (ms: number) => {
    const until = Date.now() + ms;
    for (let round = 0; round < 200; round += 1) {
      await now();
      const next = Math.min(
        until,
        ...(await planned()).map(({ scheduledTime }) => scheduledTime),
      );
      if (Date.now() >= until) return;
      await step(Math.max(1, next - Date.now()));
    }
    throw new Error("Time never gets there");
  };
  /** Events arrive, and what follows at once is done. */
  const hear = async (...events: readonly object[]) => {
    const response = await call(events);
    expect(response.status).toBe(200);
    await now();
  };

  const rows = <
    Table extends
      | "customerLineChats"
      | "customerLineMessages"
      | "customerLinePeople"
      | "customerLineEvents"
      | "customerLineUploads"
      | "customerLineFileRoutes",
  >(
    table: Table,
  ) => t.run((ctx) => ctx.db.query(table).collect());
  const chatRow = async (line: string = GROUP) =>
    (await rows("customerLineChats")).find(
      ({ lineId: id, orgId }) => id === line && orgId === orgA,
    )!;
  const messages = async (line: string = GROUP) => {
    const { _id } = await chatRow(line);
    return (await rows("customerLineMessages"))
      .filter(({ chatId }) => chatId === _id)
      .sort((a, b) => a.at - b.at);
  };
  type ChatChange = {
    [Key in keyof Omit<Doc<"customerLineChats">, "_id" | "_creationTime">]?:
      Doc<"customerLineChats">[Key] | undefined;
  };
  const change = async (fields: ChatChange, line: string = GROUP) => {
    const { _id } = await chatRow(line);
    await t.run((ctx) =>
      ctx.db.patch(_id, fields as Partial<Doc<"customerLineChats">>),
    );
  };
  let customers = 0;
  const customer = (name: string, orgId: Id<"organizations"> = orgA) =>
    t.run((ctx) =>
      ctx.db.insert("customers", {
        orgId,
        code: `C-${(customers += 1)}`,
        name,
        normalizedName: name.toLowerCase(),
        status: "ACTIVE",
        version: 1,
        createdAt: 0,
        updatedAt: 0,
        createdByUserId: world.userA,
        updatedByUserId: world.userA,
      }),
    );

  const line = api.customerLine;
  type Actor = typeof admin;
  const look = async (chatId: string, actor: Actor = admin) =>
    allowed(await actor.query(line.chats.get, { chatId }));
  const thread = async (chatId: string, actor: Actor = admin) =>
    allowed(await actor.query(line.chatMessages.list, { chatId })).page;
  const list = async (
    view: "NEEDS_YOU" | "FOLLOW_UP" | "ALL" | "NOT_CUSTOMER",
    actor: Actor = admin,
  ) => allowed(await actor.query(line.chats.list, { view })).page;
  /** One tap on "Send", with what is on the screen now. */
  const answer = async (
    chatId: string,
    fields: {
      text?: string;
      fileIds?: Id<"customerLineUploads">[];
      clientId?: string;
      seen?: Id<"customerLineMessages"> | undefined;
      remindAt?: number;
    } = {},
    actor: Actor = admin,
  ) => {
    const { seen, ...rest } = {
      seen: (await thread(chatId, actor))[0]?._id,
      ...fields,
    };
    return allowed(
      await actor.mutation(line.chatMessages.send, {
        chatId,
        clientId: crypto.randomUUID(),
        ...(rest.text === undefined && rest.fileIds === undefined
          ? { text: "On its way." }
          : {}),
        ...(seen === undefined ? {} : { seen }),
        ...rest,
      }),
    );
  };
  /** A group wrote once, and staff said whose it is. */
  const link = async (
    customerId: Id<"customers">,
    group = GROUP,
    actor: Actor = admin,
  ) => {
    await hear(joins(group), says("Where is my order?", { group }));
    const { _id: chatId, version } = await chatRow(group);
    expect(
      allowed(
        await actor.mutation(line.chats.link, {
          chatId,
          expectedVersion: version,
          customerId,
        }),
      ),
    ).toBeNull();
    return { chatId, customerId };
  };
  const linked = async (name = "Siam Foods", actor: Actor = admin) =>
    link(await customer(name), GROUP, actor);
  return {
    ...world,
    colleague,
    connectionId,
    connectionB,
    admin,
    second,
    other,
    call,
    lose,
    hear,
    pass,
    now,
    rows,
    chatRow,
    messages,
    change,
    customer,
    look,
    thread,
    list,
    answer,
    link,
    linked,
  };
}
export type ChatsWorld = Awaited<ReturnType<typeof chatsWorld>>;
