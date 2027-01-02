/**
 * A customer is asked once in LINE whether everything arrived, and answers with
 * one tap: when the question goes out and when not, what a tap does, and what
 * the thread and the stock say of it.
 */
import { describe, expect, it, vi } from "vitest";

import {
  ALICE,
  allowed,
  BOB,
  chatsIn,
  GROUP,
  HOUR,
  MINUTE,
  modules,
  OTHER_GROUP,
  presses,
  reset,
  says,
  START,
  status,
  withFakeServers,
  type Event,
} from "@tests/fixtures/chats-world";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { CODE } from "../../convex/model/authorization/featureRegistry";
import type { ChosenFlow } from "../../convex/model/stock/flow";
import {
  QUESTION_BUTTON,
  questionText,
  TAP_ANSWERS,
  TAP_COUNTS_MS,
} from "../../convex/model/stock/question";
import type { ChosenTrucks } from "../../convex/model/stock/trucks";
import * as dayChecks from "../../convex/stock/dayChecks";
import * as history from "../../convex/stock/history";
import * as jobRecord from "../../convex/stock/jobRecord";
import { arrivalWorld } from "@tests/fixtures/arrival-world";
import { expectRefused } from "@tests/fixtures/domain-results";
import { expectWritten } from "@tests/fixtures/stock-world";

type Sending = Doc<"stockDispatches">;

const CUSTOMER_LINE = CODE.customerLine;
const line = withFakeServers();
/** 10:00 in the morning there. */
const at = (day: number, time: string) =>
  Date.parse(`2027-01-${String(day).padStart(2, "0")}T${time}:00+07:00`);

/** Trucks that are expected after six hours, and a customer with a chat. */
async function askingWorld({
  trucks = {},
  arrive = "skip",
  linked = true,
}: {
  readonly trucks?: ChosenTrucks;
  readonly arrive?: ChosenFlow["arrive"];
  readonly linked?: boolean;
} = {}) {
  const stock = await arrivalWorld(arrive, {
    ...{ modules, grants: [CUSTOMER_LINE.read, CUSTOMER_LINE.sendReply] },
  });
  expectWritten(
    await stock.trucks({
      ask: true,
      carriers: [{ id: "chai", name: "Chai Express", hours: 6, usual: true }],
      ...trucks,
    }),
  );
  const chats = await chatsIn(stock.world);
  const customerId = await stock.customerOf(stock.siam);
  if (linked) await chats.link(customerId);
  const sending = async (nth = 0) => {
    const truck = await stock.sent([stock.s[nth]!]);
    await chats.now();
    return stock.sendingOf(truck);
  };
  /** A change on the road, and what follows it at once. */
  const road = async (answer: Promise<unknown>) => {
    expectWritten(await answer);
    await chats.now();
  };
  const row = async ({ _id }: Sending) => (await stock.world.get(_id))!;
  const asked = async ({ _id }: Sending) =>
    (await stock.sendingPage(_id)).asked;
  /** The code behind the button that the customer has. */
  const code = () =>
    line.servers.arrived.at(-1)!.messages[0]!.template!.actions[0]!.data;
  /** The question is in their chat. */
  const sendingAsked = async () => {
    const one = await sending();
    await road(stock.delivered(one));
    await chats.pass(MINUTE);
    return one;
  };
  /** The person of these tests works in these warehouses only. */
  const worksIn = (...warehouseIds: readonly Id<"warehouses">[]) =>
    stock.world.t.run(async (ctx) => {
      const [member] = await ctx.db
        .query("memberships")
        .withIndex("by_orgId_userId", (q) =>
          q.eq("orgId", chats.orgA).eq("userId", chats.userA),
        )
        .collect();
      const scope = { orgId: chats.orgA, membershipId: member!._id };
      for (const { _id, membershipId } of await ctx.db
        .query("membershipWarehouses")
        .collect())
        if (membershipId === member!._id) await ctx.db.delete(_id);
      await ctx.db.patch(member!._id, { scopeMode: "WAREHOUSE_SCOPED" });
      for (const warehouseId of warehouseIds)
        await ctx.db.insert("membershipWarehouses", { ...scope, warehouseId });
    });
  /** What the thread says of it, the last one first. */
  const inThread = async (kind: "NOTE" | "QUESTION") =>
    (await chats.thread((await chats.chatRow())._id)).filter(
      (message) => message.kind === kind,
    );
  /** One right, for every role that has it: taken away, and given again. */
  const right = (code: string) => {
    let had: Doc<"rolePermissions">[] = [];
    const rights = () =>
      stock.world.t.run(async (ctx) =>
        (await ctx.db.query("rolePermissions").collect()).filter(
          ({ permissionCode }) => permissionCode === code,
        ),
      );
    return {
      take: async () => {
        had = await rights();
        await stock.world.t.run(async (ctx) => {
          for (const { _id } of had) await ctx.db.delete(_id);
        });
      },
      give: () =>
        stock.world.t.run(async (ctx) => {
          for (const { _id, _creationTime, ...row } of had) {
            void [_id, _creationTime];
            await ctx.db.insert("rolePermissions", row);
          }
        }),
    };
  };
  /** Everything a tap could change. */
  const everything = () =>
    stock.world.t.run(async (ctx) => ({
      sendings: await ctx.db.query("stockDispatches").collect(),
      history: await ctx.db.query("stockHistory").collect(),
      jobs: await ctx.db.query("stockPackJobs").collect(),
      messages: await ctx.db.query("customerLineMessages").collect(),
      chats: await ctx.db.query("customerLineChats").collect(),
    }));
  const changesNothing = async (...events: readonly Event[]) => {
    const before = await everything();
    await chats.hear(...events);
    expect(await everything()).toEqual(before);
  };
  return {
    ...{ stock, chats, customerId, sending, road, row, asked, code },
    ...{ sendingAsked, changesNothing, right, worksIn, inThread },
  };
}

