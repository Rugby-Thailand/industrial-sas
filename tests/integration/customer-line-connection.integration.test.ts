import { describe, expect, it } from "vitest";

import {
  ALICE,
  allowed,
  chatsWorld,
  GROUP,
  joins,
  leaves,
  lineId,
  OTHER_GROUP,
  says,
  START,
  withFakeServers,
  type ChatsWorld,
} from "../fixtures/chats-world";
import { api, internal } from "../../convex/_generated/api";

/** The company's LINE account: whose it is, its test, and when it changes. */
withFakeServers();
const { setup, events } = internal.customerLine;
const { connection } = api.customerLine;
const BOT_A = lineId("U", 0xa);
const NEW_BOT = lineId("U", 0xc);

async function save(
  as: ChatsWorld["admin"],
  botUserId: string,
  fields: object = {},
) {
  const actor = (await as.query(setup.authorizeConnection, {}))!;
  return as.mutation(setup.saveConnection, {
    ...actor,
    botUserId,
    basicId: "@fixture",
    name: "Fixture OA",
    secretCiphertext: "sealed-verifier",
    tokenCiphertext: "sealed-sender",
    webhookKey: crypto.randomUUID(),
    ...fields,
  });
}
const stored = (w: ChatsWorld) =>
  w.t.run((ctx) => ctx.db.get(w.connectionId)).then((row) => row!);

describe("whose account it is", () => {
  it("never takes over another business's account, or believes who a caller says they are", async () => {
    const w = await chatsWorld();
    expect(await save(w.other, BOT_A)).toEqual({
      ok: false,
      code: "BOT_CLAIMED",
    });
    expect(await save(w.admin, NEW_BOT, { orgId: w.orgB })).toEqual({
      ok: false,
      code: "FORBIDDEN",
    });
    const row = await stored(w);
    for (const wrong of [
      { destination: lineId("U", 0xb), revision: row.revision },
      { destination: BOT_A, revision: row.revision + 1 },
    ])
      expect(
        await w.t.mutation(events.acceptEvents, {
          connectionId: w.connectionId,
          ...wrong,
          events: [
            {
              eventId: "one",
              timestamp: START,
              kind: "GROUP",
              lineId: GROUP,
              type: "join",
            },
          ],
        }),
      ).toEqual({ status: "stale" });
    expect(await w.rows("customerLineChats")).toEqual([]);
  });

  it("shows the account to staff without anything that is sealed", async () => {
    const w = await chatsWorld();
    expect(
      allowed(await w.admin.query(connection.getPrimaryConnectionSummary, {})),
    ).toEqual({ name: "Fixture OA", basicId: "@fixture", state: "active" });
    const shown = allowed(
      await w.admin.query(connection.getPrimaryConnection, {}),
    );
    const { sealedSender, sealedVerifier } = await stored(w);
    for (const secret of [sealedSender!, sealedVerifier!, BOT_A])
      expect(JSON.stringify(shown)).not.toContain(secret);
  });
});

