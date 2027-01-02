import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { encryptLineCredential } from "../../convex/customerLine/transportCrypto";
import { LINK_LIMITS } from "../../convex/model/sales/links";
import {
  allowed,
  lineChat,
  lineId,
  sales,
  salesWorld,
  saved,
} from "../fixtures/sales-world";

/**
 * The paper in the customer's LINE chat. LINE is a stand-in for `fetch`, with
 * its rule for retry keys; no message leaves the test.
 */
const TOKEN = "line-access-token-fixture";
const KEY = Buffer.alloc(32, 41).toString("base64");
const START = Date.UTC(2027, 0, 4, 3);
const HOLD = 5_000;
const HOUR = 60 * 60_000;

type Push = { to: string; text: string; key: string };
type Reply = () => Response | Promise<Response>;
const status =
  (code: number, message = ""): Reply =>
  () =>
    Response.json({ message }, { status: code });
const reset: Reply = () => Promise.reject(new Error("connection reset"));

function fakeLine() {
  const calls: Push[] = [];
  /** What the group shows. */
  const arrived: Push[] = [];
  /** Answers instead of the usual one, in order. */
  const answers: Reply[] = [];
  const month = {
    quota: { type: "limited", value: 300 } as object,
    used: 0,
    members: 4,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const request = new Request(input, init);
      expect(request.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
      const { pathname } = new URL(request.url);
      if (pathname === "/v2/bot/message/quota")
        return Response.json(month.quota);
      if (pathname === "/v2/bot/message/quota/consumption")
        return Response.json({ totalUsage: month.used });
      if (pathname.endsWith("/members/count"))
        return Response.json({ count: month.members });
      expect(pathname).toBe("/v2/bot/message/push");
      const body = (await request.json()) as {
        to: string;
        messages: { text: string }[];
      };
      const push = {
        to: body.to,
        text: body.messages[0]!.text,
        key: request.headers.get("x-line-retry-key")!,
      };
      calls.push(push);
      const answer = answers.shift();
      if (answer) return await answer();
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
    }),
  );
  /** LINE takes the message, and the answer is lost on the way back. */
  const lost: Reply = () => {
    arrived.push(calls.at(-1)!);
    return reset();
  };
  return { calls, arrived, answers, month, lost };
}

let line: ReturnType<typeof fakeLine>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  vi.stubEnv("LINE_SECRETS_KEY", KEY);
  line = fakeLine();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function lineWorld(...more: Parameters<typeof salesWorld>) {
  const w = await salesWorld(...more);
  const sealedSender = await encryptLineCredential(TOKEN, "access-token", KEY);
  const { t } = w.world;
  await t.run((ctx) => ctx.db.patch(w.connectionId, { sealedSender }));
  type At = Awaited<ReturnType<typeof w.ready>>;
  const sendLine = async (from: At, chatId?: Id<"customerLineChats">) =>
    allowed(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(from),
        way: "LINE",
        ...(chatId ? { chatId } : {}),
      }),
    );
  const look = async (quotationId: string) =>
    allowed(await w.nok.as.query(sales.lineSending.get, { quotationId }))!;
  const page = async (quotationId: string) =>
    allowed(await w.nok.as.query(sales.reads.get, { quotationId }))!;
  const messages = () =>
    t.run((ctx) => ctx.db.query("customerLineMessages").collect());
  const takeBack = async (from: At) => {
    const [message] = (await look(from.quotationId)).messages;
    return allowed(
      await w.nok.as.mutation(sales.lineSending.takeBack, {
        ...w.at(from),
        messageId: message!.messageId,
      }),
    );
  };
  /** Let time pass, with everything that is due in it. */
  const pass = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  /**
   * Everything that is still planned, however far away, one time after the
   * other. A worker ends before time moves on, as its call to LINE would
   * otherwise run into its own time limit.
   */
  const settle = async () => {
    for (let round = 0; round < 50; round += 1) {
      const planned = await t.run(async (ctx) =>
        (await ctx.db.system.query("_scheduled_functions").collect())
          .filter(({ state }) => state.kind === "pending")
          .map(({ scheduledTime }) => scheduledTime),
      );
      if (planned.length === 0) return;
      // A test that set the clock left the timers behind.
      await pass(Math.max(1_000, Math.min(...planned) - Date.now()));
    }
    throw new Error("The worker never stops planning itself");
  };
  const change = (
    fields: Partial<
      Omit<Doc<"customerLineChats">, "customerId" | "last" | "lastAt">
    > & {
      customerId?: Id<"customers"> | undefined;
      last?: undefined;
      lastAt?: number | undefined;
    },
  ) => t.run((ctx) => ctx.db.patch(w.chatId, fields));
  return {
    ...w,
    t,
    sendLine,
    look,
    page,
    messages,
    takeBack,
    pass,
    settle,
    change,
  };
}

describe("what arrives in the customer's group", () => {
  it("is what is on the paper, in Thai, and nothing of ours", async () => {
    const w = await lineWorld();
    const ready = await w.ready();
    const { text } = await w.look(ready.quotationId);
    const sent = saved({
      ok: true,
      value: await w.sendLine(ready),
    });
    expect(sent.status).toBe("SENT");
    await w.settle();
    expect(line.calls).toHaveLength(1);
    expect(line.arrived[0]).toMatchObject({
      to: `C${"1".padStart(32, "0")}`,
      text: [
        "เรียน Rayong Wiring Systems",
        "ใบเสนอราคา QT-0001",
        "ยอดรวม 53,928.00 บาท (รวมภาษีมูลค่าเพิ่มแล้ว)",
        "ยืนราคาถึงวันที่ 31 มกราคม 2642",
        "ขอบคุณที่ไว้วางใจให้เราเสนอราคา",
      ].join("\n"),
    });
    expect(text).toBe(line.arrived[0]!.text);
    const { messages } = await w.look(ready.quotationId);
    expect(messages).toEqual([
      expect.objectContaining({
        state: "SENT",
        chatName: "Group 1",
        by: "Nok",
        canTakeBack: false,
      }),
    ]);
    // What went is in the group; nothing here needs the words any more.
    expect((await w.messages())[0]!.text).toBeUndefined();
    expect(await w.page(ready.quotationId)).toMatchObject({
      status: "SENT",
      waitsFor: "CUSTOMER",
      offer: { sentWays: ["LINE"] },
    });
  });
});

