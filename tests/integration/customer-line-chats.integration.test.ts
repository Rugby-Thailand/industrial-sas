import { describe, expect, it, vi } from "vitest";

import {
  ALICE,
  allowed,
  blocks,
  BOB,
  chatsWorld,
  DAY,
  follows,
  GROUP,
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
  withFakeServers,
  type ChatsWorld,
} from "../fixtures/chats-world";
import { api, internal } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { LIMITS } from "../../convex/customerLine/policy";
import {
  CUSTOMER_LINE_PERMISSION as LINE,
  NAVIGATION_PERMISSION,
} from "../../convex/model/authorization/navigationPermissions";

/** What staff do with the chats, and how an answer gets to LINE once. */
const fake = withFakeServers();
const { chats, chatMessages, connection, transport } = api.customerLine;
const inGroup = { group: GROUP };

const linkTo = async (w: ChatsWorld, customerId: string, as = w.admin) => {
  const { _id: chatId, version } = await w.chatRow();
  return as.mutation(chats.link, {
    chatId,
    expectedVersion: version,
    customerId,
  });
};
/** The last answer, as it is stored. */
const sent = async (w: ChatsWorld) => (await w.messages()).at(-1)!;

describe("who may", () => {
  const roles = (permissionCodes: string[]) => ({
    roleA: "ONE_ROLE",
    extraRoles: [{ key: "ONE_ROLE", permissionCodes }],
  });
  const viewer = async (w: ChatsWorld) =>
    allowed(await w.admin.query(connection.viewer, {}));

  it("needs the customers as well as the chats, and each right on its own", async () => {
    const nothing = await chatsWorld(roles([NAVIGATION_PERMISSION.customers]));
    expect(await viewer(nothing)).toEqual({
      canRead: false,
      canManageGroups: false,
      canSend: false,
      canManageConnection: false,
    });
    expect((await nothing.admin.query(chats.list, { view: "ALL" })).ok).toBe(
      false,
    );

    // The chats without the customers open nothing.
    const half = await chatsWorld(roles([LINE.read, LINE.send]));
    await half.hear(says("Secret", inGroup));
    const { _id: chatId } = await half.chatRow();
    expect(await half.list("ALL")).toEqual([]);
    expect(await half.look(chatId)).toBeNull();
    expect(await half.thread(chatId)).toEqual([]);
    expect(await half.answer(chatId)).toEqual({ code: "FORBIDDEN" });

    const reader = await chatsWorld(
      roles([NAVIGATION_PERMISSION.customers, LINE.read]),
    );
    await reader.hear(says("Hello", inGroup));
    const row = await reader.chatRow();
    const own = { chatId: row._id, expectedVersion: row.version };
    expect(await viewer(reader)).toMatchObject({
      canRead: true,
      canSend: false,
    });
    expect(await reader.thread(row._id)).toHaveLength(1);
    const as = reader.admin;
    for (const refused of [
      await as.mutation(chatMessages.send, {
        chatId: row._id,
        clientId: crypto.randomUUID(),
        text: "x",
      }),
      await as.mutation(chatMessages.startFile, {
        chatId: row._id,
        name: "x",
        contentType: "image/png",
        size: 1,
      }),
      await as.mutation(chats.noAnswer, {
        chatId: row._id,
        seen: row.last!.messageId,
      }),
      await as.mutation(chats.remind, { chatId: row._id, remindAt: null }),
      await as.mutation(chats.link, { ...own, customerId: "x" }),
      await as.mutation(chats.rename, { ...own, name: "x" }),
      await as.mutation(chats.notCustomer, own),
      await as.mutation(chats.useAgain, own),
      await as.query(connection.getPrimaryConnection, {}),
    ])
      expect(refused.ok).toBe(false);
  });

  it("changes and sends nothing in the chats of another business", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const row = await w.chatRow();
    const own = { chatId, expectedVersion: row.version };
    const customerId = await w.customer("Theirs", w.orgB);
    const seen = row.last!.messageId;
    const answers = [
      await w.other.mutation(chatMessages.send, {
        chatId,
        clientId: crypto.randomUUID(),
        text: "x",
      }),
      await w.other.mutation(chatMessages.again, {
        chatId,
        messageId: seen,
        seen,
      }),
      await w.other.mutation(chatMessages.startFile, {
        chatId,
        name: "x",
        contentType: "image/png",
        size: 1,
      }),
      await w.other.mutation(chats.noAnswer, { chatId, seen }),
      await w.other.mutation(chats.remind, { chatId, remindAt: START + HOUR }),
      await w.other.mutation(chats.link, { ...own, customerId }),
      await w.other.mutation(chats.rename, { ...own, name: "x" }),
      await w.other.mutation(chats.notCustomer, own),
      await w.other.mutation(chats.useAgain, own),
    ];
    for (const answer of answers)
      expect(answer.ok ? answer.value : { code: "DENIED" }).toHaveProperty(
        "code",
      );
    expect(await w.chatRow()).toEqual(row);
    expect(
      allowed(await w.other.action(transport.checkLimit, { chatId })),
    ).toEqual({ room: "NOT_KNOWN" });
    // Nor can a chat be linked to a customer of another business.
    const cross = await linkTo(w, customerId);
    expect(cross.ok ? cross.value : { code: "DENIED" }).toHaveProperty("code");
    await w.now();
    expect(fake.servers.pushes).toEqual([]);
  });
});