describe("The question", () => {
  it("goes out once, a minute after somebody saw that it was delivered", async () => {
    const w = await askingWorld();
    const sending = await w.sending();
    expect(await w.asked(sending)).toEqual({
      state: "ASKS",
      at: START + 6 * HOUR,
    });
    // Two people press at once.
    await Promise.all([
      w.road(w.stock.delivered(sending)),
      w.road(w.stock.delivered(sending)),
    ]);
    expect(await w.asked(sending)).toEqual({
      state: "ASKS",
      at: START + MINUTE,
    });
    await w.chats.pass(MINUTE - 1);
    expect(line.servers.pushes).toEqual([]);
    await w.chats.pass(1);
    const text = questionText({ number: sending.number, pallets: 1 });
    expect(line.servers.pushes).toMatchObject([
      {
        to: GROUP,
        messages: [
          {
            type: "template",
            altText: text,
            template: {
              type: "buttons",
              text,
              actions: [{ type: "postback", label: QUESTION_BUTTON }],
            },
          },
        ],
      },
    ]);
    expect(await w.asked(sending)).toEqual({
      state: "ASKED",
      at: START + MINUTE,
    });
    // The time it was expected comes, and nobody is asked again.
    await w.chats.pass(48 * HOUR);
    expect(line.servers.pushes).toHaveLength(1);
    expect((await w.row(sending)).arrival).toBeUndefined();
  });

  it("goes out when it should be there and nobody pressed anything", async () => {
    const w = await askingWorld();
    const sending = await w.sending();
    await w.chats.pass(6 * HOUR - 1);
    expect(line.servers.pushes).toEqual([]);
    await w.chats.pass(1);
    expect(line.servers.arrived).toHaveLength(1);
    await w.road(w.stock.delivered(sending));
    await w.chats.pass(HOUR);
    expect(line.servers.pushes).toHaveLength(1);
  });

  it("goes by the time that counts, however often it was moved", async () => {
    const w = await askingWorld();
    const sending = await w.sending();
    await w.road(w.stock.follow(sending, { expectedAt: at(4, "19:00") }));
    await w.road(w.stock.follow(sending, { expectedAt: at(4, "12:00") }));
    await w.road(w.stock.follow(sending, { expectedAt: at(4, "18:00") }));
    await w.chats.pass(at(4, "18:00") - START - 1);
    expect(line.servers.pushes).toEqual([]);
    await w.chats.pass(1);
    expect(line.servers.arrived).toHaveLength(1);
  });

  it("waits for the morning, and is dropped when it is not needed then", async () => {
    const w = await askingWorld();
    const [late, moved, said] = [
      await w.sending(0),
      await w.sending(1),
      await w.sending(2),
    ];
    for (const sending of [late, moved, said])
      await w.road(w.stock.follow(sending, { expectedAt: at(4, "21:30") }));
    await w.chats.pass(at(4, "22:00") - START);
    expect(await w.asked(late)).toEqual({
      state: "ASKS",
      at: at(5, "08:00"),
    });
    await w.road(w.stock.follow(moved, { expectedAt: at(5, "12:00") }));
    await w.road(w.stock.saying(said));
    await w.chats.pass(at(5, "08:00") - at(4, "22:00") - 1);
    expect(line.servers.pushes).toEqual([]);
    await w.chats.pass(1);
    expect(line.servers.pushes.map(({ messages }) => messages[0]!.altText)) //
      .toEqual([questionText({ number: late.number, pallets: 1 })]);
    await w.chats.pass(4 * HOUR);
    expect(line.servers.pushes).toHaveLength(2);
  });

  it.each([
    ["LINE may have it", () => line.servers.lost, 1],
    ["LINE was busy", () => status(429), 0],
  ] as const)(
    "waits for the morning with its next try when %s",
    async (_why, answer, there) => {
      const w = await askingWorld();
      const sending = await w.sending();
      line.servers.answers.push.push(answer(), status(429));
      await w.road(w.stock.follow(sending, { expectedAt: at(4, "19:58") }));
      await w.chats.pass(at(4, "20:30") - START);
      expect(line.servers.pushes).toHaveLength(2);
      expect(line.servers.arrived).toHaveLength(there);
      const morning = { state: "ASKS", at: at(5, "08:00") };
      expect(await w.asked(sending)).toEqual(morning);
      await w.chats.pass(at(5, "08:00") - Date.now() - 1);
      expect(line.servers.pushes).toHaveLength(2);
      await w.chats.pass(1);
      // With the same key, so LINE knows it when it has it.
      expect(line.servers.pushes).toHaveLength(3);
      expect(new Set(line.servers.pushes.map(({ key }) => key)).size).toBe(1);
      expect(line.servers.arrived).toHaveLength(1);
      expect(await w.asked(sending)).toMatchObject({ state: "ASKED" });
      await w.chats.pass(24 * HOUR);
      expect(line.servers.pushes).toHaveLength(3);
    },
  );

  it("does not go again in the morning when LINE forgot its key by then", async () => {
    const w = await askingWorld();
    const sending = await w.sending();
    line.servers.answers.push.push(line.servers.lost, reset);
    await w.road(w.stock.follow(sending, { expectedAt: at(4, "19:58") }));
    await w.chats.pass(at(4, "20:30") - START);
    await w.chats.t.run(async (ctx) => {
      const [question] = (
        await ctx.db.query("customerLineMessages").collect()
      ).filter(({ kind }) => kind === "QUESTION");
      await ctx.db.patch(question!._id, {
        keyMadeAt: question!.keyMadeAt! - 12 * HOUR,
      });
    });
    await w.chats.pass(24 * HOUR);
    expect(line.servers.pushes).toHaveLength(2);
    expect(await w.asked(sending)).toEqual({ state: "NOT_SURE", at: null });
  });

  it("is not tried in the last minute of the day, so the morning has every try", async () => {
    const w = await askingWorld();
    const sending = await w.sending();
    const night = at(4, "20:00");
    await w.road(w.stock.follow(sending, { expectedAt: night - MINUTE }));
    await w.chats.pass(at(4, "20:30") - START);
    const [question] = (await w.chats.messages()).filter(
      ({ kind }) => kind === "QUESTION",
    );
    expect(question).toMatchObject({
      ...{ state: "WAITING", attempts: 0, leavesAt: at(5, "08:00") },
    });
    // LINE is busy in the morning, and it goes as often as any other.
    line.servers.answers.push.push(...Array<typeof reset>(4).fill(status(429)));
    await w.chats.pass(at(5, "09:00") - Date.now());
    expect(line.servers.pushes).toHaveLength(4);
  });

  it("still goes out a little before that", async () => {
    const w = await askingWorld();
    const expectedAt = at(4, "20:00") - MINUTE - 1_000;
    await w.road(w.stock.follow(await w.sending(), { expectedAt }));
    await w.chats.pass(expectedAt - START);
    expect(line.servers.arrived).toHaveLength(1);
  });

  it("is stopped at the last moment when a try takes until the night", async () => {
    const w = await askingWorld();
    const sending = await w.sending();
    const night = at(4, "20:00");
    await w.road(w.stock.follow(sending, { expectedAt: at(5, "12:00") }));
    await w.chats.pass(night - 3 * MINUTE - START);
    await w.road(w.stock.delivered(sending));
    await w.chats.lose("stock/asking:deliver");
    await w.chats.pass(MINUTE);
    const { asking } = internal.stock;
    const { _id: messageId } = (await w.chats.messages()).at(-1)!;
    const taken = await w.chats.t.mutation(asking.claim, {
      ...{ messageId, codeHash: "hash" },
    });
    const mayLeave = () =>
      w.chats.t.query(asking.authorize, {
        ...{ messageId, leaseId: taken!.leaseId },
      });
    vi.setSystemTime(night - 1);
    expect(await mayLeave()).toBe(true);
    vi.setSystemTime(night);
    expect(await mayLeave()).toBe(false);
  });

  it("can be taken back with 'Delivered', and still goes out once after", async () => {
    const w = await askingWorld();
    const sending = await w.sending();
    await w.road(w.stock.delivered(sending));
    await w.chats.pass(MINUTE / 2);
    const thread = async () => {
      const { _id } = await w.chats.chatRow();
      return (await w.chats.thread(_id)).map(({ kind }) => kind);
    };
    expect(await thread()).toContain("QUESTION");
    await w.road(w.stock.notDelivered(sending));
    expect(await thread()).not.toContain("QUESTION");
    await w.chats.pass(HOUR);
    expect(line.servers.pushes).toEqual([]);
    await w.road(w.stock.delivered(sending));
    await w.chats.pass(HOUR);
    expect(line.servers.pushes).toHaveLength(1);
    // And never again once it is in the chat.
    await w.road(w.stock.notDelivered(sending));
    await w.road(w.stock.delivered(sending));
    await w.chats.pass(24 * HOUR);
    expect(line.servers.pushes).toHaveLength(1);
  });

  it("waits a minute while staff put right what arrived", async () => {
    const w = await askingWorld();
    const sending = await w.sending();
    await w.road(w.stock.delivered(sending));
    await w.road(w.stock.saying(sending));
    await w.chats.pass(HOUR);
    await w.road(w.stock.unsaying(sending));
    await w.chats.pass(MINUTE / 2);
    const [pallet] = sending.pallets;
    await w.road(
      w.stock.saying(sending, [{ palletId: pallet!.palletId, arrived: 100 }]),
    );
    await w.chats.pass(HOUR);
    expect(line.servers.pushes).toEqual([]);
    // Nobody says it after all, so the customer is asked.
    await w.road(w.stock.unsaying(sending));
    await w.chats.pass(MINUTE);
    expect(line.servers.pushes).toHaveLength(1);
  });

  it("does not leave any more once the setting is off", async () => {
    const w = await askingWorld();
    await w.road(w.stock.delivered(await w.sending()));
    expectWritten(await w.stock.trucks({ ask: false }));
    await w.chats.pass(HOUR);
    expect(line.servers.pushes).toEqual([]);
  });

  it("is dropped when the truck had not left after all", async () => {
    const w = await askingWorld();
    const sending = await w.sending();
    await w.road(w.stock.follow(sending, { expectedAt: at(4, "21:30") }));
    await w.chats.pass(at(4, "21:31") - START);
    await w.road(w.stock.back(sending.shipmentId));
    await w.chats.pass(48 * HOUR);
    expect(line.servers.pushes).toEqual([]);
  });

  it("goes to the chat they used last, of those that work", async () => {
    const w = await askingWorld();
    await w.chats.pass(MINUTE);
    await w.chats.link(w.customerId, OTHER_GROUP);
    await w.sendingAsked();
    await w.chats.pass(MINUTE);
    await w.chats.hear(says("Hello", { group: GROUP }));
    const next = await w.sending(1);
    await w.road(w.stock.delivered(next));
    await w.chats.pass(MINUTE);
    expect(line.servers.pushes.map(({ to }) => to)) //
      .toEqual([OTHER_GROUP, GROUP]);
  });

  it("is not asked without the setting, and then the page says nothing", async () => {
    const w = await askingWorld({ trucks: { ask: false } });
    const sending = await w.sending();
    await w.road(w.stock.delivered(sending));
    await w.chats.pass(24 * HOUR);
    expect(line.servers.pushes).toEqual([]);
    expect(await w.asked(sending)).toBeNull();
    // Switched on later, it does not start with what was delivered before.
    expectWritten(await w.stock.trucks({ ask: true }));
    await w.chats.pass(24 * HOUR);
    expect(line.servers.pushes).toEqual([]);
    expect(await w.asked(sending)).toEqual({ state: "NOT_ASKED", at: null });
  });

  it("is never about a truck from before it was switched on", async () => {
    const w = await askingWorld({ trucks: { ask: false } });
    const [moved, seen] = [await w.sending(0), await w.sending(1)];
    await w.chats.pass(HOUR);
    expectWritten(await w.stock.trucks({ ask: true }));
    await w.road(w.stock.follow(moved, { expectedAt: at(4, "15:00") }));
    const notAsked = async () => {
      for (const sending of [moved, seen])
        expect(await w.asked(sending)) //
          .toEqual({ state: "NOT_ASKED", at: null });
    };
    await notAsked();
    await w.road(w.stock.delivered(seen));
    await w.road(w.stock.saying(seen));
    await w.road(w.stock.unsaying(seen));
    await w.chats.pass(24 * HOUR);
    expect(line.servers.pushes).toEqual([]);
    await notAsked();
    // Another setting of the trucks does not start it anew.
    const next = await w.sending(2);
    await w.chats.pass(1);
    expectWritten(await w.stock.trucks({ late: true }));
    await w.road(w.stock.delivered(next));
    await w.chats.pass(MINUTE);
    expect(line.servers.pushes).toHaveLength(1);
  });

  it("begins anew when it was off for a while", async () => {
    const w = await askingWorld();
    const [timed, waiting] = [await w.sending(0), await w.sending(1)];
    await w.road(w.stock.follow(timed, { expectedAt: at(5, "12:00") }));
    await w.road(w.stock.follow(waiting, { expectedAt: at(4, "21:00") }));
    await w.chats.pass(at(4, "21:30") - START);
    expect(await w.asked(waiting)).toMatchObject({ state: "ASKS" });
    expectWritten(await w.stock.trucks({ ask: false }));
    expect(await w.asked(waiting)).toBeNull();
    expectWritten(await w.stock.trucks({ ask: true }));
    for (const sending of [timed, waiting])
      expect(await w.asked(sending)).toEqual({ state: "NOT_ASKED", at: null });
    await w.chats.pass(48 * HOUR);
    expect(line.servers.pushes).toEqual([]);
  });

  it("comes at its time for a truck that left before there was an account", async () => {
    const w = await askingWorld();
    const account = (primary: boolean) =>
      w.chats.t.run((ctx) => ctx.db.patch(w.chats.connectionId, { primary }));
    await account(false);
    const sending = await w.sending();
    expect(await w.asked(sending)).toEqual({ state: "NOT_ASKED", at: null });
    await account(true);
    expect(await w.asked(sending)).toEqual({
      state: "ASKS",
      at: START + 6 * HOUR,
    });
    await w.chats.pass(6 * HOUR - 1);
    expect(line.servers.pushes).toEqual([]);
    await w.chats.pass(1);
    expect(line.servers.arrived).toHaveLength(1);
  });

  it("is switched on only by who may answer customers, and off by others", async () => {
    const w = await askingWorld({ trucks: { ask: false } });
    const settings = () =>
      w.stock.read<{ ask: boolean; mayAsk: boolean }>(dayChecks.settings);
    const answers = w.right(CUSTOMER_LINE.sendReply);
    await answers.take();
    expect(await settings()).toMatchObject({ ask: false, mayAsk: false });
    const refusal = await w.stock.trucks({ ask: true, late: true });
    expectRefused(refusal, "NOT_ALLOWED");
    expect(await settings()).toMatchObject({ ask: false, late: false });
    expectWritten(await w.stock.trucks({ late: true }));
    await answers.give();
    expect(await settings()).toMatchObject({ mayAsk: true });
    expectWritten(await w.stock.trucks({ ask: true }));
    await answers.take();
    expectWritten(await w.stock.trucks({ ask: false }));
    expectRefused(await w.stock.trucks({ ask: true }), "NOT_ALLOWED");
  });

  it("is only for the eyes of who handles goods", async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    expect(await w.asked(sending)).toMatchObject({ state: "ASKED" });
    await w.right(CODE.stock.handleGoods).take();
    expect(await w.stock.sendingPage(sending._id)).toMatchObject({
      ...{ number: sending.number, asked: null },
    });
  });

  it("is not asked for a customer nobody has to ask", async () => {
    const w = await askingWorld({ arrive: "off" });
    const sending = await w.sending();
    await w.chats.pass(24 * HOUR);
    expect(line.servers.pushes).toEqual([]);
    expect(await w.asked(sending)).toBeNull();
  });

  it.each([
    ["there is no chat", false, async () => undefined],
    [
      "the group was left",
      true,
      async ({ chats }: Awaited<ReturnType<typeof askingWorld>>) =>
        chats.change({ away: true }),
    ],
    [
      "the LINE account is off",
      true,
      async ({ chats }: Awaited<ReturnType<typeof askingWorld>>) =>
        chats.t.run((ctx) =>
          ctx.db.patch(chats.connectionId, { state: "disconnected" }),
        ),
    ],
  ] as const)(
    "says that nobody asked when %s",
    async (_why, linked, happens) => {
      const w = await askingWorld({ linked });
      await happens(w);
      const sending = await w.sending();
      expect(await w.asked(sending)).toEqual({ state: "NOT_ASKED", at: null });
      await w.road(w.stock.delivered(sending));
      await w.chats.pass(24 * HOUR);
      expect(line.servers.pushes).toEqual([]);
      expect(await w.asked(sending)).toEqual({ state: "NOT_ASKED", at: null });
    },
  );

  it("leaves under the right of who pressed, also in one warehouse only", async () => {
    const w = await askingWorld();
    const [may, mayNot] = [await w.sending(0), await w.sending(1)];
    await w.worksIn(w.stock.warehouseId);
    await w.road(w.stock.delivered(may));
    await w.chats.pass(MINUTE);
    expect(line.servers.pushes).toHaveLength(1);
    await w.road(w.stock.delivered(mayNot));
    await w.worksIn();
    await w.chats.pass(HOUR);
    expect(line.servers.pushes).toHaveLength(1);
    await w.worksIn(w.stock.warehouseId);
    expect(await w.asked(mayNot)).toEqual({ state: "NOT_ASKED", at: null });
  });

  it("arrives once, with the same button, when LINE's answer was lost", async () => {
    const w = await askingWorld();
    line.servers.answers.push.push(line.servers.lost, reset, status(500));
    const sending = await w.sendingAsked();
    await w.chats.pass(HOUR);
    expect(line.servers.pushes).toHaveLength(4);
    expect(new Set(line.servers.pushes.map((push) => JSON.stringify(push)))) //
      .toHaveProperty("size", 1);
    expect(line.servers.arrived).toHaveLength(1);
    expect(await w.asked(sending)).toMatchObject({ state: "ASKED" });
    await w.chats.hear(presses(w.code(), { group: GROUP }));
    expect(await w.row(sending)).toMatchObject({
      arrival: { byCustomer: true },
    });
  });

  it("says when nobody knows if it is there, and when LINE refused it", async () => {
    const w = await askingWorld();
    line.servers.answers.push.push(...Array<typeof reset>(4).fill(reset));
    const lost = await w.sendingAsked();
    await w.chats.pass(HOUR);
    expect(await w.asked(lost)).toEqual({ state: "NOT_SURE", at: null });
    line.servers.answers.push.push(status(400, "The message is invalid"));
    const refused = await w.sending(1);
    await w.road(w.stock.delivered(refused));
    await w.chats.pass(HOUR);
    expect(await w.asked(refused)).toEqual({ state: "NOT_ASKED", at: null });
  });
});

