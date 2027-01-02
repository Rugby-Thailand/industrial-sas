import { describe, expect, it } from "vitest";

import {
  ALICE,
  allowed,
  blocks,
  BOB,
  chatsWorld,
  DAY,
  edits,
  follows,
  GROUP,
  held,
  HOUR,
  joins,
  leaves,
  lineId,
  MINUTE,
  OTHER_GROUP,
  says,
  sends,
  START,
  status,
  unsends,
  withFakeServers,
} from "../fixtures/chats-world";
import { api } from "../../convex/_generated/api";
import { LIMITS } from "../../convex/customerLine/policy";

/** What customers write, from LINE's signed call to the chats staff see. */
const fake = withFakeServers();
const inGroup = { group: GROUP };

describe("what is saved", () => {
  it("keeps every kind of message, from a group and from one person, before anybody linked the chat", async () => {
    const w = await chatsWorld();
    await w.hear(
      joins(),
      says("Where is my order?", { ...inGroup, at: START - 9 }),
      sends(
        {
          type: "sticker",
          packageId: "1",
          stickerId: "2",
          keywords: ["thanks", "ok", "bye", "more"],
        },
        { ...inGroup, by: BOB, at: START - 8 },
      ),
      sends(
        {
          type: "location",
          title: "Gate 3",
          address: "Rayong",
          latitude: 12.7,
          longitude: 101.1,
        },
        { ...inGroup, at: START - 7 },
      ),
      sends({ type: "made later by LINE" }, { ...inGroup, at: START - 6 }),
      says("Hello from me alone", { at: START - 5 }),
    );
    const { _id: chatId } = await w.chatRow();
    expect((await w.thread(chatId)).reverse()).toMatchObject([
      { kind: "TEXT", text: "Where is my order?", by: "Alice", mine: false },
      { kind: "STICKER", text: "thanks, ok, bye", by: "Bob" },
      {
        kind: "PLACE",
        place: {
          title: "Gate 3",
          address: "Rayong",
          latitude: 12.7,
          longitude: 101.1,
        },
      },
      { kind: "OTHER" },
    ]);
    const [needsGroup, needsPerson] = await w.list("NEEDS_YOU");
    expect(needsGroup).toMatchObject({
      kind: "GROUP",
      state: "NEW",
      lineName: "Dispatch",
      waitingSince: START - 9,
      last: { kind: "OTHER", at: START - 6, by: "Alice" },
    });
    expect(needsPerson).toMatchObject({
      kind: "PERSON",
      lineName: "Alice",
      waitingSince: START - 5,
      last: { text: "Hello from me alone" },
    });
  });

  it("tells the screens no ID of LINE's, and another business nothing", async () => {
    const w = await chatsWorld();
    await w.hear(joins(), says("Where is my order?", inGroup));
    const { _id: chatId } = await w.chatRow();
    const shown = JSON.stringify([
      await w.list("ALL"),
      await w.look(chatId),
      await w.thread(chatId),
      allowed(
        await w.admin.query(api.customerLine.connection.getPrimaryConnection),
      ),
    ]);
    expect(shown).toContain("Where is my order?");
    const [message] = await w.messages();
    for (const secret of [GROUP, ALICE, message!.lineMessageId!, "sealed"])
      expect(shown).not.toContain(secret);
    // The other business has an account of its own, and its own empty list.
    expect(await w.list("ALL", w.other)).toEqual([]);
    const theirs = { chatId };
    for (const read of [api.customerLine.chats.get] as const) {
      const answer = await w.other.query(read, theirs);
      expect(answer.ok ? answer.value : null).toBeNull();
    }
    const messages = await w.other.query(
      api.customerLine.chatMessages.list,
      theirs,
    );
    expect(messages.ok ? messages.value.page : []).toEqual([]);
  });

  it("keeps the same group on two accounts as two chats", async () => {
    const w = await chatsWorld();
    await w.hear(says("To A", inGroup));
    expect((await w.call([says("To B", inGroup)], "b")).status).toBe(200);
    await w.now();
    expect(await w.rows("customerLineChats")).toHaveLength(2);
    expect((await w.list("ALL")).map(({ last }) => last?.text)).toEqual([
      "To A",
    ]);
    expect(
      (await w.list("ALL", w.other)).map(({ last }) => last?.text),
    ).toEqual(["To B"]);
  });

  it("keeps a text of LINE's full length whole, and one with half an emoji", async () => {
    const w = await chatsWorld();
    const long = "ก".repeat(5_000);
    await w.hear(
      says(long, { ...inGroup, at: START - 2 }),
      // Convex takes no half of a pair, and would refuse the whole call.
      says("broken \uD83D here", { ...inGroup, at: START - 1 }),
    );
    expect((await w.messages()).map(({ text }) => text)).toEqual([
      long,
      "broken \uFFFD here",
    ]);
    // The list gets one short line of it.
    await w.hear(says(long, inGroup));
    expect([...(await w.chatRow()).last!.text!]).toHaveLength(120);
  });

  it("leaves out rooms, members, another system's turn and what has no ID", async () => {
    const w = await chatsWorld();
    await w.hear(
      { ...says("x"), source: { type: "room", roomId: lineId("C", 9) } },
      { ...says("x", inGroup), mode: "standby" },
      {
        ...joins(),
        type: "memberJoined",
        joined: { members: [{ type: "user", userId: BOB }] },
      },
      { ...says("x", inGroup), webhookEventId: undefined },
      { ...says("x", inGroup), timestamp: "now" },
    );
    expect(await w.rows("customerLineChats")).toEqual([]);
    expect(await w.rows("customerLineEvents")).toEqual([]);
  });

  it("keeps a message of somebody LINE does not name", async () => {
    const w = await chatsWorld();
    fake.servers.names.delete(BOB);
    await w.hear(
      says("No sender", { ...inGroup, by: null, at: START - 2 }),
      says("No name", { ...inGroup, by: BOB, at: START - 1 }),
    );
    const { _id: chatId } = await w.chatRow();
    expect(await w.thread(chatId)).toMatchObject([
      { text: "No name", by: null },
      { text: "No sender", by: null },
    ]);
    expect((await w.chatRow()).waitingSince).toBe(START - 2);
  });

  it("tells two people with one name apart", async () => {
    const w = await chatsWorld();
    fake.servers.names.set(BOB, "Alice");
    await w.hear(
      says("One", { ...inGroup, at: START - 3 }),
      says("Two", { ...inGroup, by: BOB, at: START - 2 }),
      says("One again", { ...inGroup, at: START - 1 }),
      says("Somebody", { ...inGroup, by: null }),
    );
    const { _id: chatId } = await w.chatRow();
    const [nobody, again, two, one] = await w.thread(chatId);
    expect([one, two, again].map((row) => row!.by)).toEqual([
      "Alice",
      "Alice",
      "Alice",
    ]);
    expect(two!.personId).not.toBe(one!.personId);
    expect(again!.personId).toBe(one!.personId);
    expect(nobody).not.toHaveProperty("personId");
  });
});

