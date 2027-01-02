import { describe, expect, it, vi } from "vitest";

import {
  ALICE,
  chatsWorld,
  DAY,
  follows,
  GROUP,
  joins,
  lineId,
  OTHER_GROUP,
  says,
  sends,
  START,
  withFakeServers,
  type ChatsWorld,
} from "../fixtures/chats-world";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { CUSTOMER_LINE_RETENTION } from "../../convex/customerLine/retention";

/** What the daily clean-up of the chats deletes, and what it leaves. */
const fake = withFakeServers();
const { batch, fileBatch, eventsMs, messagesMs, unlinkedMs } =
  CUSTOMER_LINE_RETENTION;
const { retention } = internal.customerLine;
const inGroup = { group: GROUP };

const clean = async (w: ChatsWorld) => {
  await w.t.mutation(retention.dispatch, {});
  await w.now();
};
/** Rows as they were left long ago, without one call each. */
const old = async (
  w: ChatsWorld,
  times: readonly number[],
  fields: Partial<Doc<"customerLineMessages">> = {},
) => {
  const { _id: chatId, connectionId } = await w.chatRow();
  await w.t.run(async (ctx) => {
    for (const at of times)
      await ctx.db.insert("customerLineMessages", {
        orgId: w.orgA,
        connectionId,
        chatId,
        at,
        from: "CUSTOMER",
        kind: "TEXT",
        text: `At ${at}`,
        ...fields,
      });
  });
};

describe("IDs of events", () => {
  it("go after 30 days in small steps, one business at a time", async () => {
    const w = await chatsWorld();
    const cutoff = START - eventsMs;
    const record = (
      orgId: Id<"organizations">,
      connectionId: Id<"customerLineConnections">,
      times: readonly number[],
    ) =>
      w.t.run(async (ctx) => {
        for (const receivedAt of times)
          await ctx.db.insert("customerLineEvents", {
            orgId,
            connectionId,
            eventId: crypto.randomUUID(),
            receivedAt,
          });
      });
    const long = Array.from(
      { length: batch * 2 + 5 },
      (_, i) => cutoff - i - 1,
    );
    await record(w.orgA, w.connectionId, long);
    await record(w.orgA, w.connectionId, [cutoff, START - DAY, START]);
    await record(w.orgB, w.connectionB, [cutoff - 1, START]);
    const times = async () =>
      (await w.rows("customerLineEvents")).map(({ receivedAt }) => receivedAt);

    await w.t.mutation(retention.runOrg, { orgId: w.orgA, step: "events" });
    expect(await times()).toHaveLength(long.length - batch + 5);
    vi.setSystemTime(START);
    await w.t.mutation(retention.runOrg, { orgId: w.orgA, step: "events" });
    await w.t.mutation(retention.runOrg, { orgId: w.orgA, step: "events" });
    // The other business's old one waits for its own run.
    expect(await times()).toEqual([
      cutoff,
      START - DAY,
      START,
      cutoff - 1,
      START,
    ]);
    await w.t.mutation(retention.runOrg, { orgId: w.orgB, step: "events" });
    expect(await times()).toEqual([cutoff, START - DAY, START, START]);
  });
});

describe("messages", () => {
  it("go after two years with their files, unless a problem uses them", async () => {
    const w = await chatsWorld();
    await w.linked();
    const over = START - messagesMs - DAY;
    await old(
      w,
      Array.from({ length: fileBatch * 2 + 3 }, (_, i) => over - i),
    );
    await old(w, [over], { keep: true, text: "Kept" });
    await old(w, [START - messagesMs + DAY], { text: "Almost two years" });
    const key = `org/${w.orgA}/customer-chats/old`;
    await old(w, [over], {
      from: "STAFF",
      files: [{ state: "READY", key, previewKey: `${key}-small` }],
    });
    const route = async (messageId: Id<"customerLineMessages">) =>
      w.t.run((ctx) =>
        ctx.db.insert("customerLineFileRoutes", {
          codeHash: messageId,
          ownerOrganizationId: w.orgA,
          messageId,
          place: 0,
          preview: false,
        }),
      );
    await route((await w.messages()).find(({ files }) => files)!._id);
    await clean(w);
    expect((await w.messages()).map(({ text }) => text)).toEqual([
      "Kept",
      "Almost two years",
      "Where is my order?",
    ]);
    expect(fake.servers.deleted).toEqual(
      expect.arrayContaining([key, `${key}-small`]),
    );
    // Its code opens nothing that is not there.
    expect(await w.rows("customerLineFileRoutes")).toEqual([]);
  });

  it("take their line in the list with them", async () => {
    const w = await chatsWorld();
    await w.linked();
    await w.pass(messagesMs + DAY);
    await clean(w);
    expect(await w.messages()).toEqual([]);
    const chat = await w.chatRow();
    expect(chat).toMatchObject({ state: "LINKED" });
    expect(chat.last).toBeUndefined();
    expect(chat.waitingSince).toBeUndefined();
  });
});