describe("one message for each version and group", () => {
  it("sends once for a double tap, a second person and a later tap", async () => {
    const w = await lineWorld();
    const mint = await w.member("Mint", "SALES_CONTACT");
    const ready = await w.ready();
    const args = { ...w.at(ready), way: "LINE" as const };
    const [first, second, other] = await Promise.all([
      w.nok.as.mutation(sales.sending.send, args),
      w.nok.as.mutation(sales.sending.send, args),
      mint.as.mutation(sales.sending.send, { ...w.at(ready), way: "LINE" }),
    ]);
    expect(saved(first).replayed).toBe(false);
    expect(saved(second).replayed).toBe(true);
    expect(allowed(other)).toMatchObject({ code: "VERSION_CONFLICT" });
    const again = await w.sendLine(saved(first));
    await w.settle();
    if (!again.ok) throw new Error("Expected the later tap to do nothing");
    expect((await w.sendLine(again)).ok).toBe(true);
    await w.settle();
    expect(line.calls).toHaveLength(1);
    expect(await w.messages()).toHaveLength(1);
  });

  it("sends once when the worker runs twice at the same time", async () => {
    const w = await lineWorld();
    await w.sendLine(await w.ready());
    const [message] = await w.messages();
    vi.setSystemTime(START + HOLD);
    const deliver = () =>
      w.t.action(internal.sales.lineSending.deliver, {
        messageId: message!._id,
      });
    await Promise.all([deliver(), deliver()]);
    await deliver();
    await w.settle();
    expect(line.calls).toHaveLength(1);
  });

  it("arrives once after a crash between sending and saving", async () => {
    const w = await lineWorld();
    await w.sendLine(await w.ready());
    const [message] = await w.messages();
    vi.setSystemTime(START + HOLD);
    // The first worker sends it and stops before it can write that down.
    const claim = (await w.t.mutation(internal.sales.lineSending.claim, {
      messageId: message!._id,
      codeHash: "a".repeat(64),
    }))!;
    line.arrived.push({ to: claim.to, text: claim.text, key: claim.retryKey });
    await w.settle();
    expect(line.arrived).toHaveLength(1);
    expect(line.calls.map(({ key }) => key)).toEqual([claim.retryKey]);
    expect((await w.messages())[0]).toMatchObject({ state: "SENT" });
  });

  it("arrives once when LINE takes it and its answer is lost", async () => {
    const w = await lineWorld();
    line.answers.push(line.lost, status(503));
    await w.sendLine(await w.ready());
    await w.settle();
    expect(line.calls).toHaveLength(3);
    expect(new Set(line.calls.map(({ key }) => key)).size).toBe(1);
    expect(line.arrived).toHaveLength(1);
    expect((await w.messages())[0]).toMatchObject({ state: "SENT" });
  });

  it("sends a new version again, and one version to a second group", async () => {
    const w = await lineWorld();
    const second = await lineChat(w.world, 2, {
      connectionId: w.connectionId,
      customerId: w.customerId,
    });
    const ready = await w.ready();
    expect(await w.sendLine(ready)).toEqual({
      ok: false,
      code: "LINE_CHOOSE_CHAT",
      field: "chatId",
    });
    const one = await w.sendLine(ready, w.chatId);
    if (!one.ok) throw new Error("Expected the first group to get it");
    const two = await w.sendLine(one, second);
    if (!two.ok) throw new Error("Expected the second group to get it");
    await w.settle();
    expect(line.arrived.map(({ to }) => to.at(-1))).toEqual(["1", "2"]);
    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, w.at(two)),
    );
    const priced = saved(
      await w.fah.as.mutation(sales.prices.save, await w.priceArgs(next)),
    );
    await w.sendLine(priced, w.chatId);
    await w.settle();
    expect(line.arrived).toHaveLength(3);
    expect(line.arrived[2]!.text).toContain("(ฉบับที่ 2)");
  });
});