describe("the test of an account", () => {
  const target = async (w: ChatsWorld, line = OTHER_GROUP) => ({
    ...(await w.admin.query(setup.authorizeConnection, {}))!,
    connectionId: w.connectionId,
    chatId: (await w.chatRow(line))._id,
  });
  const read = async (w: ChatsWorld, line?: string) =>
    w.admin.query(setup.readConnectionTest, await target(w, line));

  it("goes to a new chat only, so that no customer gets it", async () => {
    const w = await chatsWorld();
    await w.linked();
    await w.hear(joins(OTHER_GROUP, START - 5), says("Hello"));
    expect(await read(w, GROUP)).toBeNull();
    expect(await read(w)).toMatchObject({ to: OTHER_GROUP });
    expect(await read(w, ALICE)).toMatchObject({ to: ALICE });
    await w.hear(leaves(OTHER_GROUP, START));
    expect(await read(w)).toBeNull();
    await w.hear(joins(OTHER_GROUP, START + 1));
    expect(
      await w.admin.query(setup.readConnectionTest, {
        ...(await target(w)),
        actorId: "forged",
      }),
    ).toBeNull();
    // Before LINE ever called, the address is not proven.
    await w.t.run((ctx) =>
      ctx.db.patch(w.connectionId, { webhookVerifiedAt: undefined }),
    );
    expect(await read(w)).toBeNull();
  });

  it("proves nothing when the account was connected again meanwhile", async () => {
    const w = await chatsWorld();
    await w.hear(joins(OTHER_GROUP));
    const proof = (await read(w))!;
    expect(await save(w.admin, BOT_A)).toMatchObject({
      ok: true,
      connection: { state: "setup" },
    });
    // LINE found the new address already, and only the test was before that.
    await w.t.run((ctx) =>
      ctx.db.patch(w.connectionId, { webhookVerifiedAt: START }),
    );
    expect(await read(w)).toMatchObject({ revision: proof.revision + 1 });
    expect(
      await w.admin.mutation(setup.finishConnectionTest, {
        ...(await target(w)),
        revision: proof.revision,
        chatVersion: proof.chatVersion,
      }),
    ).toBe(false);
    expect(await stored(w)).toMatchObject({ state: "setup" });
  });
});

describe("an account that is changed", () => {
  it("keeps its chats when it is connected again, and answers only after a test", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const { sealedSender, sealedVerifier, webhookKey } = await stored(w);
    await save(w.admin, BOT_A, {
      secretCiphertext: sealedVerifier,
      tokenCiphertext: sealedSender,
    });
    // Its address stays, and what customers write meanwhile is saved.
    expect((await stored(w)).webhookKey).toBe(webhookKey);
    await w.hear(says("Still there?", { group: GROUP }));
    expect(await w.look(chatId)).toMatchObject({
      state: "LINKED",
      last: { text: "Still there?" },
      problem: "LINE_CONNECTION_CLOSED",
    });
    expect(await w.answer(chatId)).toEqual({ code: "LINE_CONNECTION_CLOSED" });
  });

  it("leaves its chats behind when another one takes its place", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    await w.answer(chatId);
    expect(await save(w.admin, NEW_BOT)).toMatchObject({ ok: true });
    await w.now();
    expect((await w.messages()).at(-1)).toMatchObject({
      state: "FAILED",
      reason: "LINE_CONNECTION_CLOSED",
    });
    expect(await w.list("ALL")).toEqual([]);
    expect(await w.look(chatId)).toBeNull();
    expect((await w.call([says("Hello")])).status).toBe(404);
  });

  it("takes nothing in and keeps no key after it is disconnected", async () => {
    const w = await chatsWorld();
    const { chatId } = await w.linked();
    const theirs = await w.other.mutation(connection.disconnectConnection, {
      connectionId: w.connectionId,
    });
    expect(theirs.ok && theirs.value === null).toBe(false);
    expect(
      allowed(
        await w.admin.mutation(connection.disconnectConnection, {
          connectionId: w.connectionId,
        }),
      ),
    ).toBeNull();
    const row = await stored(w);
    expect(row.sealedSender ?? row.sealedVerifier).toBeUndefined();
    expect((await w.call([says("Hello")])).status).toBe(404);
    // What was said can still be read.
    expect(await w.thread(chatId)).toHaveLength(1);
    expect(await w.answer(chatId)).toEqual({ code: "LINE_CONNECTION_CLOSED" });
  });

  it("takes nothing in for a business that is closed", async () => {
    const w = await chatsWorld();
    await w.t.run((ctx) => ctx.db.patch(w.orgA, { status: "SUSPENDED" }));
    expect((await w.call([says("Hello")])).status).toBe(404);
    expect(await w.rows("customerLineMessages")).toEqual([]);
  });
});
