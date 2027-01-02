import { describe, expect, it } from "vitest";

import {
  ALICE,
  allowed,
  BOB,
  chatsWorld,
  DAY,
  GROUP,
  MINUTE,
  OTHER_GROUP,
  says,
  sends,
  START,
  unsends,
  withFakeServers,
  type ChatsWorld,
} from "../fixtures/chats-world";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CUSTOMER_LINE_RETENTION } from "../../convex/customerLine/retention";
import { CODE } from "../../convex/model/authorization/featureRegistry";

/** A problem that is saved from what a customer wrote in LINE. */
const fake = withFakeServers();
const { problems } = api.customers;
const { messagesMs, unlinkedMs } = CUSTOMER_LINE_RETENTION;
const inGroup = { group: GROUP };
type MessageId = Id<"customerLineMessages">;
type Actor = ChatsWorld["admin"];

const PROBLEM = {
  expectedVersion: 0,
  receivedOn: "2027-01-04",
  kind: "BAD_QUALITY" as const,
  words: "The boxes are wet",
  jobs: [],
  productIds: [],
  files: [] as Id<"customerDocuments">[],
};
/** People who look after customers and have no right to their chats. */
const NO_CHATS = {
  roleA: "CUSTOMER_EDITOR",
  extraRoles: [
    {
      key: "CUSTOMER_EDITOR",
      permissionCodes: [CODE.customers.read, CODE.customers.update],
    },
  ],
};

const photo = (id: string, from: object = inGroup) => {
  fake.servers.files.set(
    id,
    () =>
      new Response(new Uint8Array(Number(id)), {
        headers: { "content-type": "image/jpeg" },
      }),
  );
  return sends(
    { type: "image", contentProvider: { type: "line" } },
    { ...from, id },
  );
};
const ids = async (w: ChatsWorld, line?: string) =>
  (await w.messages(line)).map(({ _id }) => _id);
let taps = 0;
const save = async (
  w: ChatsWorld,
  messageIds: readonly MessageId[],
  fields: object = {},
  actor: Actor = w.second,
) => {
  const { customerId } = (await w.chatRow()) ?? {};
  return allowed(
    await actor.mutation(problems.save, {
      ...PROBLEM,
      customerId: customerId!,
      requestId: `tap-${(taps += 1)}`,
      messageIds: [...messageIds],
      ...fields,
    }),
  );
};
const saved = async (...args: Parameters<typeof save>) => {
  const answer = await save(...args);
  if (!answer.ok) throw new Error(JSON.stringify(answer));
  return answer.documentId as Id<"customerComplaints">;
};
const open = async (
  w: ChatsWorld,
  problemId: string,
  actor: Actor = w.second,
) => allowed(await actor.query(problems.get, { problemId }))!;
const links = async (
  w: ChatsWorld,
  problemId: Id<"customerComplaints">,
  actor: Actor = w.second,
) => allowed(await actor.mutation(problems.signChatPhotos, { problemId }));
/** A linked chat with words, two photos and words: what somebody sends in a row. */
const wrote = async (w: ChatsWorld) => {
  const linked = await w.linked(undefined, w.second);
  await w.hear(photo("11"), photo("12"), says("They are wet", inGroup));
  const [, ...messageIds] = await ids(w);
  return { ...linked, messageIds };
};
const rows = (w: ChatsWorld) =>
  w.t.run((ctx) => ctx.db.query("customerComplaints").collect());