describe("five seconds to take it back", () => {
  it("lets nothing leave before they are over", async () => {
    const w = await lineWorld();
    const ready = await w.ready();
    await w.sendLine(ready);
    const [message] = await w.messages();
    vi.setSystemTime(START + HOLD - 1);
    await w.t.action(internal.sales.lineSending.deliver, {
      messageId: message!._id,
    });
    expect(line.calls).toHaveLength(0);
    expect((await w.look(ready.quotationId)).messages[0]).toMatchObject({
      state: "WAITING",
      canTakeBack: true,
    });
  });

  it("puts the quotation back as it was, and can be sent again", async () => {
    const w = await lineWorld();
    const ready = await w.ready();
    const before = await w.page(ready.quotationId);
    const sent = await w.sendLine(ready);
    if (!sent.ok) throw new Error("Expected it to be queued");
    const back = await w.takeBack(sent);
    if (!back.ok) throw new Error("Expected it to be taken back");
    expect(back.status).toBe("READY");
    const after = await w.page(ready.quotationId);
    expect(after.offer).toEqual(before.offer);
    expect(after.actions).toEqual(before.actions);
    await w.settle();
    expect(line.calls).toHaveLength(0);
    const { events } = allowed(
      await w.nok.as.query(sales.reads.history, {
        quotationId: ready.quotationId,
      }),
    );
    expect(events.map(({ kind }) => kind)).toContain("SENDING_TAKEN_BACK");
    // The price can change now, and the next message has the new one.
    const pricing = saved(
      await w.fah.as.mutation(sales.prices.takeBack, w.at(back)),
    );
    const cheaper = saved(
      await w.fah.as.mutation(
        sales.prices.save,
        await w.priceArgs(pricing, [430, 410]),
      ),
    );
    await w.sendLine(cheaper);
    await w.settle();
    expect(line.arrived).toHaveLength(1);
    expect(line.arrived[0]!.text).toContain("52,644.00");
  });

  it("gives the customer's last answer back with a second version", async () => {
    const w = await lineWorld();
    const first = await w.sendLine(await w.ready());
    if (!first.ok) throw new Error("Expected it to be queued");
    await w.settle();
    const asked = saved(
      await w.nok.as.mutation(sales.sending.answer, {
        ...w.at(first),
        versionNo: 1,
        kind: "CHANGE",
        message: "Can it be cheaper?",
      }),
    );
    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, w.at(asked)),
    );
    const priced = saved(
      await w.fah.as.mutation(sales.prices.save, await w.priceArgs(next)),
    );
    const second = await w.sendLine(priced);
    if (!second.ok) throw new Error("Expected it to be queued");
    expect((await w.page(first.quotationId)).answer).toBeUndefined();
    expect((await w.takeBack(second)).ok).toBe(true);
    expect((await w.page(first.quotationId)).answer).toMatchObject({
      kind: "CHANGE",
      message: "Can it be cheaper?",
    });
  });

  it("only takes LINE away when the paper was printed too", async () => {
    const w = await lineWorld();
    const printed = saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(await w.ready()),
        way: "PRINT",
      }),
    );
    const sent = await w.sendLine(printed);
    if (!sent.ok) throw new Error("Expected it to be queued");
    expect(await w.takeBack(sent)).toMatchObject({ ok: true, status: "SENT" });
    expect((await w.page(sent.quotationId)).offer?.sentWays).toEqual(["PRINT"]);
  });

  it("is too late once a worker has it", async () => {
    const w = await lineWorld();
    const sent = await w.sendLine(await w.ready());
    if (!sent.ok) throw new Error("Expected it to be queued");
    const [message] = await w.messages();
    vi.setSystemTime(START + HOLD);
    await w.t.mutation(internal.sales.lineSending.claim, {
      messageId: message!._id,
      codeHash: "a".repeat(64),
    });
    expect(await w.takeBack(sent)).toEqual({
      ok: false,
      code: "LINE_ALREADY_LEFT",
      field: "messageId",
    });
    await w.settle();
    expect(line.arrived).toHaveLength(1);
  });

  it("does not send a version that was replaced in the meantime", async () => {
    const w = await lineWorld();
    const sent = await w.sendLine(await w.ready());
    if (!sent.ok) throw new Error("Expected it to be queued");
    saved(await w.fah.as.mutation(sales.prices.newVersion, w.at(sent)));
    await w.settle();
    expect(line.calls).toHaveLength(0);
    expect((await w.messages())[0]).toMatchObject({
      state: "FAILED",
      reason: "LINE_NOT_NEEDED",
    });
    // The new version waits for its price, not for a message about the old one.
    expect(await w.page(sent.quotationId)).toMatchObject({
      status: "PRICING",
      waitsFor: "PRICE",
    });
  });
});