describe("whose chat it is", () => {
  it("links a chat once as it was seen, and lets go of LINE's name of the group", async () => {
    const w = await chatsWorld();
    const first = await w.customer("Siam Foods");
    const second = await w.customer("Bangna Bakery");
    await w.hear(joins(), says("Hello", inGroup));
    const row = await w.chatRow();
    expect(row.lineName).toBe("Dispatch");
    const link = (customerId: string, expectedVersion: number) =>
      w.second.mutation(chats.link, {
        chatId: row._id,
        expectedVersion,
        customerId,
      });
    expect(allowed(await link(first, row.version))).toBeNull();
    expect(allowed(await link(second, row.version))).toEqual({
      code: "VERSION_CONFLICT",
    });
    expect(await w.chatRow()).toMatchObject({
      state: "LINKED",
      customerId: first,
      linkedAt: START,
      linkedByUserId: w.colleague.userId,
    });
    expect((await w.chatRow()).lineName).toBeUndefined();
    // LINE's name does not come back with a later message.
    await w.pass(8 * DAY);
    await w.hear(says("Hello", inGroup));
    expect((await w.chatRow()).lineName).toBeUndefined();

    // To the right customer later. What was said stays.
    expect(allowed(await link(second, row.version + 1))).toBeNull();
    expect(await w.look(row._id)).toMatchObject({
      customer: { name: "Bangna Bakery" },
    });
    expect(await w.thread(row._id)).toHaveLength(2);
  });

  it("links only to a customer who is active, and then answers only them", async () => {
    const w = await chatsWorld();
    const { chatId, customerId } = await w.linked();
    const archive = (state: "ACTIVE" | "ARCHIVED") =>
      w.t.run((ctx) => ctx.db.patch(customerId, { status: state }));
    await archive("ARCHIVED");
    expect(allowed(await linkTo(w, customerId))).toEqual({
      code: "CUSTOMER_UNAVAILABLE",
    });
    // What they write is still saved and can be read.
    await w.hear(says("Still here", inGroup));
    expect(await w.look(chatId)).toMatchObject({
      customer: { archived: true },
      problem: "LINE_CUSTOMER_CHANGED",
      last: { text: "Still here" },
    });
    expect(await w.answer(chatId)).toEqual({ code: "LINE_CUSTOMER_CHANGED" });
    await archive("ACTIVE");
    expect(await w.answer(chatId)).toHaveProperty("messageId");
  });

  it("answers a new chat too, as it may be a new customer", async () => {
    const w = await chatsWorld();
    await w.hear(says("Do you make boxes?"));
    const { _id: chatId } = await w.chatRow(ALICE);
    expect(await w.look(chatId)).not.toHaveProperty("problem");
    await w.answer(chatId, { text: "We do." });
    await w.now();
    expect(fake.servers.arrived).toMatchObject([
      { to: ALICE, messages: [{ type: "text", text: "We do." }] },
    ]);
  });

  it("gives a chat a name of our own, and takes it away again", async () => {
    const w = await chatsWorld();
    await w.hear(says("Hello", inGroup));
    const rename = async (name: string) => {
      const { _id: chatId, version } = await w.chatRow();
      return allowed(
        await w.admin.mutation(chats.rename, {
          chatId,
          expectedVersion: version,
          name,
        }),
      );
    };
    expect(await rename("  Siam\n buyers ")).toBeNull();
    expect((await w.chatRow()).name).toBe("Siam buyers");
    expect(await rename("x".repeat(1_000))).toEqual({ code: "INVALID_NAME" });
    expect(await rename("  ")).toBeNull();
    expect((await w.chatRow()).name).toBeUndefined();
  });

  it("says since when somebody who is no friend did not write, and refuses nothing", async () => {
    const w = await chatsWorld();
    await w.hear(says("Hello"));
    await w.pass(8 * DAY);
    const { _id: chatId } = await w.chatRow(ALICE);
    const chat = await w.look(chatId);
    expect(chat).toMatchObject({ lastInAt: START });
    expect(chat).not.toHaveProperty("friend");
    expect(chat).not.toHaveProperty("problem");
    expect(await w.answer(chatId)).toHaveProperty("messageId");
    await w.hear(follows());
    expect(await w.look(chatId)).toMatchObject({ friend: true });
    await w.hear(blocks());
    expect(await w.look(chatId)).toMatchObject({
      friend: false,
      problem: "LINE_CHAT_CLOSED",
    });
  });
});