describe("events twice, at once and in the wrong order", () => {
  it("counts the same event and the same message once, also when both calls come at once", async () => {
    const w = await chatsWorld();
    const first = says("Once", { ...inGroup, id: "1001" });
    const again = { ...first, deliveryContext: { isRedelivery: true } };
    const answers = await Promise.all([w.call([first]), w.call([again])]);
    expect(answers.map(({ status }) => status)).toEqual([200, 200]);
    // The same message in an event with another ID.
    await w.hear(says("Once", { ...inGroup, id: "1001" }), again);
    expect(await w.messages()).toHaveLength(1);
    expect(await w.rows("customerLineChats")).toHaveLength(1);
  });

  it("opens one chat when a group's first two messages come at once", async () => {
    const w = await chatsWorld();
    await Promise.all([
      w.call([says("One", { ...inGroup, at: START - 2 })]),
      w.call([says("Two", { ...inGroup, by: BOB, at: START - 1 })]),
    ]);
    await w.now();
    expect(await w.rows("customerLineChats")).toHaveLength(1);
    expect((await w.messages()).map(({ text }) => text)).toEqual([
      "One",
      "Two",
    ]);
  });

  it("puts a late message in its place without moving the chat back", async () => {
    const w = await chatsWorld();
    await w.hear(says("Newer", { ...inGroup, at: START - MINUTE }));
    await w.hear(says("Older", { ...inGroup, by: BOB, at: START - HOUR }));
    expect(await w.chatRow()).toMatchObject({
      lastAt: START - MINUTE,
      lastInAt: START - MINUTE,
      waitingSince: START - HOUR,
      last: { text: "Newer" },
    });
    // Two in one call that are in the wrong order.
    await w.hear(
      says("Fourth", { ...inGroup, at: START - 1 }),
      says("Third", { ...inGroup, at: START - 2 }),
    );
    const { _id: chatId } = await w.chatRow();
    expect((await w.thread(chatId)).map(({ text }) => text)).toEqual([
      "Fourth",
      "Third",
      "Newer",
      "Older",
    ]);
  });

  it("saves the others when one event of a call fails, and asks LINE to send them again", async () => {
    const w = await chatsWorld();
    await w.hear(joins(OTHER_GROUP, START - DAY));
    // A second row for the same group: every event of it fails now.
    const broken = await w.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db
        .query("customerLineChats")
        .first())!;
      return ctx.db.insert("customerLineChats", row);
    });
    const events = [
      says("Before", { ...inGroup, at: START - 3 }),
      says("Broken", { group: OTHER_GROUP, at: START - 2 }),
      says("After", { ...inGroup, at: START - 1 }),
    ];
    expect((await w.call(events)).status).toBe(503);
    await w.now();
    expect((await w.messages()).map(({ text }) => text)).toEqual([
      "Before",
      "After",
    ]);
    // What failed left nothing behind that would call it "here before".
    expect(await w.rows("customerLineEvents")).toHaveLength(3);

    await w.t.run((ctx) => ctx.db.delete(broken));
    await w.hear(...events);
    expect((await w.messages(OTHER_GROUP)).map(({ text }) => text)).toEqual([
      "Broken",
    ]);
    expect(await w.messages()).toHaveLength(2);

    // Nor do the ones of a long call wait behind it.
    const more = Array.from({ length: LIMITS.events }, (_, i) =>
      says(`Later ${i}`, { ...inGroup, at: START + i }),
    );
    await w.t.run(async (ctx) => {
      const row = (await ctx.db.query("customerLineChats").first())!;
      const { _id, _creationTime, ...rest } = row;
      await ctx.db.insert("customerLineChats", rest);
    });
    const failing = says("Broken too", { group: OTHER_GROUP, at: START });
    expect((await w.call([failing, ...more])).status).toBe(503);
    expect(await w.messages()).toHaveLength(2 + more.length);
  });
});