describe("a message that did not go", () => {
  it.each([
    ["LINE_LIMIT_REACHED", status(429, "You have reached your monthly limit.")],
    ["LINE_REFUSED", status(400, "Failed to send messages")],
    ["LINE_CONNECTION_CLOSED", status(401, "Authentication failed")],
  ] as const)(
    "says %s, waits for Customer contact, and goes again",
    async (reason, answer) => {
      const w = await lineWorld();
      line.answers.push(answer);
      const sent = await w.sendLine(await w.ready());
      if (!sent.ok) throw new Error("Expected it to be queued");
      const { quotationId } = sent;
      await w.settle();
      expect(line.calls).toHaveLength(1);
      expect((await w.look(quotationId)).messages[0]).toMatchObject({
        state: "FAILED",
        reason,
        canTakeBack: false,
      });
      const failed = await w.page(quotationId);
      expect(failed).toMatchObject({
        status: "SENT",
        waitsFor: "CONTACT",
        offer: { sentWays: [] },
      });
      const { events } = allowed(
        await w.nok.as.query(sales.reads.history, { quotationId }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({ kind: "LINE_NOT_SENT", text: reason }),
      );
      expect((await w.sendLine({ ...sent, ...failed })).ok).toBe(true);
      await w.settle();
      expect(line.arrived).toHaveLength(1);
      expect(await w.page(quotationId)).toMatchObject({
        waitsFor: "CUSTOMER",
        offer: { sentWays: ["LINE"] },
      });
    },
  );

  it("tries again by itself while LINE is busy, then says so", async () => {
    const w = await lineWorld();
    const busy = status(429, "The API rate limit has been exceeded.");
    line.answers.push(busy, busy, busy, busy);
    const sent = await w.sendLine(await w.ready());
    if (!sent.ok) throw new Error("Expected it to be queued");
    await w.pass(HOLD);
    expect(line.calls).toHaveLength(1);
    // Nothing left yet, so it can still be taken back.
    expect((await w.look(sent.quotationId)).messages[0]).toMatchObject({
      state: "WAITING",
      canTakeBack: true,
    });
    await w.settle();
    expect(line.calls).toHaveLength(4);
    expect((await w.messages())[0]).toMatchObject({
      state: "FAILED",
      reason: "LINE_BUSY",
      uncertain: false,
    });
  });

  it("is not sure when LINE never answers, and then only repeats itself", async () => {
    const w = await lineWorld();
    line.answers.push(line.lost, reset, reset, reset);
    const sent = await w.sendLine(await w.ready());
    if (!sent.ok) throw new Error("Expected it to be queued");
    await w.settle();
    const { quotationId } = sent;
    const [message] = (await w.look(quotationId)).messages;
    expect(message).toMatchObject({
      state: "FAILED",
      reason: "LINE_NOT_SURE",
      canTakeBack: false,
      sendAgainUntil: START + 23 * HOUR,
    });
    // It may be there, so LINE stays a way it went.
    expect(await w.page(quotationId)).toMatchObject({
      waitsFor: "CONTACT",
      offer: { sentWays: ["LINE"] },
    });
    // Too late for LINE to know the key: a second message could be a double.
    const now = Date.now();
    vi.setSystemTime(START + 23 * HOUR + 1);
    expect(await w.sendLine(sent)).toMatchObject({ code: "LINE_NOT_SURE" });
    vi.setSystemTime(now);
    expect((await w.sendLine(sent)).ok).toBe(true);
    await w.settle();
    expect(line.arrived).toHaveLength(1);
    expect(new Set(line.calls.map(({ key }) => key)).size).toBe(1);
    expect((await w.messages())[0]).toMatchObject({ state: "SENT" });
  });
});

describe("the customer's link in the message", () => {
  const ORIGIN = "https://app.example.com";
  const HEAD = `\nเปิดดูและตอบรับได้ที่ลิงก์นี้\n${ORIGIN}/quotation#`;
  beforeEach(() => {
    vi.stubEnv("STAFF_LINE_APP_ORIGIN", ORIGIN);
  });
  async function linkWorld() {
    const w = await lineWorld();
    const { t } = w;
    return {
      ...w,
      open: (code: string) => t.mutation(sales.customerPage.open, { code }),
      links: () =>
        t.run((ctx) => ctx.db.query("salesQuotationLinks").collect()),
      made: async (quotationId: Id<"salesQuotations">) =>
        allowed(
          await w.nok.as.query(sales.reads.history, { quotationId }),
        ).events.filter(({ kind }) => kind === "LINK_MADE"),
      /** One more code, as for the paper that is printed. */
      print: async (quotationId: Id<"salesQuotations">) =>
        (
          (await w.nok.as.action(sales.links.make, {
            requestId: w.requestId(),
            quotationId,
            linkNo: 1,
          })) as { value: { linkCode: string } }
        ).value.linkCode,
      close: async (quotationId: Id<"salesQuotations">, linkNo: number) =>
        saved(
          await w.nok.as.mutation(sales.links.close, {
            requestId: w.requestId(),
            quotationId,
            linkNo,
          }),
        ),
    };
  }
  const codeIn = ({ text }: Push) => {
    const [, rest] = text.split(HEAD);
    return rest!.split("\n")[0]!;
  };

  it("opens the page, and its code is only in the group", async () => {
    const w = await linkWorld();
    const ready = await w.ready();
    const { quotationId } = ready;
    const { text, hasLink } = await w.look(quotationId);
    expect(hasLink).toBe(true);
    await w.sendLine(ready);
    // Nothing is made before the five seconds are over.
    expect(await w.links()).toEqual([]);
    await w.settle();
    const [push] = line.arrived;
    const code = codeIn(push!);
    expect(code).toMatch(/^[\w-]{43}$/);
    expect(push!.text.replace(`${HEAD}${code}`, "")).toBe(text);
    expect(text).not.toContain(ORIGIN);
    expect(await w.open(code)).toMatchObject({
      ok: true,
      paper: { number: "QT-0001", versionNo: 1 },
    });
    expect(await w.made(quotationId)).toEqual([
      expect.objectContaining({ by: "Nok", versionNo: 1 }),
    ]);
    const { everything, quotas } = await w.t.run(async (ctx) => ({
      everything: JSON.stringify(
        await Promise.all(
          (
            [
              "customerLineMessages",
              "salesQuotationLinks",
              "salesLinkRoutes",
              "salesQuotationEvents",
              "auditEvents",
              "_scheduled_functions",
            ] as const
          ).map((table) =>
            table === "_scheduled_functions"
              ? ctx.db.system.query(table).collect()
              : ctx.db.query(table).collect(),
          ),
        ),
      ),
      quotas: await ctx.db.query("actionQuotas").collect(),
    }));
    expect(everything).toContain("codeHash");
    expect(everything).not.toContain(code);
    // It does not use up what Nok may make by hand.
    expect(quotas).toEqual([]);
  });

  it("is the link they have, so the printed paper and version 1 stay good", async () => {
    const w = await linkWorld();
    const printed = saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(await w.ready()),
        way: "PRINT",
      }),
    );
    const { quotationId } = printed;
    const paper = await w.print(quotationId);
    const sent = await w.sendLine(printed);
    if (!sent.ok) throw new Error("Expected it to be queued");
    await w.settle();
    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, w.at(sent)),
    );
    await w.sendLine(
      saved(
        await w.fah.as.mutation(sales.prices.save, await w.priceArgs(next)),
      ),
    );
    await w.settle();
    const codes = [paper, ...line.arrived.map(codeIn)];
    expect(new Set(codes).size).toBe(3);
    for (const code of codes)
      expect(await w.open(code)).toMatchObject({ paper: { versionNo: 2 } });
    expect(await w.links()).toMatchObject([{ no: 1, open: true, codes: 3 }]);
    expect(await w.made(quotationId)).toHaveLength(1);
  });

  it("is good in the message that arrived, when its answer was lost", async () => {
    const w = await linkWorld();
    line.answers.push(line.lost, status(503));
    await w.sendLine(await w.ready());
    await w.settle();
    // Three tries with three codes, and one key: LINE shows the first.
    expect(new Set(line.calls.map(({ key }) => key)).size).toBe(1);
    expect(new Set(line.calls.map(codeIn)).size).toBe(3);
    expect(line.arrived).toHaveLength(1);
    expect((await w.messages())[0]).toMatchObject({ state: "SENT" });
    for (const call of line.calls)
      expect((await w.open(codeIn(call))).ok).toBe(true);
    expect(await w.links()).toHaveLength(1);
  });

  it("is with nobody after a failure, and the next message uses it", async () => {
    const w = await linkWorld();
    line.answers.push(status(400, "Failed to send messages"));
    const sent = await w.sendLine(await w.ready());
    if (!sent.ok) throw new Error("Expected it to be queued");
    await w.settle();
    // Open, but its one code went nowhere and nobody can show it again.
    expect(line.arrived).toEqual([]);
    expect(await w.links()).toMatchObject([{ no: 1, open: true, codes: 1 }]);
    expect((await w.links())[0]).not.toHaveProperty("opened");
    await w.sendLine({ ...sent, ...(await w.page(sent.quotationId)) });
    await w.settle();
    expect((await w.open(codeIn(line.arrived[0]!))).ok).toBe(true);
    expect(await w.links()).toMatchObject([{ no: 1, open: true, codes: 2 }]);
    expect(await w.made(sent.quotationId)).toHaveLength(1);
  });

  it("is not made for a message that is stopped before it leaves", async () => {
    const w = await linkWorld();
    const sent = await w.sendLine(await w.ready());
    if (!sent.ok) throw new Error("Expected it to be queued");
    await w.change({ away: true });
    await w.settle();
    expect(line.calls).toEqual([]);
    expect(await w.links()).toEqual([]);
  });

  it("is a new one after somebody closed it, and closing stops that too", async () => {
    const w = await linkWorld();
    const printed = saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(await w.ready()),
        way: "PRINT",
      }),
    );
    const { quotationId } = printed;
    const paper = await w.print(quotationId);
    await w.sendLine(printed);
    await w.close(quotationId, 1);
    await w.settle();
    const code = codeIn(line.arrived[0]!);
    expect((await w.open(paper)).ok).toBe(false);
    expect((await w.open(code)).ok).toBe(true);
    await w.close(quotationId, 2);
    expect(await w.open(code)).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("is left out without an address of the app, or with too many codes", async () => {
    const w = await linkWorld();
    const printed = saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(await w.ready()),
        way: "PRINT",
      }),
    );
    const { quotationId } = printed;
    await w.print(quotationId);
    vi.stubEnv("STAFF_LINE_APP_ORIGIN", "");
    expect((await w.look(quotationId)).hasLink).toBe(false);
    vi.stubEnv("STAFF_LINE_APP_ORIGIN", ORIGIN);
    expect((await w.look(quotationId)).hasLink).toBe(true);
    const [link] = await w.links();
    await w.t.run((ctx) =>
      ctx.db.patch(link!._id, { codes: LINK_LIMITS.codes }),
    );
    const { text, hasLink } = await w.look(quotationId);
    expect(hasLink).toBe(false);
    await w.sendLine(printed);
    await w.settle();
    expect(line.arrived.map((push) => push.text)).toEqual([text]);
  });

  it("keeps the code out of what a log may hold", async () => {
    const w = await linkWorld();
    await w.sendLine(await w.ready());
    const [message] = await w.messages();
    vi.setSystemTime(START + HOLD);
    const codeHash = "a".repeat(64);
    const claim = await w.t.mutation(internal.sales.lineSending.claim, {
      messageId: message!._id,
      codeHash,
    });
    expect(claim).toMatchObject({ hasLink: true, text: message!.text });
    expect(claim!.text).not.toContain("#");
    const links = await w.t.run((ctx) =>
      ctx.db.query("salesLinkRoutes").collect(),
    );
    expect(links.map((code) => code.codeHash)).toEqual([codeHash]);
  });

  it("shows the version before while the new one can be taken back, whatever the clock says", async () => {
    const w = await linkWorld();
    const sent = await w.sendLine(await w.ready());
    if (!sent.ok) throw new Error("Expected it to be queued");
    await w.settle();
    const code = codeIn(line.arrived[0]!);
    const v1 = await w.open(code);
    if (!v1.ok) throw new Error("Expected version 1");
    const { quotationId } = sent;
    const say = (versionNo: number, sentAt: number) =>
      w.t.mutation(sales.customerPage.answer, {
        code,
        versionNo,
        sentAt,
        kind: "YES",
        name: "Khun Anan",
      });
    const { revision } = await w.page(quotationId);
    const next = saved(
      await w.fah.as.mutation(
        sales.prices.newVersion,
        w.at({ quotationId, revision }),
      ),
    );
    const second = await w.sendLine(
      saved(
        await w.fah.as.mutation(sales.prices.save, await w.priceArgs(next)),
      ),
    );
    if (!second.ok) throw new Error("Expected it to be queued");
    const v2SentAt = (await w.page(quotationId)).offer!.sentAt!;
    const at = Date.now();
    // Even after the five-second hold, a message that has not left yet still holds it back.
    for (const time of [at + HOLD - 1, at + HOLD, at + HOLD + 60_000]) {
      vi.setSystemTime(time);
      expect(await w.open(code)).toMatchObject({
        paper: { versionNo: 1, sentAt: v1.paper.sentAt },
        state: { can: [] },
      });
      // The page has the one before, and that is the newest it gets now.
      for (const [versionNo, sentAt, code] of [
        [1, v1.paper.sentAt, "STEP_IS_OVER"],
        [2, v2SentAt, "VERSION_CONFLICT"],
      ] as const)
        expect(await say(versionNo, sentAt)).toEqual({ ok: false, code });
    }
    // Once a try has a lease, it can no longer be taken back, so the page shows it.
    vi.setSystemTime(at + HOLD);
    const message = (await w.messages()).find(
      ({ versionNo }) => versionNo === 2,
    )!;
    const claimed = await w.t.mutation(internal.sales.lineSending.claim, {
      messageId: message._id,
      codeHash: "b".repeat(64),
    });
    expect(claimed).not.toBeNull();
    expect(await w.open(code)).toMatchObject({
      paper: { versionNo: 2, sentAt: v2SentAt },
      state: { can: ["YES", "CHANGE", "NO"] },
    });
    // If LINE was busy and the lease clears without arriving, it is held back again.
    await w.t.mutation(internal.sales.lineSending.finish, {
      messageId: message._id,
      leaseId: claimed!.leaseId,
      tried: { state: "rate_limited" },
    });
    expect(await w.open(code)).toMatchObject({
      paper: { versionNo: 1, sentAt: v1.paper.sentAt },
      state: { can: [] },
    });
    expect(await say(2, v2SentAt)).toEqual({
      ok: false,
      code: "VERSION_CONFLICT",
    });
    // Restore the fake clock to match the timer queue before settling.
    vi.setSystemTime(at);
    // Taken back during that retry, edited to another price, and re-sent as version 2.
    const back = saved({ ok: true, value: await w.takeBack(second) });
    const editing = saved(
      await w.fah.as.mutation(sales.prices.takeBack, w.at(back)),
    );
    const rePriced = saved(
      await w.fah.as.mutation(
        sales.prices.save,
        await w.priceArgs(editing, [430, 410]),
      ),
    );
    const resent = await w.sendLine(rePriced);
    if (!resent.ok) throw new Error("Expected it to be queued");
    await w.settle();
    const after = await w.open(code);
    expect(after).toMatchObject({
      ok: true,
      paper: { versionNo: 2, money: { netSatang: 4_920_000 } },
      state: { can: ["YES", "CHANGE", "NO"] },
    });
    if (!after.ok) throw new Error("Expected version 2");
    expect(after.paper.sentAt).toBeGreaterThan(v2SentAt);
    // The page that saw the earlier sending of version 2 cannot accept the new price.
    expect(await say(2, v2SentAt)).toEqual({
      ok: false,
      code: "VERSION_CONFLICT",
    });
    expect(await say(2, after.paper.sentAt)).toMatchObject({ ok: true });
  });

  it.each(["PRINT", "EMAIL"] as const)(
    "shows the new version at once when it went by %s too",
    async (way) => {
      const w = await linkWorld();
      const sent = await w.sendLine(await w.ready());
      if (!sent.ok) throw new Error("Expected it to be queued");
      await w.settle();
      const { quotationId } = sent;
      const { revision } = await w.page(quotationId);
      const next = saved(
        await w.fah.as.mutation(
          sales.prices.newVersion,
          w.at({ quotationId, revision }),
        ),
      );
      const second = await w.sendLine(
        saved(
          await w.fah.as.mutation(sales.prices.save, await w.priceArgs(next)),
        ),
      );
      if (!second.ok) throw new Error("Expected it to be queued");
      saved(
        await w.nok.as.mutation(sales.sending.send, {
          ...w.at(second),
          way,
        }),
      );
      const page = await w.open(codeIn(line.arrived[0]!));
      expect(page).toMatchObject({
        ok: true,
        paper: { versionNo: 2 },
        state: { can: ["YES", "CHANGE", "NO"] },
      });
    },
  );

  it("shows a first version at once, and never takes a yes for a price that was sent before", async () => {
    const w = await linkWorld();
    const ready = await w.ready();
    const { quotationId } = ready;
    const sent = await w.sendLine(ready);
    if (!sent.ok) throw new Error("Expected it to be queued");
    const code = await w.print(quotationId);
    const firstSentAt = (await w.page(quotationId)).offer!.sentAt!;
    // Somebody may copy the link while the message waits, such as for LINE.
    expect(await w.open(code)).toMatchObject({
      paper: { versionNo: 1, sentAt: firstSentAt },
      state: { can: ["YES", "CHANGE", "NO"] },
    });
    // Taken back, re-priced, and sent again: same version number, new sentAt.
    const back = saved({ ok: true, value: await w.takeBack(sent) });
    expect(await w.open(code)).toEqual({ ok: false, code: "NOT_FOUND" });
    const editing = saved(
      await w.fah.as.mutation(sales.prices.takeBack, w.at(back)),
    );
    const rePriced = saved(
      await w.fah.as.mutation(
        sales.prices.save,
        await w.priceArgs(editing, [430, 410]),
      ),
    );
    // A LINE message whose arrival is uncertain counts as arrived at once.
    line.answers.push(reset, reset, reset, reset);
    const again = await w.sendLine(rePriced);
    if (!again.ok) throw new Error("Expected it to be queued");
    await w.settle();
    expect((await w.messages())[0]).toMatchObject({
      state: "FAILED",
      reason: "LINE_NOT_SURE",
      uncertain: true,
    });
    const opened = await w.open(code);
    expect(opened).toMatchObject({
      ok: true,
      paper: { versionNo: 1, money: { netSatang: 4_920_000 } },
      state: { can: ["YES", "CHANGE", "NO"] },
    });
    if (!opened.ok) throw new Error("Expected version 1");
    expect(opened.paper.sentAt).toBeGreaterThan(firstSentAt);
    expect(
      await w.t.mutation(sales.customerPage.answer, {
        code,
        versionNo: 1,
        sentAt: firstSentAt,
        kind: "YES",
        name: "Khun Anan",
      }),
    ).toEqual({ ok: false, code: "VERSION_CONFLICT" });
    expect(
      await w.t.mutation(sales.customerPage.answer, {
        code,
        versionNo: 1,
        sentAt: opened.paper.sentAt,
        kind: "YES",
        name: "Khun Anan",
      }),
    ).toMatchObject({ ok: true });
  });

  it("holds a version sent by LINE again after a failure, and opens once one of two groups leaves", async () => {
    const w = await linkWorld();
    const secondChat = await lineChat(w.world, 2, {
      connectionId: w.connectionId,
      customerId: w.customerId,
    });
    const first = await w.sendLine(await w.ready(), w.chatId);
    if (!first.ok) throw new Error("Expected it to be queued");
    await w.settle();
    const code = codeIn(line.arrived[0]!);
    const { quotationId } = first;
    const { revision } = await w.page(quotationId);
    const next = saved(
      await w.fah.as.mutation(
        sales.prices.newVersion,
        w.at({ quotationId, revision }),
      ),
    );
    const ready2 = saved(
      await w.fah.as.mutation(sales.prices.save, await w.priceArgs(next)),
    );
    // First try fails definitely (400): sentWays is now empty, cannot be taken back.
    line.answers.push(status(400, "Bad request"));
    const v2 = await w.sendLine(ready2, w.chatId);
    if (!v2.ok) throw new Error("Expected it to be queued");
    await w.settle();
    expect((await w.page(quotationId)).offer!.sentWays).toEqual([]);
    // Sent by LINE again well after v2.sentAt + HOLD: held while it can be taken back.
    vi.setSystemTime(Date.now() + 60_000);
    const retry = await w.sendLine(
      { ...v2, ...(await w.page(quotationId)) },
      w.chatId,
    );
    if (!retry.ok) throw new Error("Expected it to be queued");
    const alsoSecond = await w.sendLine(retry, secondChat);
    if (!alsoSecond.ok) throw new Error("Expected second group to be queued");
    expect(await w.open(code)).toMatchObject({
      paper: { versionNo: 1 },
      state: { can: [] },
    });
    // Claiming only one group means version 2 can no longer be taken back, so it opens.
    const msg1 = (await w.messages()).find(
      ({ versionNo, chatId }) => versionNo === 2 && chatId === w.chatId,
    )!;
    vi.setSystemTime(Date.now() + HOLD);
    expect(
      await w.t.mutation(internal.sales.lineSending.claim, {
        messageId: msg1._id,
        codeHash: "c".repeat(64),
      }),
    ).not.toBeNull();
    expect(await w.open(code)).toMatchObject({
      paper: { versionNo: 2 },
      state: { can: ["YES", "CHANGE", "NO"] },
    });
  });

  it("keeps the answer by the link when a new version is taken back", async () => {
    const w = await linkWorld();
    const sent = await w.sendLine(await w.ready());
    if (!sent.ok) throw new Error("Expected it to be queued");
    await w.settle();
    const { quotationId } = sent;
    const v1 = await w.open(codeIn(line.arrived[0]!));
    if (!v1.ok) throw new Error("Expected version 1");
    const said = await w.t.mutation(sales.customerPage.answer, {
      code: codeIn(line.arrived[0]!),
      versionNo: 1,
      sentAt: v1.paper.sentAt,
      kind: "CHANGE",
      message: "Can it be cheaper?",
    });
    expect(said.ok).toBe(true);
    const { revision } = await w.page(quotationId);
    const next = saved(
      await w.fah.as.mutation(
        sales.prices.newVersion,
        w.at({ quotationId, revision }),
      ),
    );
    const second = await w.sendLine(
      saved(
        await w.fah.as.mutation(sales.prices.save, await w.priceArgs(next)),
      ),
    );
    if (!second.ok) throw new Error("Expected it to be queued");
    expect((await w.takeBack(second)).ok).toBe(true);
    expect((await w.page(quotationId)).answer).toMatchObject({
      kind: "CHANGE",
      byLink: true,
    });
    // The page is at version 1 again, where nothing can be answered now.
    expect(await w.open(codeIn(line.arrived[0]!))).toMatchObject({
      paper: { versionNo: 1 },
      state: { can: [] },
    });
  });
});