describe("a chat that is not with a customer", () => {
  it("deletes all of it in small steps, leaves the group and saves nothing more", async () => {
    const w = await chatsWorld();
    for (let call = 0; call < 3; call += 1)
      await w.hear(
        ...Array.from({ length: 60 }, (_, i) =>
          i === 0
            ? sends({ type: "image" }, { ...inGroup, id: `5${call}` })
            : says(`Private ${i}`, { ...inGroup, by: i % 2 ? ALICE : BOB }),
        ),
      );
    fake.servers.files.set("59", () => new Response(new Uint8Array(3)));
    await w.hear(sends({ type: "image" }, { ...inGroup, id: "59" }));
    await w.hear(says("Of somebody else", { group: OTHER_GROUP }));
    expect(fake.servers.stored.size).toBe(1);
    const { _id: chatId, version } = await w.chatRow();
    const own = { chatId, expectedVersion: version };
    expect(allowed(await w.admin.mutation(chats.notCustomer, own))).toBeNull();
    // At once in no list, and nothing of it can be read.
    expect((await w.list("ALL")).map(({ _id }) => _id)).not.toContain(chatId);
    expect(await w.thread(chatId)).toEqual([]);
    expect(await w.answer(chatId, { seen: undefined })).toEqual({
      code: "CHAT_NOT_FOUND",
    });
    await w.now();
    expect(await w.messages()).toEqual([]);
    expect(await w.messages(OTHER_GROUP)).toHaveLength(1);
    expect(await w.rows("customerLinePeople")).toHaveLength(1);
    expect(fake.servers.stored.size).toBe(0);
    expect(fake.servers.left).toEqual([GROUP]);
    expect(JSON.stringify(await w.chatRow())).not.toMatch(/Private|Dispatch/);

    fake.servers.replies.length = 0;
    await w.hear(leaves(), joins(), says("More", inGroup));
    expect(await w.messages()).toEqual([]);
    expect((await w.chatRow()).last).toBeUndefined();
    expect(fake.servers.replies).toEqual([]);
    const [left, ...others] = await w.list("NOT_CUSTOMER");
    expect(others).toEqual([]);
    // All that is left to know it by, for the list in the settings.
    expect(left).toEqual({
      _id: chatId,
      kind: "GROUP",
      state: "NOT_CUSTOMER",
      firstAt: expect.any(Number),
      away: expect.any(Boolean),
      reminded: false,
      version: expect.any(Number),
    });

    // It was one after all: from now on it is saved.
    const again = (await w.chatRow()).version;
    expect(
      allowed(
        await w.admin.mutation(chats.useAgain, {
          chatId,
          expectedVersion: again,
        }),
      ),
    ).toBeNull();
    await w.hear(says("Hello again", inGroup));
    expect(await w.messages()).toMatchObject([{ text: "Hello again" }]);
    expect(await w.list("NEEDS_YOU")).toHaveLength(2);
  });

  it("keeps what a saved problem uses, and what came after it was used again", async () => {
    const w = await chatsWorld();
    await w.hear(says("Kept", inGroup), says("Gone", inGroup));
    const [kept] = await w.messages();
    await w.t.run((ctx) => ctx.db.patch(kept!._id, { keep: true }));
    await w.pass(MINUTE);
    const { _id: chatId, version } = await w.chatRow();
    const own = (expectedVersion: number) => ({ chatId, expectedVersion });
    await w.admin.mutation(chats.notCustomer, own(version));
    await w.admin.mutation(chats.useAgain, own(version + 1));
    // The next message is there before the first step of the deletion.
    vi.setSystemTime(Date.now() + 5);
    await w.hear(says("New", inGroup));
    expect((await w.messages()).map(({ text }) => text)).toEqual([
      "Kept",
      "New",
    ]);
    // Who wrote it is known too.
    expect((await w.thread(chatId))[0]).toMatchObject({
      text: "New",
      by: "Alice",
    });
  });

  it("asks LINE again when leaving the group failed, and not for a person", async () => {
    const w = await chatsWorld();
    await w.hear(says("Group", inGroup), says("Person"));
    fake.servers.answers.leave.push(status(500));
    for (const line of [GROUP, ALICE]) {
      const { _id: chatId, version } = await w.chatRow(line);
      await w.admin.mutation(chats.notCustomer, {
        chatId,
        expectedVersion: version,
      });
    }
    await w.now();
    expect(fake.servers.left).toEqual([]);
    await w.pass(HOUR);
    expect(fake.servers.left).toEqual([GROUP]);
  });
});

