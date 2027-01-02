import { Buffer } from "node:buffer";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  ALICE,
  allowed,
  BOB,
  GROUP,
  joins,
  lineId,
  OTHER_GROUP,
  says,
} from "../fixtures/chats-world";
import { api, internal } from "../../convex/_generated/api";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
} from "../fixtures/convex-tenant-world";

/**
 * From two keys that somebody pastes to an answer in the customer's group,
 * through the same functions as the app, with a stand-in for LINE only.
 */
const MAIN = {
  bot: lineId("U", 0xa1),
  channelSecret: "signed-fixture-secret",
  accessToken: "fixture-access-token",
};
const SECOND = {
  bot: lineId("U", 0xa2),
  channelSecret: "other-fixture-secret",
  accessToken: "other-fixture-token",
};
const TEST_WORDS = expect.stringContaining("Yongkit") as string;
const modules = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../convex/**/*.ts",
      "!../../convex/_generated/**",
      "!../../convex/**/*.test.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../convex/", "../convex/"), load]),
);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("LINE_SECRETS_KEY", Buffer.alloc(32, 19).toString("base64"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function roundTrip() {
  /** LINE's accounts by the token that is good now. */
  const accounts = new Map([
    [MAIN.accessToken, MAIN.bot],
    [SECOND.accessToken, SECOND.bot],
  ]);
  const pushes: {
    bot: string;
    to: string;
    text: string;
    key: string | null;
  }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const request = new Request(input, init);
      const { origin, pathname } = new URL(request.url);
      expect(origin).toBe("https://api.line.me");
      const token = request.headers.get("authorization")!.slice(7);
      const bot = accounts.get(token);
      if (bot === undefined) return new Response("{}", { status: 401 });
      if (pathname === "/v2/bot/info")
        return Response.json({
          userId: bot,
          basicId: "@fixture",
          displayName: "Fixture OA",
          chatMode: "bot",
          markAsReadMode: "auto",
        });
      if (pathname.endsWith("/summary"))
        return Response.json({ groupName: "Dispatch" });
      if (pathname !== "/v2/bot/message/push") return Response.json({});
      const body = (await request.json()) as {
        to: string;
        messages: { text: string }[];
      };
      pushes.push({
        bot,
        to: body.to,
        text: body.messages[0]!.text,
        key: request.headers.get("x-line-retry-key"),
      });
      return Response.json(
        {},
        { headers: { "x-line-request-id": "fixture-accepted" } },
      );
    }),
  );
  const world = await createConvexTenantWorld(modules);
  await seedConvexAuthorization(world, { roleA: "ORG_ADMIN" });
  expect(
    await world.t.mutation(
      internal.customerLine.provision.grantOrgAdminLineAccess,
      { orgId: world.orgA },
    ),
  ).toEqual({ status: "upgraded", added: 4 });
  const user = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const customer = allowed(
    await user.mutation(api.customers.writes.createCustomer, {
      requestId: "line-customer",
      name: "Fixture customer",
    }),
  );
  if (!customer.ok) throw new Error("Expected to create the customer");
  const { chats, chatMessages, transport } = api.customerLine;
  const keysOf = ({ channelSecret, accessToken }: typeof MAIN) => ({
    channelSecret,
    accessToken,
  });
  const settle = async () => {
    for (let round = 0; round < 4; round += 1) {
      await vi.advanceTimersByTimeAsync(1);
      await world.t.finishInProgressScheduledFunctions();
    }
  };
  return {
    accounts,
    pushes,
    user,
    customerId: customer.customerId,
    settle,
    connect: async (account: typeof MAIN) =>
      allowed(await user.action(transport.connectPrimary, keysOf(account))),
    connectSecond: async () =>
      allowed(
        await user.action(
          internal.customerLine.transport.connectAdditional,
          keysOf(SECOND),
        ),
      ),
    /** LINE's call to an account, signed with a secret. */
    call: async (
      webhookPath: string,
      { bot, channelSecret }: typeof MAIN,
      events: readonly object[],
      signature?: string,
    ) => {
      const body = JSON.stringify({ destination: bot, events });
      const { status } = await world.t.fetch(webhookPath, {
        method: "POST",
        body,
        headers: {
          "x-line-signature":
            signature ??
            createHmac("sha256", channelSecret).update(body).digest("base64"),
        },
      });
      await settle();
      return status;
    },
    test: async (connectionId: string, chatId: string) =>
      allowed(
        await user.action(transport.testConnection, { connectionId, chatId }),
      ),
    chatId: (connectionId: string, line: string) =>
      world.t.run(
        async (ctx) =>
          (await ctx.db.query("customerLineChats").collect()).find(
            (chat) =>
              chat.connectionId === connectionId && chat.lineId === line,
          )!._id,
      ),
    all: async () =>
      allowed(await user.query(chats.list, { view: "ALL" })).page,
    link: async (chatId: string) => {
      const chat = allowed(await user.query(chats.get, { chatId }))!;
      return allowed(
        await user.mutation(chats.link, {
          chatId,
          expectedVersion: chat.version,
          customerId: customer.customerId,
        }),
      );
    },
    thread: async (chatId: string) =>
      allowed(await user.query(chatMessages.list, { chatId })).page,
    answer: async (chatId: string, text: string) =>
      allowed(
        await user.mutation(chatMessages.send, {
          chatId,
          clientId: crypto.randomUUID(),
          text,
        }),
      ),
  };
}