describe("what the customer changes", () => {
  it("deletes the words everywhere when the customer deletes a message", async () => {
    const w = await chatsWorld();
    await w.hear(says("My secret", { ...inGroup, id: "2001" }));
    await w.hear(unsends("2001", inGroup));
    expect(JSON.stringify(await w.rows("customerLineMessages"))).not.toContain(
      "secret",
    );
    const chat = await w.chatRow();
    expect(chat.last).toMatchObject({ deleted: true });
    expect(chat.last?.text).toBeUndefined();
    // It was the only one that waited.
    expect(chat.waitingSince).toBeUndefined();
    expect(await w.thread(chat._id)).toMatchObject([
      { deleted: true, by: "Alice", files: [] },
    ]);
  });

  it("lets the next message wait when the first one is deleted", async () => {
    const w = await chatsWorld();
    await w.hear(
      says("First", { ...inGroup, id: "2001", at: START - 3 }),
      says("Second", { ...inGroup, at: START - 2 }),
    );
    await w.hear(unsends("2001", inGroup));
    expect((await w.chatRow()).waitingSince).toBe(START - 2);
  });

  it("never saves a message whose deletion came first", async () => {
    const w = await chatsWorld();
    await w.hear(unsends("2001", { ...inGroup, at: START - 1 }));
    await w.hear(
      says("My secret", { ...inGroup, id: "2001", at: START - 2 }),
      sends({ type: "image" }, { ...inGroup, at: START - 2 }),
    );
    const [message] = await w.messages();
    expect(message).toMatchObject({ kind: "TEXT", deletedAt: START });
    expect(JSON.stringify(await w.rows("customerLineMessages"))).not.toContain(
      "secret",
    );
    await w.hear(unsends("2002", inGroup));
    await w.hear(
      sends({ type: "image" }, { group: OTHER_GROUP, id: "2002", at: START }),
    );
    // Nobody waits for it, and its file is not fetched.
    const other = await w.chatRow(OTHER_GROUP);
    expect(other.waitingSince).toBeUndefined();
    expect(fake.servers.asked.join()).not.toContain("2002");
  });

  it("shows the newest words of an edited message, whatever order they come in", async () => {
    const w = await chatsWorld();
    const first = { ...inGroup, id: "3001", at: START - 9 };
    await w.hear(says("100 boxes", first));
    await w.hear(edits("3001", "120 boxes", { ...inGroup, at: START - 5 }));
    await w.hear(edits("3001", "110 boxes", { ...inGroup, at: START - 7 }));
    const chat = await w.chatRow();
    expect(chat.last).toMatchObject({ text: "120 boxes", at: START - 9 });
    expect(await w.thread(chat._id)).toMatchObject([
      { text: "120 boxes", at: START - 9, editedAt: START - 5 },
    ]);

    // The edit comes before its message.
    await w.hear(
      edits("3002", "New words", { group: OTHER_GROUP, at: START - 2 }),
    );
    await w.hear(
      says("Old words", { group: OTHER_GROUP, id: "3002", at: START - 4 }),
    );
    expect(await w.messages(OTHER_GROUP)).toMatchObject([
      { text: "New words", at: START - 4, editedAt: START - 2 },
    ]);
    expect(await w.chatRow(OTHER_GROUP)).toMatchObject({
      waitingSince: START - 4,
      last: { text: "New words", at: START - 4 },
    });
    // An edit brings nothing back, and nobody waits for it any more.
    await w.hear(unsends("3002", { group: OTHER_GROUP }));
    expect((await w.chatRow(OTHER_GROUP)).waitingSince).toBeUndefined();
    await w.hear(edits("3002", "Back again", { group: OTHER_GROUP }));
    const [deleted] = await w.messages(OTHER_GROUP);
    expect(deleted!.text).toBeUndefined();
  });
});