describe("who waits", () => {
  it("lists who waits longest first, and counts to 99", async () => {
    const w = await chatsWorld();
    await w.hear(
      says("Second", { group: lineId("C", 2), at: START - 2 }),
      says("First", { group: lineId("C", 3), at: START - 3 }),
      says("Third", { group: lineId("C", 4), at: START - 1 }),
      joins(lineId("C", 5)),
    );
    expect((await w.list("NEEDS_YOU")).map(({ last }) => last?.text)).toEqual([
      "First",
      "Second",
      "Third",
    ]);
    expect(await w.list("ALL")).toHaveLength(4);
    const counts = async (args: { customerId?: string } = {}) =>
      allowed(await w.admin.query(chats.counts, args));
    expect(await counts()).toEqual({
      needsYou: { count: 3, more: false },
      followUp: { count: 0, more: false },
    });
    const row = await w.chatRow(lineId("C", 2));
    await w.t.run(async (ctx) => {
      const { _id, _creationTime, ...rest } = row;
      for (let i = 0; i < 100; i += 1)
        await ctx.db.insert("customerLineChats", {
          ...rest,
          lineId: lineId("C", 1_000 + i),
        });
    });
    expect((await counts()).needsYou).toEqual({ count: 99, more: true });
    const { continueCursor, page } = allowed(
      await w.admin.query(chats.list, { view: "NEEDS_YOU" }),
    );
    expect(page).toHaveLength(LIMITS.page);
    expect(continueCursor).not.toBeNull();
  });

  it("counts and lists the chats of one customer", async () => {
    const w = await chatsWorld();
    const { customerId } = await w.linked();
    await w.hear(says("Somebody else", { group: OTHER_GROUP }));
    const { page } = allowed(
      await w.admin.query(chats.list, { view: "ALL", customerId }),
    );
    expect(page.map(({ last }) => last?.text)).toEqual(["Where is my order?"]);
    expect(
      allowed(await w.admin.query(chats.counts, { customerId })),
    ).toMatchObject({ needsYou: { count: 1 } });
  });

  it("takes a chat off the list without an answer, and puts it back", async () => {
    const w = await chatsWorld();
    await w.hear(says("Thanks!", { ...inGroup, at: START - HOUR }));
    const row = await w.chatRow();
    const own = { chatId: row._id, seen: row.last!.messageId };
    const noAnswer = async (undo?: number) =>
      allowed(
        await w.admin.mutation(chats.noAnswer, {
          ...own,
          ...(undo === undefined ? {} : { undo }),
        }),
      );
    expect(await noAnswer()).toEqual({ waitedSince: START - HOUR });
    expect(await w.list("NEEDS_YOU")).toEqual([]);
    expect(await noAnswer(START - HOUR)).toEqual({ waitedSince: null });
    expect((await w.chatRow()).waitingSince).toBe(START - HOUR);
    expect(await noAnswer(START + HOUR)).toEqual({ code: "INVALID_TIME" });

    // What came after the screen was drawn still waits.
    await w.hear(says("One more thing", { ...inGroup, at: START }));
    await noAnswer();
    expect((await w.chatRow()).waitingSince).toBe(START);
  });

  it("takes a chat without any message off the list too", async () => {
    const w = await chatsWorld();
    await w.hear(joins());
    const { _id: chatId } = await w.chatRow();
    await w.admin.mutation(chats.remind, { chatId, remindAt: START + HOUR });
    await w.pass(HOUR);
    expect(await w.list("NEEDS_YOU")).toHaveLength(1);
    await w.admin.mutation(chats.noAnswer, { chatId });
    expect(await w.list("NEEDS_YOU")).toEqual([]);
  });

  it("has a chat in one of the lists, and lets go of the time with the answer", async () => {
    const w = await chatsWorld();
    await w.hear(says("Call me tomorrow", inGroup));
    const { _id: chatId, last } = await w.chatRow();
    const seen = last!.messageId;
    const putOff = () =>
      w.admin.mutation(chats.remind, { chatId, remindAt: START + DAY });
    const times = async () => {
      const { waitingSince, remindAt } = await w.chatRow();
      return { waitingSince, remindAt };
    };
    await putOff();
    await w.admin.mutation(chats.noAnswer, { chatId, seen });
    expect(await times()).toEqual({});
    await w.admin.mutation(chats.noAnswer, { chatId, seen, undo: START });
    expect(await times()).toEqual({ waitingSince: START });
    await putOff();
    await w.answer(chatId);
    expect(await times()).toEqual({});

    // A time that came with an answer stays, whatever is said after it.
    await w.answer(chatId, { remindAt: START + DAY });
    await w.answer(chatId, { text: "And thank you." });
    expect(await times()).toEqual({ remindAt: START + DAY });
    // An answer that did not arrive has to be looked at now.
    await w.pass(MINUTE);
    await w.hear(says("Hello?", inGroup));
    fake.servers.answers.push.push(status(400));
    const { waitingSince } = await times();
    await w.answer(chatId, { remindAt: START + DAY });
    expect(await times()).toEqual({ remindAt: START + DAY });
    await w.now();
    expect(await times()).toEqual({ waitingSince });
  });

  it("puts a chat off, and brings it back at its time", async () => {
    const w = await chatsWorld();
    await w.hear(says("Call me tomorrow", { ...inGroup, at: START - HOUR }));
    const { _id: chatId } = await w.chatRow();
    const remind = async (remindAt: number | null) =>
      allowed(await w.admin.mutation(chats.remind, { chatId, remindAt }));
    expect(await remind(START)).toEqual({ code: "INVALID_TIME" });
    expect(await remind(START + 400 * DAY)).toEqual({ code: "INVALID_TIME" });
    expect(await remind(START + 2 * HOUR)).toBeNull();
    expect(await w.list("NEEDS_YOU")).toEqual([]);
    expect(await w.list("FOLLOW_UP")).toMatchObject([
      { remindAt: START + 2 * HOUR },
    ]);
    // Moved to later: the first time does nothing any more.
    expect(await remind(START + 3 * HOUR)).toBeNull();
    await w.pass(2 * HOUR);
    expect(await w.list("NEEDS_YOU")).toEqual([]);
    await w.pass(HOUR);
    expect(await w.list("FOLLOW_UP")).toEqual([]);
    expect(await w.list("NEEDS_YOU")).toMatchObject([
      { waitingSince: START - HOUR, reminded: true },
    ]);

    // Cleared: it waits as before.
    await remind(START + 9 * HOUR);
    expect(await remind(null)).toBeNull();
    expect(await w.chatRow()).toMatchObject({ waitingSince: START - HOUR });
    await w.pass(DAY);
    expect((await w.chatRow()).remindAt).toBeUndefined();
  });

  it("comes back at once when the customer writes before the time", async () => {
    const w = await chatsWorld();
    await w.hear(says("Call me tomorrow", { ...inGroup, at: START - HOUR }));
    const { _id: chatId } = await w.chatRow();
    await w.admin.mutation(chats.remind, { chatId, remindAt: START + DAY });
    await w.pass(HOUR);
    await w.hear(says("Now please", inGroup));
    const row = await w.chatRow();
    expect(row).toMatchObject({ waitingSince: START - HOUR });
    expect(row.remindAt).toBeUndefined();
    await w.answer(chatId);
    await w.pass(2 * DAY);
    // The old time is over, so nothing comes back.
    expect(await w.list("NEEDS_YOU")).toEqual([]);
  });
});