describe("The button 'All arrived'", () => {
  it("says it as the customer, everywhere, and thanks with the free answer", async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    await w.chats.hear(presses(w.code(), { group: GROUP }));
    const { arrival } = await w.row(sending);
    expect(arrival).toMatchObject({ at: Date.now(), byCustomer: true });
    expect(arrival).not.toHaveProperty("byUserId");
    expect(line.servers.replies.at(-1)).toMatchObject({
      text: TAP_ANSWERS.THANKS,
    });
    expect(line.servers.pushes).toHaveLength(1);
    expect(await w.stock.waiting()).toEqual([]);
    expect(await w.asked(sending)).toBeNull();
    expect(await w.stock.sendingPage(sending._id)).toMatchObject({
      said: { by: { id: "", name: "Siam (LINE)" } },
    });
    const { buildingId } = w.stock;
    const { items } = await w.stock.read<{ items: readonly object[] }>(
      history.entries,
      { buildingId, today: undefined },
    );
    expect(items[0]).toMatchObject({
      kind: "ARRIVED",
      by: { id: "", name: "Siam (LINE)" },
    });
    // The list to choose a person from has people only.
    expect(
      await w.stock.read(history.people, { buildingId, today: undefined }),
    ).toMatchObject([{ id: w.chats.userA }]);
    const record = await w.stock.read<{ items: readonly object[] }>(
      jobRecord.read,
      { jobId: w.stock.siam, today: undefined },
    );
    expect(record.items).toContainEqual(
      expect.objectContaining({ went: 400, arrived: 400, open: 0 }),
    );
    const { chatId } = (await w.chats.messages())[0]!;
    expect((await w.chats.thread(chatId))[0]).toMatchObject({
      kind: "QUESTION",
      from: "APP",
      state: "SENT",
      delivery: {
        ...{ number: sending.number, pallets: 1 },
        answered: { at: Date.now(), by: "Alice", counts: true },
      },
    });
  });

  it("counts for a must, and staff can take it back", async () => {
    const w = await askingWorld({ arrive: "must" });
    const sending = await w.sendingAsked();
    await w.chats.hear(presses(w.code(), { group: GROUP }));
    expect(await w.stock.waiting()).toEqual([]);
    await w.road(w.stock.unsaying(sending));
    expect(await w.stock.waiting()).toHaveLength(1);
    // The same tap once more does not say it again over the head of staff.
    await w.changesNothing(presses(w.code(), { group: GROUP }));
    expect(line.servers.replies.at(-1)!.text).toBe(TAP_ANSWERS.KNOWN);
    // And nobody is asked a second time.
    await w.chats.pass(24 * HOUR);
    expect(line.servers.pushes).toHaveLength(1);
    expect(await w.asked(sending)).toMatchObject({ state: "ASKED" });
  });

  it("does nothing the second time, whoever presses it", async () => {
    const w = await askingWorld();
    await w.sendingAsked();
    const first = presses(w.code(), { group: GROUP });
    await w.chats.hear(first, presses(w.code(), { group: GROUP, by: BOB }));
    // LINE gives the same one again.
    const thanks = line.servers.replies.length;
    await w.changesNothing({
      ...first,
      deliveryContext: { isRedelivery: true },
    });
    expect(line.servers.replies).toHaveLength(thanks);
    await w.changesNothing(presses(w.code(), { group: GROUP, by: null }));
    expect(line.servers.replies.slice(-3).map(({ text }) => text)).toEqual([
      TAP_ANSWERS.THANKS,
      TAP_ANSWERS.KNOWN,
      TAP_ANSWERS.KNOWN,
    ]);
  });

  it("does not change what staff said before", async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    const [pallet] = sending.pallets;
    await w.road(
      w.stock.saying(sending, [{ palletId: pallet!.palletId, arrived: 100 }]),
    );
    await w.chats.pass(TAP_COUNTS_MS);
    await w.changesNothing(presses(w.code(), { group: GROUP }));
    expect(line.servers.replies.at(-1)!.text).toBe(TAP_ANSWERS.KNOWN);
    expect((await w.row(sending)).arrival?.byUserId).toBe(w.chats.userA);
  });

  it("counts for a month, and says nothing of the day after that", async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    const code = w.code();
    const press = () => presses(code, { group: GROUP });
    const heard = () => line.servers.replies.at(-1)!.text;
    await w.chats.pass(TAP_COUNTS_MS + 1);
    await w.changesNothing(press());
    expect(heard()).toBe(TAP_ANSWERS.NOT_NEEDED);
    expect((await w.row(sending)).arrival).toBeUndefined();
    await w.road(w.stock.saying(sending));
    await w.changesNothing(press());
    expect(heard()).toBe(TAP_ANSWERS.NOT_NEEDED);
  });

  it("still counts on the last day of that month", async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    await w.chats.pass(TAP_COUNTS_MS);
    await w.chats.hear(presses(w.code(), { group: GROUP }));
    expect((await w.row(sending)).arrival).toMatchObject({ byCustomer: true });
  });

  describe("says that the question arrived", () => {
    const question = async (w: Awaited<ReturnType<typeof askingWorld>>) =>
      (await w.chats.messages()).find(({ kind }) => kind === "QUESTION")!;
    const IS_THERE = { state: "SENT", uncertain: false } as const;

    it("after LINE's answer was lost every time", async () => {
      const w = await askingWorld();
      line.servers.answers.push.push(line.servers.lost, reset, reset, reset);
      const sending = await w.sendingAsked();
      await w.chats.pass(HOUR);
      expect(await question(w)).toMatchObject({ reason: "LINE_NOT_SURE" });
      expect((await w.chats.chatRow()).last).toMatchObject({ kind: "TEXT" });
      await w.chats.hear(presses(w.code(), { group: GROUP }));
      const sent = await question(w);
      expect(sent).toMatchObject({ ...IS_THERE, at: START + MINUTE });
      expect(sent).not.toHaveProperty("reason");
      expect((await w.chats.chatRow()).last).toMatchObject({
        ...{ kind: "QUESTION", at: START + MINUTE },
      });
      // Staff take it back, and the page knows that they were asked.
      await w.road(w.stock.unsaying(sending));
      expect(await w.asked(sending)).toEqual({
        ...{ state: "ASKED", at: START + MINUTE },
      });
    });

    it("while it is still tried, which ends with that", async () => {
      const w = await askingWorld();
      line.servers.answers.push.push(line.servers.lost);
      await w.sendingAsked();
      const { _id } = await question(w);
      // A try that stopped before it wrote down how it ended.
      await w.chats.t.run((ctx) =>
        ctx.db.patch(_id, {
          ...{ leaseId: "lease", leaseExpiresAt: Date.now() + MINUTE },
        }),
      );
      await w.chats.hear(presses(w.code(), { group: GROUP }));
      const sent = await question(w);
      expect(sent).toMatchObject(IS_THERE);
      expect(sent).not.toHaveProperty("leaseId");
      expect(sent).not.toHaveProperty("leaseExpiresAt");
      await w.chats.pass(HOUR);
      expect(line.servers.pushes).toHaveLength(1);
    });

    it("also when somebody here said before what arrived", async () => {
      const w = await askingWorld();
      line.servers.answers.push.push(line.servers.lost, reset, reset, reset);
      const sending = await w.sendingAsked();
      await w.chats.pass(HOUR);
      await w.road(w.stock.saying(sending));
      await w.chats.hear(presses(w.code(), { group: GROUP }));
      expect(line.servers.replies.at(-1)!.text).toBe(TAP_ANSWERS.KNOWN);
      const sent = await question(w);
      expect(sent).toMatchObject(IS_THERE);
      expect(sent).not.toHaveProperty("answered");
      expect((await w.row(sending)).arrival?.byUserId).toBe(w.chats.userA);
    });
  });

  it("is not needed for a truck that had not left after all", async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    await w.road(w.stock.notDelivered(sending));
    await w.road(w.stock.back(sending.shipmentId));
    await w.changesNothing(presses(w.code(), { group: GROUP }));
    expect(line.servers.replies.at(-1)!.text).toBe(TAP_ANSWERS.NOT_NEEDED);
  });

  it("is deaf to every other chat and every other code", async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    const code = w.code();
    const other = await w.chats.customer("Another customer");
    await w.chats.link(other, OTHER_GROUP);
    const replies = line.servers.replies.length;
    await w.changesNothing(
      presses(code, { group: OTHER_GROUP }),
      presses(code, { by: ALICE }),
      presses("all-arrived", { group: GROUP }),
      presses(sending._id, { group: GROUP }),
      presses(`${code}=`, { group: GROUP }),
    );
    // Signed by the account of the other business.
    const response = await w.chats.call([presses(code, { group: GROUP })], "b");
    expect(response.status).toBe(200);
    await w.chats.now();
    expect((await w.row(sending)).arrival).toBeUndefined();
    // The chat is somebody else's by now, or nobody's.
    await w.chats.change({ customerId: other });
    await w.changesNothing(presses(code, { group: GROUP }));
    await w.chats.change({ state: "NEW", customerId: undefined });
    await w.changesNothing(presses(code, { group: GROUP }));
    expect(line.servers.replies).toHaveLength(replies);
  });

  it("shows nothing that means something, and keeps only a hash", async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    const code = w.code();
    const question = (await w.chats.messages()).find(
      ({ kind }) => kind === "QUESTION",
    )!;
    expect(code).toMatch(/^[\w+/=]{44}$/);
    for (const id of [sending._id, question._id, w.customerId])
      expect(code).not.toContain(id);
    expect(question.codeHash).toMatch(/^[0-9a-f]{64}$/);
    const { chatId } = question;
    for (const seen of [question, await w.chats.thread(chatId)])
      expect(JSON.stringify(seen)).not.toContain(code);
    expect(JSON.stringify(await w.chats.thread(chatId))) //
      .not.toContain(question.codeHash);
  });
});