describe("chats that nobody linked", () => {
  it("go whole when nobody wrote in them for 30 days", async () => {
    const w = await chatsWorld();
    fake.servers.files.set("71", () => new Response(new Uint8Array(4)));
    await w.hear(
      sends({ type: "image" }, { group: OTHER_GROUP, id: "71" }),
      says("Old", { group: OTHER_GROUP }),
      // Somebody who only added the account, and never wrote.
      follows(lineId("U", 0x99)),
      joins(lineId("C", 0x98)),
      says("Kept for a problem"),
      says("Said after it"),
    );
    await w.linked();
    const [used] = await w.messages(ALICE);
    await w.t.run((ctx) => ctx.db.patch(used!._id, { keep: true }));
    expect(fake.servers.stored.size).toBe(1);
    await w.pass(unlinkedMs - DAY);
    await clean(w);
    expect(await w.rows("customerLineChats")).toHaveLength(5);
    // One is still in use, and the others are not.
    await w.pass(2 * DAY);
    await clean(w);
    const left = await w.rows("customerLineChats");
    expect(left.map(({ lineId: id }) => id).sort()).toEqual(
      [GROUP, ALICE].sort(),
    );
    expect(
      (await w.rows("customerLineMessages")).map(({ text }) => text),
    ).toEqual(["Kept for a problem", "Where is my order?"]);
    // What was deleted is not in the list either, and nobody waits for it.
    const kept = await w.chatRow(ALICE);
    expect(kept.last).toBeUndefined();
    expect(kept.waitingSince).toBeUndefined();
    expect(fake.servers.stored.size).toBe(0);
  });

  it("stay as long as somebody writes in them", async () => {
    const w = await chatsWorld();
    await w.hear(says("First", inGroup));
    await w.pass(unlinkedMs - DAY);
    await w.hear(says("Still talking", inGroup));
    await w.pass(2 * DAY);
    await clean(w);
    expect(await w.messages()).toHaveLength(2);
  });

  it("stay when somebody writes while the clean-up is at it", async () => {
    const w = await chatsWorld();
    await w.hear(says("First", inGroup));
    await w.pass(unlinkedMs + DAY);
    const { _id: chatId } = await w.chatRow();
    const work = {
      chatId,
      before: Date.now(),
      unlessSince: Date.now() - unlinkedMs,
    };
    await w.hear(says("Hello again", inGroup));
    await w.t.mutation(internal.customerLine.forget.messages, work);
    await w.t.mutation(internal.customerLine.forget.people, work);
    await w.now();
    expect(await w.messages()).toHaveLength(2);
    expect(await w.rows("customerLinePeople")).toHaveLength(1);
  });
});

describe("files that were never sent", () => {
  it("go after a day, with what is in storage", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const start = (name: string) =>
      w.admin.mutation(api.customerLine.chatMessages.startFile, {
        chatId,
        name,
        contentType: "image/png",
        size: 5,
      });
    await start("old.png");
    await w.pass(DAY + 1);
    await start("new.png");
    const [first] = await w.rows("customerLineUploads");
    await clean(w);
    expect(
      (await w.rows("customerLineUploads")).map(({ name }) => name),
    ).toEqual(["new.png"]);
    expect(fake.servers.deleted).toEqual([first!.key]);
  });
});

it("touches no chat while there is no storage to delete from", async () => {
  const w = await chatsWorld();
  const { chatId } = await w.linked();
  await w.hear(says("Nobody linked this", { group: OTHER_GROUP }));
  await w.admin.mutation(api.customerLine.chatMessages.startFile, {
    chatId,
    name: "never-sent.png",
    contentType: "image/png",
    size: 5,
  });
  await w.pass(messagesMs + DAY);
  vi.stubEnv("R2_BUCKET", "");
  await clean(w);
  expect(await w.rows("customerLineMessages")).toHaveLength(2);
  expect(await w.rows("customerLineUploads")).toHaveLength(1);
});