describe("saving", () => {
  it("names the messages, leaves their photos where they are, and marks them in the chat", async () => {
    const w = await chatsWorld();
    const { chatId, messageIds } = await wrote(w);
    const before = [...fake.servers.stored.keys()];
    const problemId = await saved(w, messageIds);
    expect((await rows(w))[0]).toMatchObject({
      files: [],
      messages: [
        { messageId: messageIds[0], photo: true },
        { messageId: messageIds[1], photo: true },
        { messageId: messageIds[2], photo: false },
      ],
    });
    expect([...fake.servers.stored.keys()]).toEqual(before);
    expect(await open(w, problemId)).toMatchObject({
      words: PROBLEM.words,
      chatId,
      files: [],
      chatPhotos: [
        { messageId: messageIds[0], state: "READY" },
        { messageId: messageIds[1], state: "READY" },
      ],
    });
    const { problems: list } = allowed(
      await w.second.query(problems.list, { view: "OPEN" }),
    );
    expect(list).toMatchObject([{ problemId, photos: 2 }]);
    // The first message of the chat was not taken along.
    expect(
      (await w.thread(chatId)).map(({ savedAsProblem }) => savedAsProblem),
    ).toEqual([true, true, true, undefined]);
  });

  it("saves one problem for the same tap twice", async () => {
    const w = await chatsWorld();
    const { messageIds } = await wrote(w);
    const tap = { requestId: "one-tap" };
    const first = await save(w, messageIds, tap);
    expect(await save(w, messageIds, tap)).toEqual({
      ...first,
      replayed: true,
    });
    expect(await rows(w)).toHaveLength(1);
    // On purpose, later, it is another problem.
    await saved(w, messageIds);
    expect(await rows(w)).toHaveLength(2);
  });

  it("refuses what is not the customer's, not in one chat, or not there, and keeps nothing", async () => {
    const w = await chatsWorld();
    const { chatId, messageIds } = await wrote(w);
    await w.answer(chatId);
    await w.hear(
      says("In another chat", { group: OTHER_GROUP }),
      says("Deleted soon", { ...inGroup, id: "77" }),
      unsends("77", inGroup),
    );
    const all = await w.messages();
    const id = (found: (typeof all)[number] | undefined) => found!._id;
    const foreign = await w.t.run((ctx) => {
      const { _id, _creationTime, ...row } = all[0]!;
      return ctx.db.insert("customerLineMessages", { ...row, orgId: w.orgB });
    });
    const first = messageIds[0]!;
    const elsewhere = await ids(w, OTHER_GROUP);
    const ours = id(all.find(({ from }) => from === "STAFF"));
    const deleted = id(all.find(({ deletedAt }) => deletedAt !== undefined));
    for (const [wrong, gone] of [
      [[first, ...elsewhere], elsewhere],
      [[ours], [ours]],
      [[deleted, first], [deleted]],
      [[first, foreign], [foreign]],
      [[foreign], [foreign]],
    ] as const)
      // The form learns what to leave out, and never more than that.
      expect(await save(w, wrong)).toEqual({
        ok: false,
        code: "MESSAGE_NOT_THERE",
        gone,
      });
    // Who may change customers and may not read the chats takes nothing along.
    const editor = await chatsWorld(NO_CHATS);
    const theirs = await wrote(editor);
    expect(
      await save(editor, theirs.messageIds, {}, editor.admin),
    ).toMatchObject({ code: "MESSAGE_NOT_THERE", gone: theirs.messageIds });
    for (const world of [w, editor]) {
      expect(await rows(world)).toEqual([]);
      expect(
        (await world.rows("customerLineMessages")).filter(({ keep }) => keep),
      ).toEqual([]);
    }
  });

  it("takes words and files only: a place or a sticker stays for two years at most", async () => {
    const w = await chatsWorld();
    await w.linked();
    await w.hear(
      sends(
        { type: "location", title: "Dock", latitude: 13.7, longitude: 100.5 },
        { ...inGroup, id: "41" },
      ),
      sends(
        { type: "sticker", packageId: "1", stickerId: "2" },
        { ...inGroup, id: "42" },
      ),
    );
    const [, ...odd] = await ids(w);
    expect(odd).toHaveLength(2);
    expect(await save(w, odd)).toMatchObject({ gone: odd });
    expect((await w.messages()).some(({ keep }) => keep)).toBe(false);
  });

  it("refuses a chat that is not a customer's any more", async () => {
    const w = await chatsWorld();
    const { chatId, customerId, messageIds } = await wrote(w);
    await saved(w, messageIds.slice(0, 1));
    const { version } = await w.chatRow();
    await w.admin.mutation(api.customerLine.chats.notCustomer, {
      chatId,
      expectedVersion: version,
    });
    expect(await save(w, messageIds.slice(0, 1), { customerId })).toMatchObject(
      { code: "MESSAGE_NOT_THERE" },
    );
  });

  it("takes 20 messages, and 10 photos together with those that are added", async () => {
    const w = await chatsWorld();
    await w.linked();
    await w.hear(
      ...Array.from({ length: 9 }, (_, n) => photo(String(20 + n))),
      ...Array.from({ length: 12 }, (_, n) => says(`Line ${n}`, inGroup)),
    );
    const [, ...all] = await ids(w);
    expect(await save(w, all)).toMatchObject({ field: "messageIds" });
    const added = async () => {
      const started = allowed(
        await w.second.mutation(problems.startPhoto, {
          contentType: "image/jpeg",
          size: 9,
        }),
      );
      if (started.status !== "pending") throw new Error(started.status);
      return started.documentId;
    };
    const [one, two] = [await added(), await added()];
    const messageIds = all.slice(0, 20);
    expect(await save(w, messageIds, { files: [one, two] })).toMatchObject({
      field: "files",
    });
    const problemId = await saved(w, messageIds, { files: [one] });
    // Nor can another one be added later.
    const change = (fields: object) =>
      save(w, [], { problemId, expectedVersion: 1, ...fields });
    expect(await change({ files: [one, two] })).toMatchObject({
      field: "files",
    });
    expect(await change({ files: [two] })).toMatchObject({ ok: true });
  });
});