it("connects two accounts, proves them, and answers each customer where they wrote", async () => {
  const w = await roundTrip();
  const main = await w.connect(MAIN);
  const second = await w.connectSecond();
  expect(second.webhookPath).not.toBe(main.webhookPath);
  for (const secret of [MAIN.channelSecret, MAIN.accessToken, MAIN.bot])
    expect(JSON.stringify(main)).not.toContain(secret);
  expect(await w.call(main.webhookPath, MAIN, [], "invalid")).toBe(401);
  // Another account's secret, and another account's address.
  expect(
    await w.call(
      second.webhookPath,
      { ...SECOND, channelSecret: MAIN.channelSecret },
      [joins(OTHER_GROUP)],
    ),
  ).toBe(401);
  expect(await w.call(main.webhookPath, SECOND, [joins(OTHER_GROUP)])).toBe(
    401,
  );
  expect(await w.call(main.webhookPath, MAIN, [])).toBe(200);
  expect(
    await w.call(main.webhookPath, MAIN, [
      joins(GROUP),
      says("Where is the order?", { group: GROUP }),
      joins(OTHER_GROUP),
    ]),
  ).toBe(200);
  expect(await w.call(second.webhookPath, SECOND, [joins(OTHER_GROUP)])).toBe(
    200,
  );

  // Saved before the test, and only the chats of the first account are shown.
  const chatId = await w.chatId(main._id, GROUP);
  const mine = await w.chatId(main._id, OTHER_GROUP);
  const theirs = await w.chatId(second._id, OTHER_GROUP);
  const shown = await w.all();
  expect(shown.map(({ _id }) => _id).sort()).toEqual([chatId, mine].sort());
  expect(shown.find(({ _id }) => _id === chatId)).toMatchObject({
    state: "NEW",
    last: { text: "Where is the order?" },
  });
  expect(await w.link(chatId)).toBeNull();
  expect(await w.answer(chatId, "Too early")).toEqual({
    code: "LINE_CONNECTION_CLOSED",
  });

  // The test goes to a new chat of the same account.
  for (const [connectionId, target] of [
    [second._id, mine],
    [main._id, theirs],
    [main._id, chatId],
  ] as const)
    await expect(w.test(connectionId, target)).rejects.toThrow(
      /LINE_TEST_TARGET_UNAVAILABLE/,
    );
  expect(w.pushes).toEqual([]);
  expect(await w.test(second._id, theirs)).toBeNull();
  expect(await w.test(main._id, mine)).toBeNull();
  expect(w.pushes.splice(0)).toMatchObject([
    { bot: SECOND.bot, to: OTHER_GROUP, text: TEST_WORDS },
    { bot: MAIN.bot, to: OTHER_GROUP, text: TEST_WORDS },
  ]);

  // A person writes too, and each answer goes where the question came from.
  expect(
    await w.call(main.webhookPath, MAIN, [says("And mine?", { by: BOB })]),
  ).toBe(200);
  const personal = await w.chatId(main._id, BOB);
  expect(await w.answer(chatId, "It left today")).toHaveProperty("messageId");
  expect(await w.answer(personal, "Yours too")).toHaveProperty("messageId");
  await w.settle();
  expect(w.pushes).toEqual([
    {
      bot: MAIN.bot,
      to: GROUP,
      text: "It left today",
      key: expect.any(String),
    },
    { bot: MAIN.bot, to: BOB, text: "Yours too", key: expect.any(String) },
  ]);
  expect(new Set(w.pushes.map(({ key }) => key)).size).toBe(2);
  expect((await w.thread(chatId))[0]).toMatchObject({
    from: "STAFF",
    text: "It left today",
    state: "SENT",
  });
});