describe("an answer", () => {
  it("leaves at once, and the same tap sends it once", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const clientId = crypto.randomUUID();
    const [one, two] = await Promise.all([
      w.answer(chatId, { clientId, text: "Tomorrow at nine." }),
      w.answer(chatId, { clientId, text: "Tomorrow at nine." }),
    ]);
    expect(two).toEqual(one);
    expect(await w.chatRow()).toMatchObject({
      last: { from: "STAFF", text: "Tomorrow at nine." },
    });
    for (const [reader, mine] of [
      [w.admin, true],
      [w.second, false],
    ] as const)
      expect(
        allowed(await reader.query(chats.get, { chatId }))?.last,
      ).toMatchObject({ by: "Fixture A", mine });
    expect((await w.chatRow()).waitingSince).toBeUndefined();
    await w.now();
    expect(await w.answer(chatId, { clientId, text: "Other words" })).toEqual(
      one,
    );
    await w.pass(HOUR);
    expect(fake.servers.pushes).toHaveLength(1);
    expect((await w.thread(chatId))[0]).toMatchObject({
      state: "SENT",
      text: "Tomorrow at nine.",
      by: "Fixture A",
      mine: true,
    });
    // The browser that sent it knows it again; nobody else is told.
    expect((await w.thread(chatId))[0]).toMatchObject({ clientId });
    const [theirs] = await w.thread(chatId, w.second);
    expect(theirs).toMatchObject({ mine: false });
    expect(theirs).not.toHaveProperty("clientId");
  });

  it("is refused when a colleague answered what was on the screen", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const seen = (await w.thread(chatId))[0]!._id;
    const [mine, theirs] = await Promise.all([
      w.answer(chatId, { seen, text: "From me" }),
      w.answer(chatId, { seen, text: "From them" }, w.second),
    ]);
    expect(mine).toHaveProperty("messageId");
    expect(theirs).toEqual({ code: "ANSWERED_ALREADY", by: "Fixture A" });
    // One's own earlier answer stops nobody.
    expect(await w.answer(chatId, { seen, text: "More" })).toHaveProperty(
      "messageId",
    );
    // After they saw it, they can add something.
    expect(await w.answer(chatId, {}, w.second)).toHaveProperty("messageId");
  });

  it("lets a colleague answer when the first answer did not arrive", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const seen = (await w.thread(chatId))[0]!._id;
    fake.servers.answers.push.push(status(400));
    await w.answer(chatId, { seen });
    await w.now();
    expect(await w.answer(chatId, { seen }, w.second)).toHaveProperty(
      "messageId",
    );
  });

  it("answers only what was on the screen", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const seen = (await w.thread(chatId))[0]!._id;
    await w.pass(MINUTE);
    await w.hear(says("And when does it come?", inGroup));
    await w.pass(MINUTE);
    await w.answer(chatId, { seen, remindAt: START + DAY });
    const row = await w.chatRow();
    expect(row.waitingSince).toBe(START + MINUTE);
    expect(row.remindAt).toBeUndefined();
  });

  it("can bring the chat back later", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    expect(await w.answer(chatId, { remindAt: START - 1 })).toEqual({
      code: "INVALID_TIME",
    });
    await w.answer(chatId, { remindAt: START + DAY });
    expect(await w.list("NEEDS_YOU")).toEqual([]);
    expect(await w.list("FOLLOW_UP")).toHaveLength(1);
    await w.pass(DAY);
    expect(await w.list("NEEDS_YOU")).toMatchObject([
      { reminded: true, waitingSince: START + DAY },
    ]);
  });

  it("needs words or files, and no more than LINE takes", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    for (const text of ["", "  \n ", "x".repeat(5_001)])
      expect(await w.answer(chatId, { text })).toEqual({
        code: "INVALID_TEXT",
      });
    expect(await w.answer(chatId, { clientId: "one-tap" })).toEqual({
      code: "INVALID_REQUEST",
    });
    await w.answer(chatId, { text: "x".repeat(5_000) });
    await w.now();
    expect((await sent(w)).state).toBe("SENT");
  });

  it("uses the same key when LINE may have it, and the customer gets it once", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    fake.servers.answers.push.push(fake.servers.lost);
    await w.answer(chatId);
    await w.now();
    expect(await sent(w)).toMatchObject({ state: "WAITING", uncertain: true });
    await w.pass(HOUR);
    expect(fake.servers.pushes).toHaveLength(2);
    expect(fake.servers.arrived).toHaveLength(1);
    expect(await sent(w)).toMatchObject({ state: "SENT", uncertain: false });
  });

  it("goes out although its fourth try never started", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    fake.servers.answers.push.push(status(429), status(429), status(429));
    await w.answer(chatId);
    await w.pass(5 * MINUTE);
    expect(fake.servers.pushes).toHaveLength(3);
    await w.lose("customerLine/answers:deliver");
    await w.pass(10 * MINUTE);
    expect(fake.servers.pushes).toHaveLength(4);
    expect(await sent(w)).toMatchObject({ state: "SENT" });
  });

  it("goes out with the same key after the one who sent it stopped", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    await w.answer(chatId);
    const { _id: messageId, retryKey } = await sent(w);
    const claim = () =>
      w.t.mutation(internal.customerLine.answers.claim, {
        messageId,
        codeHashes: [],
      });
    const first = await claim();
    expect(first).toMatchObject({ to: GROUP, retryKey });
    // Two at once: the second gets nothing.
    expect(await claim()).toBeNull();
    await w.now();
    expect(fake.servers.pushes).toEqual([]);
    await w.pass(LIMITS.leaseMs);
    await w.now();
    expect(fake.servers.pushes).toMatchObject([{ key: retryKey }]);
    expect(await sent(w)).toMatchObject({ state: "SENT" });
    // The first one comes back late and changes nothing.
    await w.t.mutation(internal.customerLine.answers.finish, {
      messageId,
      leaseId: first!.leaseId,
      tried: { state: "failed" },
    });
    expect(await sent(w)).toMatchObject({ state: "SENT" });
  });

  it("is not sure when the one who sent it stopped and nothing can follow", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    await w.answer(chatId);
    const { _id: messageId } = await sent(w);
    await w.t.mutation(internal.customerLine.answers.claim, {
      messageId,
      codeHashes: [],
    });
    // It may have gone out. Then the account leaves, and no second try can.
    await w.hear(leaves(GROUP));
    await w.pass(LIMITS.leaseMs);
    await w.now();
    expect(fake.servers.pushes).toEqual([]);
    expect(await sent(w)).toMatchObject({
      state: "FAILED",
      reason: "LINE_NOT_SURE",
    });
  });

  it("lets the customer wait again when it did not arrive, and goes again", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const since = (await w.chatRow()).waitingSince;
    await w.pass(MINUTE);
    fake.servers.answers.push.push(status(400));
    await w.answer(chatId, { text: "First try" });
    await w.now();
    expect(await sent(w)).toMatchObject({
      state: "FAILED",
      reason: "LINE_REFUSED",
    });
    expect((await w.chatRow()).waitingSince).toBe(since);
    const { _id: messageId, retryKey } = await sent(w);
    const again = async (as = w.second) =>
      allowed(
        await as.mutation(chatMessages.again, {
          chatId,
          messageId,
          seen: messageId,
        }),
      );
    expect(await again()).toBeNull();
    expect(await again()).toBeNull();
    expect((await w.chatRow()).waitingSince).toBeUndefined();
    await w.now();
    expect(fake.servers.arrived).toMatchObject([
      { messages: [{ text: "First try" }] },
    ]);
    // LINE said no, so a new key is safe, and the old one proves nothing.
    expect(fake.servers.pushes[1]!.key).not.toBe(retryKey);
    expect(await sent(w)).toMatchObject({
      state: "SENT",
      queuedByUserId: w.colleague.userId,
    });
  });

  it.each([false, true])(
    "goes again only when no colleague answered since, and wakes up nothing (somebody waits: %s)",
    async (waits) => {
      const w = await chatsWorld();
      const { chatId } = await w.linked();
      fake.servers.answers.push.push(status(400));
      await w.answer(chatId, { text: "First try" });
      await w.now();
      const { _id: messageId } = await sent(w);
      await w.pass(MINUTE);
      await w.hear(says("Anybody there?", inGroup));
      await w.pass(MINUTE);
      await w.answer(chatId, { text: "Here I am." }, w.second);
      await w.now();
      const again = async (seen: Doc<"customerLineMessages">["_id"]) =>
        allowed(
          await w.admin.mutation(chatMessages.again, {
            chatId,
            messageId,
            seen,
          }),
        );
      expect(await again(messageId)).toMatchObject({
        code: "ANSWERED_ALREADY",
      });
      // Seen, and sent all the same. The second question was answered already.
      if (waits) await w.hear(says("One more thing", inGroup));
      const { waitingSince } = await w.chatRow();
      expect(waitingSince).toBe(waits ? Date.now() : undefined);
      expect(await again((await sent(w))._id)).toBeNull();
      expect((await w.chatRow()).waitingSince).toBe(waitingSince);
      await w.now();
      expect(
        fake.servers.arrived.map(({ messages }) => messages[0]!.text),
      ).toEqual(["Here I am.", "First try"]);
    },
  );

  it("does not wait again when a later answer arrived", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    // The first one waits for its turn at LINE while the second one is there.
    fake.servers.answers.push.push(status(429, "Too fast"));
    await w.answer(chatId, { text: "First" });
    await w.now();
    await w.answer(chatId, { text: "Second" });
    await w.now();
    fake.servers.answers.push.push(status(400));
    await w.pass(HOUR);
    const [first] = (await w.messages()).filter(({ text }) => text === "First");
    expect(first).toMatchObject({ state: "FAILED" });
    expect((await w.chatRow()).waitingSince).toBeUndefined();
  });

  it("says when LINE's month is used up, and does not try again", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    fake.servers.answers.push.push(
      status(429, "You have reached your monthly limit."),
    );
    await w.answer(chatId);
    await w.pass(HOUR);
    expect(fake.servers.pushes).toHaveLength(1);
    expect((await w.thread(chatId))[0]).toMatchObject({
      state: "FAILED",
      reason: "LINE_LIMIT_REACHED",
    });
    const check = async (as = w.admin) =>
      as.action(transport.checkLimit, { chatId });
    fake.servers.month.used = 297;
    expect(allowed(await check())).toEqual({
      room: "NOT_ENOUGH",
      left: 3,
      needs: 4,
    });
    // One person counts as one.
    await w.hear(says("Hello"));
    const person = (await w.chatRow(ALICE))._id;
    expect(
      allowed(await w.admin.action(transport.checkLimit, { chatId: person })),
    ).toEqual({ room: "ENOUGH", left: 3, needs: 1 });
    expect((await w.t.action(transport.checkLimit, { chatId })).ok).toBe(false);
  });

  it("says it is not sure after every try was lost, and cannot go again after a day", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    fake.servers.answers.push.push(
      ...Array.from({ length: 20 }, () => status(500)),
    );
    await w.answer(chatId);
    for (let i = 0; i < 12; i += 1) await w.pass(HOUR);
    const [message] = await w.thread(chatId);
    expect(message).toMatchObject({
      state: "FAILED",
      reason: "LINE_NOT_SURE",
      sendAgainUntil: START + LIMITS.retryWindowMs,
    });
    expect(new Set(fake.servers.pushes.map(({ key }) => key)).size).toBe(1);
    fake.servers.answers.push.length = 0;
    const again = async () =>
      allowed(
        await w.admin.mutation(chatMessages.again, {
          chatId,
          messageId: message!._id,
          seen: message!._id,
        }),
      );
    await w.pass(12 * HOUR);
    expect(await again()).toEqual({ code: "LINE_NOT_SURE" });
    await w.t.run((ctx) =>
      ctx.db.patch(message!._id, { keyMadeAt: Date.now() - HOUR }),
    );
    expect(await again()).toBeNull();
    await w.now();
    expect(new Set(fake.servers.pushes.map(({ key }) => key)).size).toBe(1);
    expect(fake.servers.arrived).toHaveLength(1);
  });

  it("is checked again right before it leaves", async () => {
    const w = await chatsWorld();
    const { chatId, customerId } = await w.linked();
    const role = w.authorization.rolesA.get("ORG_ADMIN")!;
    const reasons: (string | undefined)[] = [];
    const after = async (
      make: () => Promise<unknown>,
      undo: () => Promise<unknown>,
    ) => {
      await w.answer(chatId);
      await make();
      await w.now();
      reasons.push((await sent(w)).reason);
      await undo();
      await w.pass(1);
    };
    const grant = (code: string) => ({
      orgId: w.orgA,
      roleId: role,
      permissionCode: code,
    });
    await after(
      () =>
        w.t.run(async (ctx) => {
          const held = await ctx.db
            .query("rolePermissions")
            .withIndex("by_orgId_roleId_permissionCode", (q) =>
              q
                .eq("orgId", w.orgA)
                .eq("roleId", role)
                .eq("permissionCode", LINE.send),
            )
            .unique();
          await ctx.db.delete(held!._id);
        }),
      () =>
        w.t.run((ctx) => ctx.db.insert("rolePermissions", grant(LINE.send))),
    );
    await after(
      () => w.change({ away: true }),
      () => w.change({ away: false }),
    );
    const archive = (state: "ACTIVE" | "ARCHIVED") => () =>
      w.t.run((ctx) => ctx.db.patch(customerId, { status: state }));
    await after(archive("ARCHIVED"), archive("ACTIVE"));
    const account = (state: Doc<"customerLineConnections">["state"]) => () =>
      w.t.run((ctx) => ctx.db.patch(w.connectionId, { state }));
    await after(account("setup"), account("active"));
    expect(reasons).toEqual([
      "LINE_NOT_ALLOWED",
      "LINE_CHAT_CLOSED",
      "LINE_CUSTOMER_CHANGED",
      "LINE_CONNECTION_CLOSED",
    ]);
    expect(fake.servers.pushes).toEqual([]);
  });

  it("stays here when the group is closed between its turn and the call", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    await w.answer(chatId);
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
    // Its turn has come: it opens the key of the account, and then asks again.
    vi.spyOn(crypto.subtle, "decrypt").mockImplementationOnce(
      async (...args) => {
        await w.change({ away: true });
        return decrypt(...args);
      },
    );
    await w.now();
    expect(fake.servers.pushes).toEqual([]);
    expect(await sent(w)).toMatchObject({
      state: "FAILED",
      reason: "LINE_CHAT_CLOSED",
      uncertain: false,
    });
  });
});