describe("afterwards", () => {
  it("shows the photos to whoever may read the problem, also without the chats", async () => {
    const w = await chatsWorld(NO_CHATS);
    const { messageIds } = await wrote(w);
    const problemId = await saved(w, messageIds);
    const seen = await open(w, problemId, w.admin);
    expect(seen.chatPhotos).toHaveLength(2);
    expect(seen).not.toHaveProperty("chatId");
    const signed = await links(w, problemId, w.admin);
    expect(signed.map(({ messageId }) => messageId)).toEqual(
      messageIds.slice(0, 2),
    );
    for (const { url } of signed) expect((await fetch(url)).status).toBe(200);
    // The chat itself stays closed to them, and the problem to others.
    expect(
      (
        await w.admin.mutation(api.customerLine.chatMessages.files, {
          chatId: (await w.chatRow())._id,
          messageIds,
        })
      ).ok,
    ).toBe(false);
    expect(await links(w, problemId, w.other)).toEqual([]);
  });

  it("keeps its messages when it is changed, and takes no others", async () => {
    const w = await chatsWorld();
    const { messageIds } = await wrote(w);
    const other = await w.customer("Bangna Bakery");
    const problemId = await saved(w, messageIds.slice(0, 1));
    const change = { problemId, expectedVersion: 1, customerId: other };
    expect(await save(w, messageIds.slice(1), change)).toMatchObject({
      field: "messageIds",
    });
    expect(await save(w, [], change)).toMatchObject({ ok: true });
    expect(await open(w, problemId)).toMatchObject({
      customer: { name: "Bangna Bakery" },
      chatPhotos: [{ messageId: messageIds[0], state: "READY" }],
    });
  });

  it("loses what the customer deletes in LINE, and says so", async () => {
    const w = await chatsWorld();
    const { messageIds } = await wrote(w);
    const problemId = await saved(w, messageIds);
    const { lineMessageId, files } = (await w.messages())[1]!;
    const words = (await w.messages())[3]!;
    await w.hear(
      unsends(lineMessageId!, inGroup),
      unsends(words.lineMessageId!, inGroup),
    );
    expect(fake.servers.stored.has(files![0]!.key!)).toBe(false);
    expect(JSON.stringify(await w.messages())).not.toContain("They are wet");
    expect(await open(w, problemId)).toMatchObject({
      // Staff wrote these.
      words: PROBLEM.words,
      chatPhotos: [
        { messageId: messageIds[0], state: "DELETED" },
        { messageId: messageIds[1], state: "READY" },
      ],
    });
    expect(
      (await links(w, problemId)).map(({ messageId }) => messageId),
    ).toEqual([messageIds[1]]);
  });

  it("gets a photo that was still on its way", async () => {
    const w = await chatsWorld();
    await w.linked();
    fake.servers.answers.content.push(() => new Response("", { status: 202 }));
    await w.hear(photo("15"));
    const [, messageId] = await ids(w);
    const problemId = await saved(w, [messageId!]);
    const state = async () =>
      (await open(w, problemId)).chatPhotos.map((one) => one.state);
    expect(await state()).toEqual(["LOADING"]);
    await w.pass(10 * MINUTE);
    expect(await state()).toEqual(["READY"]);
  });
});

describe("what a saved problem uses", () => {
  const stillThere = async (w: ChatsWorld, problemId: string) => {
    expect((await open(w, problemId)).chatPhotos).toMatchObject([
      { state: "READY" },
    ]);
    const [link] = await links(w, problemId as Id<"customerComplaints">);
    expect((await fetch(link!.url)).status).toBe(200);
  };

  it("outlives “Not a customer”", async () => {
    const w = await chatsWorld();
    const { chatId, messageIds } = await wrote(w);
    const problemId = await saved(w, [messageIds[0]!, messageIds[2]!]);
    const { version } = await w.chatRow();
    allowed(
      await w.admin.mutation(api.customerLine.chats.notCustomer, {
        chatId,
        expectedVersion: version,
      }),
    );
    await w.now();
    expect(await ids(w)).toEqual([messageIds[0], messageIds[2]]);
    expect(fake.servers.stored.size).toBe(1);
    await stillThere(w, problemId);
    // There is no chat to open any more.
    expect(await open(w, problemId)).not.toHaveProperty("chatId");
  });

  it("outlives two years of the daily clean-up", async () => {
    const w = await chatsWorld();
    const { messageIds } = await wrote(w);
    const problemId = await saved(w, [messageIds[1]!]);
    await w.pass(messagesMs + DAY);
    await w.t.mutation(internal.customerLine.retention.dispatch, {});
    await w.now();
    expect(await ids(w)).toEqual([messageIds[1]]);
    expect(fake.servers.stored.size).toBe(1);
    await stillThere(w, problemId);
  });

  it("outlives a chat that nobody linked", async () => {
    const w = await chatsWorld();
    const customerId = await w.customer("Siam Foods");
    await w.hear(
      photo("13", { by: ALICE }),
      says("Said after it", { by: ALICE }),
      photo("14", { by: BOB }),
    );
    const [messageId] = await ids(w, ALICE);
    const problemId = await saved(w, [messageId!], { customerId });
    await w.pass(unlinkedMs + DAY);
    await w.t.mutation(internal.customerLine.retention.dispatch, {});
    await w.now();
    expect(Date.now()).toBeGreaterThan(START + unlinkedMs);
    expect(await w.rows("customerLineMessages")).toMatchObject([
      { _id: messageId },
    ]);
    await stillThere(w, problemId);
  });
});