describe("coming and going", () => {
  it("keeps one chat with its customer when the account leaves the group and joins again", async () => {
    const w = await chatsWorld();
    const { chatId, customerId } = await w.linked();
    await w.hear(leaves(GROUP, START + 1));
    expect(await w.look(chatId)).toMatchObject({
      away: true,
      problem: "LINE_CHAT_CLOSED",
    });
    expect(await w.answer(chatId)).toEqual({ code: "LINE_CHAT_CLOSED" });
    await w.hear(joins(GROUP, START + 2));
    const back = await w.look(chatId);
    expect(back).toMatchObject({
      away: false,
      state: "LINKED",
      customer: { customerId, name: "Siam Foods", archived: false },
    });
    expect(back).not.toHaveProperty("problem");
    expect(await w.rows("customerLineChats")).toHaveLength(1);
  });

  it("believes the newest of a join and a leave, whichever comes first", async () => {
    const w = await chatsWorld();
    await w.hear(leaves(GROUP, START - 1));
    await w.hear(joins(GROUP, START - 2));
    expect((await w.chatRow()).away).toBe(true);
    // A group the account is not in is in no list.
    expect(await w.list("ALL")).toEqual([]);
    await w.hear(joins(GROUP, START));
    expect(await w.list("ALL")).toMatchObject([{ away: false }]);
  });

  it("keeps no list of friends, and knows who blocked the account", async () => {
    const w = await chatsWorld();
    await w.hear(follows(ALICE, START - 9));
    expect(await w.list("ALL")).toEqual([]);
    await w.hear(says("Hello", { at: START - 8 }));
    expect(await w.list("ALL")).toMatchObject([
      { kind: "PERSON", friend: true, away: false },
    ]);
    await w.hear(blocks(ALICE, START - 7));
    expect(await w.list("ALL")).toMatchObject([{ friend: false, away: true }]);
    // A message that was written before the block says nothing about it.
    await w.hear(says("Late", { at: START - 8 }));
    expect((await w.chatRow(ALICE)).away).toBe(true);
    // Who stops blocking it and writes is a friend, also when LINE says the
    // one after the other.
    await w.hear(says("I am back", { at: START - 5 }));
    await w.hear(follows(ALICE, START - 6));
    expect(await w.list("ALL")).toMatchObject([{ friend: true, away: false }]);
  });
});