describe("The notes in the thread", () => {
  it("say when a truck left and when it was delivered, as long as it is so", async () => {
    const w = await askingWorld({ trucks: { ask: false } });
    const before = await w.chats.chatRow();
    const truck = await w.stock.sent([w.stock.s[0]!, w.stock.s[1]!]);
    await w.chats.now();
    const sending = await w.stock.sendingOf(truck);
    const { _id: dispatchId, warehouseId, number } = sending;
    const about = { page: { dispatchId, warehouseId }, number, pallets: 2 };
    const notes = async () =>
      (await w.chats.thread(before._id)).filter(({ kind }) => kind === "NOTE");
    expect(await notes()).toMatchObject([
      {
        ...{ from: "APP", at: sending.sentAt, by: null, mine: false },
        delivery: { about: "LEFT", ...about },
      },
    ]);
    await w.chats.pass(HOUR);
    await w.road(w.stock.delivered(sending));
    expect(await notes()).toMatchObject([
      { at: START + HOUR, delivery: { about: "DELIVERED", ...about } },
      { at: sending.sentAt, delivery: { about: "LEFT" } },
    ]);
    await w.road(w.stock.notDelivered(sending));
    expect(await notes()).toHaveLength(1);
    await w.road(w.stock.back(truck));
    expect(await notes()).toEqual([]);
    // Nobody waits for an answer to a note, and no list shows it.
    expect(await w.chats.chatRow()).toEqual(before);
  });

  it("and the question make nobody wait, and take nobody off the list", async () => {
    const w = await askingWorld();
    const { _id: chatId, waitingSince } = await w.chats.chatRow();
    const waits = async () => {
      const { waitingSince, putOffSince, remindAt, reminded } =
        await w.chats.chatRow();
      return { waitingSince, putOffSince, remindAt, reminded };
    };
    const counts = async () =>
      allowed(await w.chats.admin.query(api.customerLine.chats.counts, {}));
    /** One that arrives, one that does not, and the tap on the first. */
    const everything = async (nth: number) => {
      const sending = await w.sending(nth);
      await w.road(w.stock.delivered(sending));
      await w.chats.pass(MINUTE);
      await w.chats.hear(presses(w.code(), { group: GROUP }));
      expect((await w.chats.chatRow()).last).toMatchObject({
        ...{ kind: "QUESTION", from: "APP" },
      });
    };

    // The customer wrote, and waits as long as before.
    expect(waitingSince).toBeTypeOf("number");
    const before = await waits();
    await everything(0);
    expect(await waits()).toEqual(before);
    expect(await counts()).toMatchObject({ needsYou: { count: 1 } });

    // Somebody took it off the list, and there it stays.
    const [last] = await w.chats.thread(chatId);
    allowed(
      await w.chats.admin.mutation(api.customerLine.chats.noAnswer, {
        ...{ chatId, seen: last!._id },
      }),
    );
    const off = await waits();
    expect(off.waitingSince).toBeUndefined();
    await everything(1);
    line.servers.answers.push.push(reset, reset, reset, reset);
    const failed = await w.sending(2);
    await w.road(w.stock.delivered(failed));
    await w.chats.pass(HOUR);
    expect((await w.chats.thread(chatId))[0]).toMatchObject({
      ...{ kind: "QUESTION", state: "FAILED" },
    });
    expect(await waits()).toEqual(off);
    expect(await counts()).toMatchObject({
      ...{ needsYou: { count: 0 }, followUp: { count: 0 } },
    });
  });

  it("name who of us said what arrived, and nobody as its writer", async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    const { _id: chatId } = await w.chats.chatRow();
    const asked = async () =>
      (await w.chats.thread(chatId)).find(({ kind }) => kind === "QUESTION")!;
    // It went out for the one who reads it here, who did not write it.
    const nobody = { by: null, mine: false };
    expect(await asked()).toMatchObject({ from: "APP", ...nobody });
    expect(
      (await w.chats.list("ALL")).find(({ _id }) => _id === chatId)?.last,
    ).toMatchObject({ kind: "QUESTION", ...nobody });
    expect((await asked()).delivery).not.toHaveProperty("said");

    const said = { at: Date.now(), by: "Fixture A" };
    await w.road(w.stock.saying(sending));
    expect((await asked()).delivery).toMatchObject({
      said: { ...said, all: true },
    });
    await w.road(w.stock.unsaying(sending));
    expect((await asked()).delivery).not.toHaveProperty("said");
    await w.chats.hear(presses(w.code(), { group: GROUP }));
    const pressed = (await asked()).delivery;
    expect(pressed).toMatchObject({ answered: { by: "Alice" } });
    // Only what one of us said. The customer's answer is its own.
    expect(pressed).not.toHaveProperty("said");
    await w.road(w.stock.unsaying(sending));
    const { palletId } = sending.pallets[0]!;
    await w.road(w.stock.saying(sending, [{ palletId, arrived: 100 }]));
    expect((await asked()).delivery).toMatchObject({
      ...{ answered: { by: "Alice" }, said: { ...said, all: false } },
    });
  });

  /** A truck that was delivered, and staff said that a part is missing. */
  const partMissing = async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    const { palletId } = sending.pallets[0]!;
    await w.road(w.stock.saying(sending, [{ palletId, arrived: 100 }]));
    const { warehouseId, _id: dispatchId } = sending;
    return { ...w, page: { dispatchId, warehouseId } };
  };
  type PartMissing = Awaited<ReturnType<typeof partMissing>>;

  it("lead to the delivery, and say what of it arrived, for who may open it", async () => {
    const w = await partMissing();
    const said = { at: Date.now(), by: "Fixture A", all: false };
    for (const warehouses of [undefined, [w.page.warehouseId]]) {
      if (warehouses) await w.worksIn(...warehouses);
      for (const { delivery } of await w.inThread("NOTE"))
        expect(delivery).toMatchObject({ page: w.page });
      expect((await w.inThread("QUESTION"))[0]!.delivery).toMatchObject({
        said,
      });
    }
  });

  it.each([
    [
      "may not read deliveries",
      (w: PartMissing) => w.right(CODE.buildings.read).take(),
    ],
    [
      "works in another warehouse",
      (w: PartMissing) => w.worksIn(w.stock.world.warehouses.bravoA),
    ],
    [
      "reads it once the chat is another customer's",
      async (w: PartMissing) =>
        w.chats.change({ customerId: await w.chats.customer("Another") }),
    ],
  ] as const)(
    "are only what the customer knows for somebody who %s",
    async (_who, happens) => {
      const w = await partMissing();
      const before = await w.inThread("NOTE");
      await happens(w);
      const notes = await w.inThread("NOTE");
      expect(notes).toEqual(
        before.map(({ delivery: { page: _page, ...words } = {}, ...row }) => ({
          ...row,
          delivery: words,
        })),
      );
      expect(notes).toMatchObject([
        { delivery: { about: "DELIVERED", pallets: 1 } },
        { delivery: { about: "LEFT", pallets: 1 } },
      ]);
      const [asked] = await w.inThread("QUESTION");
      expect(asked!.delivery).toEqual({
        number: notes[0]!.delivery!.number,
        pallets: 1,
      });
      // No other field has it either.
      expect(JSON.stringify([...notes, asked])).not.toContain(
        w.page.dispatchId,
      );
    },
  );

  it("say whether what the customer pressed still counts, to everybody", async () => {
    const w = await askingWorld();
    const sending = await w.sendingAsked();
    await w.chats.hear(presses(w.code(), { group: GROUP }));
    const pressed = { at: Date.now(), by: "Alice" };
    await w.right(CODE.buildings.read).take();
    const answered = async () =>
      (await w.inThread("QUESTION"))[0]!.delivery!.answered;
    expect(await answered()).toEqual({ ...pressed, counts: true });
    // The truck was taken back, whatever was said of it before.
    const truckIs = (undoneAt: number | undefined) =>
      w.chats.t.run((ctx) => ctx.db.patch(sending._id, { undoneAt }));
    await truckIs(Date.now());
    expect(await answered()).toEqual({ ...pressed, counts: false });
    await truckIs(undefined);
    await w.road(w.stock.unsaying(sending));
    expect(await answered()).toEqual({ ...pressed, counts: false });
    // Staff said it then, and that is no answer of the customer.
    await w.road(w.stock.saying(sending));
    expect(await answered()).toEqual({ ...pressed, counts: false });
  });

  it("bring no chat back that somebody said is no customer's", async () => {
    const w = await askingWorld();
    line.servers.answers.push.push(async () => {
      // On its way to LINE, before the messages of the chat are deleted.
      await w.chats.change({
        ...{ state: "NOT_CUSTOMER", customerId: undefined },
        ...{ last: undefined, lastAt: undefined, waitingSince: undefined },
      });
      return Response.json({});
    });
    await w.sendingAsked();
    expect(line.servers.pushes).toHaveLength(1);
    const chat = await w.chats.chatRow();
    expect(chat).not.toHaveProperty("last");
    expect(chat).not.toHaveProperty("lastAt");
    expect(await w.chats.list("ALL")).toEqual([]);
  });

  it("never offer to ask again, also when it may not have arrived", async () => {
    const w = await askingWorld();
    line.servers.answers.push.push(line.servers.lost, reset, reset, reset);
    await w.sendingAsked();
    await w.chats.pass(HOUR);
    const { _id: chatId } = await w.chats.chatRow();
    const [question] = await w.chats.thread(chatId);
    expect(question).toMatchObject({
      ...{ kind: "QUESTION", state: "FAILED", reason: "LINE_NOT_SURE" },
    });
    expect(question).not.toHaveProperty("sendAgainUntil");
    expect(
      allowed(
        await w.chats.admin.mutation(api.customerLine.chatMessages.again, {
          ...{ chatId, messageId: question!._id, seen: question!._id },
        }),
      ),
    ).toEqual({ code: "MESSAGE_NOT_FOUND" });
    await w.chats.pass(HOUR);
    expect(line.servers.pushes).toHaveLength(4);
  });

  it("are not written without a chat, and never stop the work", async () => {
    const w = await askingWorld({ linked: false });
    const sending = await w.sending();
    await w.road(w.stock.delivered(sending));
    await w.chats.pass(24 * HOUR);
    expect(await w.chats.rows("customerLineMessages")).toEqual([]);
  });

  it("do not hide what a customer wrote while a question waits", async () => {
    const w = await askingWorld();
    const sending = await w.sending();
    await w.road(w.stock.follow(sending, { expectedAt: at(4, "21:00") }));
    await w.chats.pass(at(4, "21:01") - START);
    const { _id: chatId } = await w.chats.chatRow();
    const [seen] = await w.chats.thread(chatId);
    expect(seen).toMatchObject({
      ...{ kind: "QUESTION", state: "WAITING" },
      delivery: { leavesAt: at(5, "08:00") },
    });
    await w.chats.pass(MINUTE);
    await w.chats.hear(says("Two boxes are wet", { group: GROUP }));
    const wrote = Date.now();
    await w.chats.answer(chatId, { seen: seen!._id });
    expect((await w.chats.chatRow()).waitingSince).toBe(wrote);
    await w.chats.pass(at(5, "08:00") - Date.now());
    expect((await w.chats.thread(chatId))[0]).toMatchObject({
      ...{ kind: "QUESTION", state: "SENT", at: at(5, "08:00") },
    });
    expect((await w.chats.chatRow()).last).toMatchObject({ kind: "QUESTION" });
  });
});

it("refuses a second answer of staff after the customer's, with their name", async () => {
  const w = await askingWorld();
  const sending = await w.sendingAsked();
  await w.chats.hear(presses(w.code(), { group: GROUP }));
  const answer = await w.stock.saying(sending);
  expectRefused(answer, "ARRIVED_ALREADY");
  expect(JSON.stringify(answer)).toContain("Siam (LINE)");
});