it("saves what customers write while the keys are changed, and answers only after a new test", async () => {
  const w = await roundTrip();
  const first = await w.connect(MAIN);
  const { webhookPath } = first;
  await w.call(webhookPath, MAIN, [
    joins(GROUP),
    says("One", { group: GROUP }),
    joins(OTHER_GROUP),
  ]);
  const chatId = await w.chatId(first._id, GROUP);
  const spare = await w.chatId(first._id, OTHER_GROUP);
  await w.test(first._id, spare);
  await w.link(chatId);
  const texts = async () =>
    (await w.thread(chatId)).map(({ text }) => text).reverse();

  // The same account with new keys: the old secret is worth nothing.
  const renewed = {
    bot: MAIN.bot,
    channelSecret: "rotated-fixture-secret",
    accessToken: "rotated-fixture-token",
  };
  w.accounts.delete(MAIN.accessToken);
  w.accounts.set(renewed.accessToken, MAIN.bot);
  const rotated = await w.connect(renewed);
  expect(rotated).toMatchObject({
    _id: first._id,
    webhookPath,
    state: "setup",
  });
  await vi.advanceTimersByTimeAsync(1);
  const during = [says("Two", { group: GROUP, by: ALICE })];
  expect(await w.call(webhookPath, MAIN, during)).toBe(401);
  expect(await w.call(webhookPath, renewed, during)).toBe(200);
  // LINE sends it again, and it is there once.
  expect(await w.call(webhookPath, renewed, during)).toBe(200);
  expect(await texts()).toEqual(["One", "Two"]);
  expect(await w.answer(chatId, "Not yet")).toEqual({
    code: "LINE_CONNECTION_CLOSED",
  });
  await w.test(rotated._id, spare);
  w.pushes.length = 0;
  expect(await w.answer(chatId, "Now")).toHaveProperty("messageId");
  await w.settle();
  expect(w.pushes).toMatchObject([{ to: GROUP, text: "Now" }]);

  // Switched off on purpose: nothing comes in until it is connected again.
  const { connection } = api.customerLine;
  expect(
    allowed(
      await w.user.mutation(connection.disconnectConnection, {
        connectionId: rotated._id,
      }),
    ),
  ).toBeNull();
  await vi.advanceTimersByTimeAsync(1);
  const late = [says("Three", { group: GROUP })];
  expect(await w.call(webhookPath, renewed, late)).toBe(404);
  expect(await w.connect(renewed)).toMatchObject({
    webhookPath,
    state: "setup",
  });
  expect(await w.call(webhookPath, renewed, late)).toBe(200);
  expect(await texts()).toEqual(["One", "Two", "Now", "Three"]);
});