describe("names", () => {
  it("asks LINE once, and again after a week when that person writes", async () => {
    const w = await chatsWorld();
    await w.hear(joins(), says("One", inGroup), says("Two", inGroup));
    const people = () =>
      fake.servers.asked.filter((path) => path.includes("/member/")).length;
    const groups = () =>
      fake.servers.asked.filter((path) => path.endsWith("/summary")).length;
    expect([people(), groups()]).toEqual([1, 1]);
    await w.pass(6 * DAY);
    await w.hear(says("Three", inGroup));
    expect([people(), groups()]).toEqual([1, 1]);
    fake.servers.names.set(ALICE, "Alice B.");
    await w.pass(2 * DAY);
    await w.hear(says("Four", inGroup));
    expect([people(), groups()]).toEqual([2, 2]);
    const { _id: chatId } = await w.chatRow();
    expect((await w.thread(chatId)).map(({ by }) => by)).toEqual(
      Array(4).fill("Alice B."),
    );
  });

  it("asks again with the next message when LINE did not answer", async () => {
    const w = await chatsWorld();
    fake.servers.answers.name.push(status(500), status(500));
    await w.hear(says("One", inGroup));
    expect((await w.chatRow()).lineName).toBeUndefined();
    await w.hear(says("Two", inGroup));
    expect(await w.list("ALL")).toMatchObject([
      { lineName: "Dispatch", last: { by: "Alice" } },
    ]);
  });
});

describe("the notice", () => {
  it("tells a chat once that it is saved, with the free answer", async () => {
    const w = await chatsWorld();
    const first = joins();
    await Promise.all([
      w.call([first]),
      w.call([says("Hello", inGroup)]),
      w.call([says("Again", { ...inGroup, by: BOB })]),
    ]);
    await w.now();
    await w.hear(says("Later", inGroup));
    expect(fake.servers.replies).toHaveLength(1);
    const { text } = fake.servers.replies[0]!;
    expect(text).toContain("Fixture OA");
    expect(text).toContain("https://app.test/th/privacy");
    expect(text).toContain("https://app.test/en/privacy");
    expect(fake.servers.pushes).toEqual([]);
    // It is no message of ours in the thread.
    expect(await w.messages()).toHaveLength(3);
  });

  it("tells it with the next message when LINE did not take it", async () => {
    const w = await chatsWorld();
    fake.servers.answers.reply.push(status(400));
    await w.hear(says("One", inGroup));
    expect(fake.servers.replies).toEqual([]);
    expect((await w.chatRow()).noticeAt).toBeUndefined();
    const next = says("Two", inGroup);
    await w.hear(next);
    expect(fake.servers.replies).toMatchObject([{ token: next.replyToken }]);
  });

  it("does not tell it twice while the first try is on its way", async () => {
    const w = await chatsWorld();
    const slow = held(() => Response.json({}));
    fake.servers.answers.reply.push(slow.reply);
    expect((await w.call([says("One", inGroup)])).status).toBe(200);
    const sending = w.pass(0);
    await slow.arrived;
    expect((await w.call([says("Two", inGroup)])).status).toBe(200);
    const tries = await w.t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect()).filter(
        ({ name }) => name === "customerLine/notice:send",
      ),
    );
    expect(tries).toHaveLength(1);
    slow.go();
    await sending;
    await w.now();
    expect(fake.servers.replies).toEqual([]);
    expect((await w.chatRow()).noticeAt).toBe(START);
  });

  it("uses the words of the business", async () => {
    const w = await chatsWorld();
    const { setNote, getPrimaryConnection } = api.customerLine.connection;
    const write = async (note: string) =>
      allowed(
        await w.admin.mutation(setNote, {
          connectionId: w.connectionId,
          note,
        }),
      );
    expect(await write("x".repeat(1_001))).toEqual({ code: "INVALID_TEXT" });
    expect(await write("  We save this chat.  ")).toBeNull();
    await w.hear(says("One", inGroup));
    expect(fake.servers.replies).toMatchObject([
      { text: "We save this chat." },
    ]);
    expect(await write(" ")).toBeNull();
    const connection = allowed(await w.admin.query(getPrimaryConnection));
    expect(connection).not.toHaveProperty("note");
    expect(connection?.defaultNote).toContain("Fixture OA");
    // Another business cannot write it.
    const theirs = await w.other.mutation(setNote, {
      connectionId: w.connectionId,
      note: "Mine",
    });
    expect(theirs.ok && theirs.value === null).toBe(false);
  });
});