describe("where it can go", () => {
  it("answers before sending when there is no way, and saves nothing", async () => {
    const w = await lineWorld();
    const ready = await w.ready();
    const { quotationId } = ready;
    const refusedWith = async (code: string) => {
      expect((await w.look(quotationId)).problem).toBe(code);
      expect(await w.sendLine(ready)).toEqual({
        ok: false,
        code,
        field: "chatId",
      });
    };
    await w.change({ away: true });
    await refusedWith("LINE_CHAT_CLOSED");
    await w.change({ away: false });
    const connection = (fields: Partial<Doc<"customerLineConnections">>) =>
      w.t.run((ctx) => ctx.db.patch(w.connectionId, fields));
    await connection({ state: "disconnected" });
    await refusedWith("LINE_CONNECTION_CLOSED");
    await connection({ state: "active", primary: false });
    await refusedWith("LINE_NOT_CONNECTED");
    await connection({ primary: true });
    const customer = (state: "ACTIVE" | "ARCHIVED") =>
      w.t.run((ctx) => ctx.db.patch(w.customerId, { status: state }));
    await customer("ARCHIVED");
    await refusedWith("LINE_CUSTOMER_CHANGED");
    await customer("ACTIVE");
    await w.change({ state: "NEW", customerId: undefined });
    await refusedWith("LINE_NO_CHAT");
    expect(await w.page(quotationId)).toMatchObject({
      status: "READY",
      revision: ready.revision,
    });
    expect(await w.messages()).toEqual([]);
  });

  it("names only this customer's chats, and refuses any other", async () => {
    const w = await lineWorld();
    const someoneElse = await w.t.run(async (ctx) => {
      const { _id, _creationTime, ...rest } = (await ctx.db.get(w.customerId))!;
      return ctx.db.insert("customers", {
        ...rest,
        code: "BNB",
        name: "Bang Na Bakery",
        normalizedName: "bang na bakery",
      });
    });
    const theirs = await lineChat(w.world, 7, {
      connectionId: w.connectionId,
      customerId: someoneElse,
    });
    const ready = await w.ready();
    const { chats, problem } = await w.look(ready.quotationId);
    expect(chats).toEqual([
      { chatId: w.chatId, kind: "GROUP", name: "Group 1" },
    ]);
    expect(problem).toBeUndefined();
    expect(await w.sendLine(ready, theirs)).toMatchObject({
      code: "LINE_CHAT_CLOSED",
    });
    expect(
      allowed(
        await w.nok.as.mutation(sales.sending.send, {
          ...w.at(ready),
          way: "PRINT",
          chatId: w.chatId,
        }),
      ),
    ).toMatchObject({ code: "FIELD_INVALID", field: "chatId" });
    // The group is given to the other customer while the message waits.
    await w.sendLine(ready);
    await w.change({ customerId: someoneElse });
    await w.settle();
    expect(line.calls).toHaveLength(0);
    expect((await w.messages())[0]).toMatchObject({
      state: "FAILED",
      reason: "LINE_CUSTOMER_CHANGED",
    });
  });

  it("goes to one person too, when the customer writes one-to-one", async () => {
    const w = await lineWorld();
    const person = lineId("U", 7);
    await w.change({ kind: "PERSON", lineId: person, name: "Khun Fon" });
    const ready = await w.ready();
    expect((await w.look(ready.quotationId)).chats).toEqual([
      { chatId: w.chatId, kind: "PERSON", name: "Khun Fon" },
    ]);
    await w.sendLine(ready);
    await w.settle();
    expect(line.arrived).toMatchObject([{ to: person }]);
  });

  it("is in the chat for who reads it there, without its words and price", async () => {
    const w = await lineWorld({
      "../convex/customerLine/chats.ts": () =>
        import("../../convex/customerLine/chats"),
      "../convex/customerLine/chatMessages.ts": () =>
        import("../../convex/customerLine/chatMessages"),
      "../convex/customerLine/provision.ts": () =>
        import("../../convex/customerLine/provision"),
    });
    await w.t.mutation(
      internal.customerLine.provision.grantOrgAdminLineAccess,
      { orgId: w.world.orgA },
    );
    const { chats, chatMessages } = api.customerLine;
    const sent = await w.sendLine(await w.ready());
    if (!sent.ok) throw new Error("Expected it to be queued");
    const read = async () => {
      const { page } = allowed(
        await w.admin.query(chatMessages.list, { chatId: w.chatId }),
      );
      const list = allowed(await w.admin.query(chats.list, { view: "ALL" }));
      return { page, all: JSON.stringify([page, list]) };
    };
    const { text } = (await w.messages())[0]!;
    const [price] = /\d[\d,]*\.\d\d/.exec(text!)!;
    expect(price).toBe("53,928.00");
    for (const state of ["WAITING", "SENT"]) {
      const { page, all } = await read();
      expect(page).toMatchObject([
        {
          kind: "PAPER",
          state,
          paper: { quotationId: sent.quotationId, versionNo: 1 },
        },
      ]);
      expect(page[0]).not.toHaveProperty("text");
      expect(all).not.toContain(price);
      await w.settle();
    }
  });

  it("brings no chat back that somebody said meanwhile is no customer's", async () => {
    const w = await lineWorld();
    const ready = await w.ready();
    line.answers.push(async () => {
      await w.change({
        ...{ state: "NOT_CUSTOMER", customerId: undefined },
        ...{ last: undefined, lastAt: undefined },
      });
      return Response.json({});
    });
    saved({ ok: true, value: await w.sendLine(ready) });
    await w.settle();
    // It went, and that is still on the record of the quotation.
    expect((await w.messages())[0]).toMatchObject({ state: "SENT" });
    const chat = await w.t.run((ctx) => ctx.db.get(w.chatId));
    expect(chat).not.toHaveProperty("last");
    expect(chat).not.toHaveProperty("lastAt");
  });

  it("checks again right before the call to LINE", async () => {
    const w = await lineWorld();
    await w.sendLine(await w.ready());
    const [message] = await w.messages();
    vi.setSystemTime(START + HOLD);
    const { leaseId } = (await w.t.mutation(internal.sales.lineSending.claim, {
      messageId: message!._id,
      codeHash: "a".repeat(64),
    }))!;
    const mine = { messageId: message!._id, leaseId };
    const may = () => w.t.query(internal.sales.lineSending.authorize, mine);
    expect(await may()).toBe(true);
    await w.change({ away: true });
    expect(await may()).toBe(false);
    await w.t.mutation(internal.sales.lineSending.finish, {
      ...mine,
      tried: { state: "blocked" },
    });
    expect((await w.messages())[0]).toMatchObject({
      state: "FAILED",
      reason: "LINE_CHAT_CLOSED",
      uncertain: false,
    });
  });

  it("knows how this customer got a quotation last time", async () => {
    const w = await lineWorld();
    const first = await w.ready();
    const lastWay = async ({ quotationId }: { quotationId: string }) =>
      (await w.look(quotationId)).lastWay;
    expect(await lastWay(first)).toBeUndefined();
    const printed = saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(first),
        way: "PRINT",
      }),
    );
    expect(await lastWay(printed)).toBe("PRINT");
    // Another quotation of the same customer starts with it.
    const second = await w.ready();
    expect(await lastWay(second)).toBe("PRINT");
    await w.sendLine(second);
    expect(await lastWay(second)).toBe("LINE");
    // The next version of the first one has not gone any way yet.
    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, w.at(printed)),
    );
    expect(await lastWay(next)).toBe("PRINT");
  });

  it("asks LINE whether the month has room, without sending", async () => {
    const w = await lineWorld();
    const { quotationId } = await w.ready();
    const check = async () =>
      allowed(
        await w.nok.as.action(sales.lineSending.checkLimit, {
          quotationId,
          chatId: w.chatId,
        }),
      );
    // A group message counts once for each of its four members.
    line.month.used = 296;
    expect(await check()).toEqual({ room: "ENOUGH", left: 4, needs: 4 });
    line.month.used = 297;
    expect(await check()).toEqual({ room: "NOT_ENOUGH", left: 3, needs: 4 });
    line.month.quota = { type: "none" };
    expect(await check()).toEqual({ room: "ENOUGH", needs: 4 });
    line.month.quota = {};
    expect(await check()).toEqual({ room: "NOT_KNOWN" });
    expect(line.calls).toHaveLength(0);
  });
});

describe("who may", () => {
  it("is Customer contact, without any right for LINE replies", async () => {
    const w = await lineWorld();
    const sent = await w.sendLine(await w.ready());
    if (!sent.ok) throw new Error("Expected it to be queued");
    const { quotationId } = sent;
    const [message] = await w.messages();
    const target = { quotationId, chatId: w.chatId };
    for (const as of [w.beam.as, w.fah.as, w.korn.as, w.admin])
      for (const answer of [
        await as.query(sales.lineSending.get, { quotationId }),
        await as.action(sales.lineSending.checkLimit, target),
        await as.mutation(sales.lineSending.takeBack, {
          ...w.at(sent),
          messageId: message!._id,
        }),
      ])
        expect(answer.ok).toBe(false);
    // Every sales right, in another organization.
    expect(
      allowed(await w.other.query(sales.lineSending.get, { quotationId })),
    ).toBeNull();
    expect(
      allowed(await w.other.action(sales.lineSending.checkLimit, target)),
    ).toEqual({ room: "NOT_KNOWN" });
    expect(
      allowed(
        await w.other.mutation(sales.lineSending.takeBack, {
          ...w.at(sent),
          messageId: message!._id,
        }),
      ),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    await expect(
      w.t.action(sales.lineSending.checkLimit, target),
    ).rejects.toThrow(/ANONYMOUS/);
    expect((await w.messages())[0]!.state).toBe("WAITING");
  });

  it("stops the message of somebody who lost the right", async () => {
    const w = await lineWorld();
    await w.sendLine(await w.ready());
    await w.t.run(async (ctx) => {
      for (const role of await ctx.db.query("membershipRoles").collect())
        if (role.membershipId === w.nok.membershipId)
          await ctx.db.delete(role._id);
    });
    await w.settle();
    expect(line.calls).toHaveLength(0);
    expect((await w.messages())[0]).toMatchObject({
      state: "FAILED",
      reason: "LINE_NOT_ALLOWED",
    });
  });
});
