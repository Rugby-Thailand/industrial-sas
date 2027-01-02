import { beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { DELETED_USER, noNameOf } from "../../convex/lib/identityWebhook";
import {
  LINK_LIMITS,
  QUOTATION_FILE_PATH,
} from "../../convex/model/sales/links";
import { expectDenied } from "../fixtures/domain-results";
import {
  allowed,
  BOX,
  sales,
  salesWorld,
  saved,
  TERMS,
} from "../fixtures/sales-world";

const caller = vi.hoisted(() => ({
  ip: "203.0.113.7" as string | null,
  userAgent: "Mozilla/5.0 (iPhone) Safari Line/13.20.0" as string | null,
}));
vi.mock("../../convex/lib/requestCaller", () => ({
  requestCaller: async () => ({ ...caller }),
}));

const PERSON = { ...caller };
const NOT_FOUND = { ok: false, code: "NOT_FOUND" };
beforeEach(() => {
  Object.assign(caller, PERSON);
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
});

type World = Awaited<ReturnType<typeof salesWorld>>;
type Person = World["nok"]["as"];
type Kind = "YES" | "NO" | "CHANGE";
type Said = {
  readonly kind: Kind;
  readonly name?: string;
  readonly poNumber?: string;
  readonly message?: string;
  readonly wishes?: {
    position: number;
    eachSatang?: number;
    quantity?: { units: number; scale: number };
  }[];
};
const YES = { kind: "YES", name: "Khun Anan", poNumber: "RW-2291" } as const;

/** The action is typed as `any`, as every action that answers an outcome. */
type Made = {
  ok: true;
  linkNo: number;
  linkCode?: string;
  replayed: boolean;
};
const making = async (
  w: World,
  quotationId: Id<"salesQuotations">,
  linkNo: number,
  { as = w.nok.as, requestId = w.requestId() } = {},
) =>
  (await as.action(sales.links.make, { requestId, quotationId, linkNo })) as
    { ok: true; value: Made | { ok: false; code: string } } | { ok: false };

/** One more code, for a link that takes it. */
async function codeOf(...asked: Parameters<typeof making>) {
  const made = await making(...asked);
  if (!made.ok || !made.value.ok) throw new Error(JSON.stringify(made));
  return made.value.linkCode!;
}
const closing = async (
  w: World,
  quotationId: Id<"salesQuotations">,
  linkNo = 1,
) =>
  saved(
    await w.nok.as.mutation(sales.links.close, {
      requestId: w.requestId(),
      quotationId,
      linkNo,
    }),
  );

/** A quotation that was sent, and the code of its link. */
async function linked(
  w: World,
  start?: { quotationId: Id<"salesQuotations"> },
) {
  const { quotationId } = start ?? (await w.sent());
  return { quotationId, code: await codeOf(w, quotationId, 1) };
}
// Without `withIdentity`: a phone that nobody signed in on.
const open = (w: World, code: string) =>
  w.world.t.mutation(sales.customerPage.open, { code });
const opened = async (w: World, code: string) => {
  const page = await open(w, code);
  if (!page.ok) throw new Error(JSON.stringify(page));
  return page;
};
const say = (
  w: World,
  code: string,
  said: Said,
  versionNo = 1,
  sentAt?: number,
) =>
  w.world.t
    .run(async (ctx) => {
      if (sentAt !== undefined) return sentAt;
      const version = (
        await ctx.db.query("salesQuotationVersions").collect()
      ).find(({ no }) => no === versionNo);
      return version?.sentAt ?? 0;
    })
    .then((at) =>
      w.world.t.mutation(sales.customerPage.answer, {
        code,
        versionNo,
        sentAt: at,
        ...said,
      }),
    );
const see = async (as: Person, quotationId: Id<"salesQuotations">) =>
  allowed(await as.query(sales.reads.get, { quotationId }))!;
const events = async (as: Person, quotationId: Id<"salesQuotations">) =>
  allowed(await as.query(sales.reads.history, { quotationId })).events;
const linkOf = async (as: Person, quotationId: Id<"salesQuotations">) =>
  allowed(await as.query(sales.links.get, { quotationId }));
/** Lets the price of every version end. */
const endPrice = (w: World) =>
  w.world.t.run(async (ctx) => {
    for (const { _id, terms } of await ctx.db
      .query("salesQuotationVersions")
      .collect())
      await ctx.db.patch(_id, {
        terms: { ...terms, validUntil: "2020-01-31" },
      });
  });
/** The next version, sent at another price, and not to be taken back. */
async function nextVersion(w: World, quotationId: Id<"salesQuotations">) {
  const { revision } = await see(w.fah.as, quotationId);
  const next = saved(
    await w.fah.as.mutation(
      sales.prices.newVersion,
      w.at({ quotationId, revision }),
    ),
  );
  const send = async (from: Parameters<World["priceArgs"]>[0] = next) =>
    saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(
          saved(
            await w.fah.as.mutation(
              sales.prices.save,
              await w.priceArgs(from, [430, 410]),
            ),
          ),
        ),
        way: "PRINT",
      }),
    );
  return { next, send };
}

describe("what a stranger with the link gets", () => {
  it("is the paper, and not one field more", async () => {
    const w = await salesWorld();
    const ready = await w.ready();
    const { quotationId } = ready;
    await w.world.t.run(async (ctx) => {
      await w.fileRow(ctx, quotationId, "Drawing", { toCustomer: true });
      await w.fileRow(ctx, quotationId, "Price of the board");
      const version = (await ctx.db.query("salesQuotationVersions").first())!;
      await ctx.db.patch(version._id, { note: "Without pallets" });
      await ctx.db.insert("hrCompanyLogos", {
        orgId: w.world.orgA,
        mimeType: "image/png",
        base64: "aGk=",
        version: 1,
        createdAt: 1,
        createdByUserId: w.nok.userId,
        updatedAt: 1,
        updatedByUserId: w.nok.userId,
      });
    });
    saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "LINE",
      }),
    );
    const { code } = await linked(w, ready);
    const page = await opened(w, code);
    expect(page).toEqual({
      ok: true,
      paper: {
        number: "QT-0001",
        versionNo: 1,
        sentAt: expect.any(Number),
        date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        company: null,
        customer: { name: "Rayong Wiring Systems" },
        preparedBy: "Fah",
        sentBy: "Nok",
        lines: [
          {
            text: BOX.text,
            unit: BOX.unit,
            quantities: [
              { units: 8_000, scale: 0, eachSatang: 430 },
              { units: 12_000, scale: 0, eachSatang: 420 },
            ],
            chosen: 1,
            netSatang: 5_040_000,
          },
        ],
        terms: TERMS,
        note: "Without pallets",
        money: {
          goodsSatang: 5_040_000,
          subtotalSatang: 5_040_000,
          offSatang: 0,
          netSatang: 5_040_000,
          vatSatang: 352_800,
          totalSatang: 5_392_800,
          depositSatang: 0,
        },
        files: [{ place: 0, title: "Drawing", mimeType: "application/pdf" }],
      },
      logo: { mimeType: "image/png", base64: "aGk=" },
      state: { can: ["YES", "CHANGE", "NO"], ended: false },
    });
    // No id of any row of this business, in whatever place.
    const ids = await w.world.t.run(async (ctx) =>
      (
        await Promise.all(
          (
            [
              "organizations",
              "users",
              "memberships",
              "customers",
              "customerDocuments",
              "salesQuotations",
              "salesQuotationVersions",
              "salesQuotationLines",
              "salesQuotationLinks",
              "salesLinkRoutes",
            ] as const
          ).map((table) => ctx.db.query(table).collect()),
        )
      ).flatMap((rows) => rows.map(({ _id }) => _id as string)),
    );
    const all = JSON.stringify([page, await say(w, code, YES)]);
    expect(ids.length).toBeGreaterThan(10);
    expect(ids.filter((id) => all.includes(id))).toEqual([]);
  });

  it.each([
    ["an email address", "nok@example.com"],
    ["an id", noNameOf("user_sales_1")],
    ["a deleted user", DELETED_USER],
  ])("never has %s in place of a name of ours", async (_what, displayName) => {
    const w = await salesWorld();
    await w.world.t.run(async (ctx) => {
      for (const { userId } of [w.nok, w.fah])
        await ctx.db.patch(userId, { displayName });
    });
    const { quotationId, code } = await linked(w);
    const { paper } = await opened(w, code);
    expect(Object.keys(paper)).not.toContain("sentBy");
    expect(Object.keys(paper)).not.toContain("preparedBy");
    expect(JSON.stringify(paper)).not.toContain(displayName);
    // Our own paper is the same one.
    expect(
      JSON.stringify((await see(w.fah.as, quotationId)).offer!.paper),
    ).not.toContain(displayName);
  });

  it("is the last sent version, while another price is worked on", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    const { next, send } = await nextVersion(w, quotationId);
    saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...(await w.priceArgs(next, [430, 390])),
        ready: false,
      }),
    );
    const meanwhile = await opened(w, code);
    expect(meanwhile.paper).toMatchObject({
      versionNo: 1,
      money: { netSatang: 5_040_000 },
    });
    expect(meanwhile.state).toEqual({ can: [], ended: false });
    expect(JSON.stringify(meanwhile)).not.toContain("390");
    for (const said of [YES, { kind: "NO" }] as const)
      expect(await say(w, code, said)).toEqual({
        ok: false,
        code: "STEP_IS_OVER",
      });
    await send(await see(w.fah.as, quotationId));
    // The page of before cannot accept the new price, nor the other way round.
    expect(await say(w, code, YES)).toEqual({
      ok: false,
      code: "VERSION_CONFLICT",
    });
    expect((await opened(w, code)).paper).toMatchObject({
      versionNo: 2,
      money: { netSatang: 4_920_000 },
    });
    expect(await say(w, code, YES, 2)).toMatchObject({ ok: true });
  });

  it("holds nothing that our people wrote down for themselves", async () => {
    const w = await salesWorld();
    const sent = await w.sent();
    const { code } = await linked(w, sent);
    saved(
      await w.nok.as.mutation(sales.sending.answer, {
        ...w.at(sent),
        versionNo: 1,
        kind: "NO",
        name: "Anan's boss",
        message: "Too dear, he was angry",
      }),
    );
    expect((await opened(w, code)).state).toEqual({
      can: [],
      ended: false,
      answer: { kind: "NO", at: expect.any(Number) },
    });
  });
});

describe("what a customer answers", () => {
  it("accepts with a name and an order number, once", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    expect(await say(w, code, { kind: "YES", poNumber: "RW-2291" })).toEqual({
      ok: false,
      code: "FIELD_INVALID",
      field: "name",
    });
    const first = await say(w, code, YES);
    expect(first).toEqual({
      ok: true,
      state: {
        can: [],
        ended: false,
        answer: { ...YES, at: expect.any(Number) },
      },
    });
    const after = await see(w.nok.as, quotationId);
    expect(after).toMatchObject({
      status: "ACCEPTED",
      waitsFor: "CONTACT",
      people: { contact: "Nok" },
      answer: { ...YES, byLink: true, by: "Rayong Wiring Systems" },
    });
    // The second tap is the same yes, and another answer is too late.
    expect(await say(w, code, YES)).toEqual(first);
    expect(await say(w, code, { kind: "NO" })).toEqual({
      ok: false,
      code: "STEP_IS_OVER",
    });
    expect((await see(w.nok.as, quotationId)).revision).toBe(after.revision);
    const history = await events(w.nok.as, quotationId);
    expect(history.filter(({ kind }) => kind === "ANSWERED_YES")).toEqual([
      {
        kind: "ANSWERED_YES",
        versionNo: 1,
        by: "Rayong Wiring Systems",
        byLink: true,
        at: expect.any(Number),
        text: "Khun Anan\nRW-2291",
      },
    ]);
    const [audit] = await w.world.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter(
        ({ action }) => action === "sales.quotation.answerByLink",
      ),
    );
    expect(audit).toMatchObject({ actorKind: "SYSTEM", outcome: "ALLOWED" });
    expect(JSON.stringify(audit)).not.toMatch(/Anan|RW-2291/);
  });

  it("asks for a change, changes their mind, and an old page of ours is refused", async () => {
    const w = await salesWorld();
    const sent = await w.sent();
    const { quotationId, code } = await linked(w, sent);
    const change = {
      kind: "CHANGE",
      message: "Can it be cheaper?",
      wishes: [
        { position: 0, eachSatang: 400, quantity: { units: 15_000, scale: 0 } },
      ],
    } as const satisfies Said;
    expect(
      await say(w, code, { ...change, wishes: [...change.wishes] }),
    ).toMatchObject({
      ok: true,
      state: { can: ["YES", "CHANGE", "NO"], answer: change },
    });
    expect(await see(w.fah.as, quotationId)).toMatchObject({
      status: "CHANGE_ASKED",
      waitsFor: "PRICE",
      answer: { ...change, byLink: true },
    });
    expect(
      allowed(
        await w.nok.as.mutation(sales.sending.answer, {
          ...w.at(sent),
          versionNo: 1,
          kind: "NO",
        }),
      ),
    ).toEqual({
      ok: false,
      code: "VERSION_CONFLICT",
      changedBy: "Rayong Wiring Systems",
    });
    // The Cost maker reads neither the words nor the price they want.
    const maker = JSON.stringify([
      await see(w.beam.as, quotationId),
      await events(w.beam.as, quotationId),
    ]);
    expect(maker).not.toMatch(/cheaper|eachSatang/);
    expect(await say(w, code, YES)).toMatchObject({ ok: true });
    expect((await see(w.nok.as, quotationId)).status).toBe("ACCEPTED");
  });

  it("says no", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    expect(await say(w, code, { kind: "NO" })).toMatchObject({
      ok: true,
      state: { can: [], answer: { kind: "NO" } },
    });
    expect(await see(w.nok.as, quotationId)).toMatchObject({
      status: "LOST",
      waitsFor: "NOBODY",
    });
  });

  it("asks for a new price after the last day, and accepts no more", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    await endPrice(w);
    const page = await opened(w, code);
    expect(page.state).toEqual({ can: ["CHANGE", "NO"], ended: true });
    expect(page.paper.money.totalSatang).toBe(5_392_800);
    expect(await say(w, code, YES)).toEqual({ ok: false, code: "PRICE_ENDED" });
    expect((await see(w.nok.as, quotationId)).status).toBe("SENT");
    expect(await say(w, code, { kind: "CHANGE" })).toMatchObject({ ok: true });
    expect((await see(w.nok.as, quotationId)).status).toBe("CHANGE_ASKED");
  });

  it("is refused when it cannot be, however long, and nothing is saved", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    const long = "x".repeat(2_001);
    const wishes = (...all: NonNullable<Said["wishes"]>) => ({
      kind: "CHANGE" as const,
      wishes: all,
    });
    const before = await see(w.nok.as, quotationId);
    const cases: [Said, string][] = [
      [{ ...YES, name: long }, "name"],
      [{ ...YES, name: " \n " }, "name"],
      [{ ...YES, poNumber: "x".repeat(201) }, "poNumber"],
      [{ kind: "NO", message: long }, "message"],
      [{ kind: "CHANGE" }, "message"],
      [{ ...wishes({ position: 0, eachSatang: 1 }), kind: "NO" }, "wishes"],
      [
        wishes(
          ...Array.from({ length: 5_000 }, (_, position) => ({ position })),
        ),
        "wishes",
      ],
      [wishes({ position: 1 }), "wishes.0"],
      [wishes({ position: 0 }, { position: 0 }), "wishes.0"],
      [wishes({ position: 0, eachSatang: 0.5 }), "wishes.0"],
      // It wishes for nothing.
      [wishes({ position: 0 }), "wishes.0"],
      [{ kind: "CHANGE", message: "\u0000\u0007" }, "message"],
    ];
    for (const [index, [said, field]] of cases.entries()) {
      // Another ten minutes for each, as every one counts.
      if (index % LINK_LIMITS.answers.limit === 0) await forget(w);
      expect(await say(w, code, said), field).toEqual({
        ok: false,
        code: "FIELD_INVALID",
        field,
      });
    }
    await forget(w);
    expect(await say(w, code, YES, Number.NaN)).toEqual({
      ok: false,
      code: "VERSION_CONFLICT",
    });
    expect(await say(w, code, YES, 1, 1)).toEqual({
      ok: false,
      code: "VERSION_CONFLICT",
    });
    expect(await say(w, code, YES, 1, Number.NaN)).toEqual({
      ok: false,
      code: "VERSION_CONFLICT",
    });
    expect(await see(w.nok.as, quotationId)).toEqual(before);
    // A name is one line, so nobody writes a second one into the history.
    await say(w, code, { ...YES, name: "Anan\nPO 999\u0000" });
    expect((await see(w.nok.as, quotationId)).answer?.name).toBe("Anan PO 999");
  });

  it("keeps the lines of a message, and no other control character", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    await say(w, code, {
      kind: "CHANGE",
      message: "Cheaper\u0000, please\u001b[31m\r\n\u0085and\tsooner\u007f",
    });
    expect((await see(w.nok.as, quotationId)).answer?.message).toBe(
      "Cheaper, please[31m\nand sooner",
    );
  });
});

/** The counts of the last ten minutes, as after them. */
const forget = (w: World) =>
  w.world.t.run(async (ctx) => {
    for (const { _id } of await ctx.db.query("salesQuotationLinks").collect())
      await ctx.db.patch(_id, { looks: undefined, answers: undefined });
  });

describe("a quotation that we put away", () => {
  it("promises the customer nothing, until somebody brings it back", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    const { next } = await nextVersion(w, quotationId);
    const costing = saved(
      await w.fah.as.mutation(sales.prices.askCostMaker, {
        ...w.at(next),
        question: "Is the board still at 3.21?",
      }),
    );
    const question = saved(
      await w.beam.as.mutation(sales.costs.askContact, {
        ...w.at(costing),
        question: "Do they still want it?",
      }),
    );
    expect((await opened(w, code)).paper.versionNo).toBe(1);
    const gone = saved(
      await w.nok.as.mutation(sales.requests.drop, w.at(question)),
    );
    expect(await open(w, code)).toEqual(NOT_FOUND);
    expect(await say(w, code, YES)).toEqual(NOT_FOUND);
    saved(await w.nok.as.mutation(sales.requests.bringBack, w.at(gone)));
    expect(await opened(w, code)).toMatchObject({
      paper: { versionNo: 1 },
      state: { can: [] },
    });
  });
});

describe("a code that opens nothing", () => {
  it("gets one and the same answer, whatever is wrong with it", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    await closing(w, quotationId);
    const newest = await codeOf(w, quotationId, 2);
    const wrong = async (text: string) => {
      expect(await open(w, text)).toEqual(NOT_FOUND);
      expect(await say(w, text, YES)).toEqual(NOT_FOUND);
    };
    await wrong(code); // Closed, and another link is open.
    await wrong("a".repeat(43));
    await wrong("");
    await wrong("x".repeat(100_000));
    expect((await opened(w, newest)).ok).toBe(true);

    const back = async (table: "customers" | "organizations", id: string) => {
      const set = (status: "ARCHIVED" | "SUSPENDED" | "ACTIVE") =>
        w.world.t.run((ctx) => ctx.db.patch(id as never, { status } as never));
      await set(table === "customers" ? "ARCHIVED" : "SUSPENDED");
      await wrong(newest);
      await set("ACTIVE");
      expect((await opened(w, newest)).ok).toBe(true);
    };
    await back("customers", w.customerId);
    await back("organizations", w.world.orgA);

    await closing(w, quotationId, 2);
    await wrong(newest);
    expect((await see(w.nok.as, quotationId)).status).toBe("SENT");
  });

  it("is nowhere: only the hash is kept", async () => {
    const w = await salesWorld();
    const { code } = await linked(w);
    expect(code).toMatch(/^[\w-]{43}$/);
    await opened(w, code);
    const everything = await w.world.t.run(async (ctx) =>
      JSON.stringify(
        await Promise.all(
          (
            [
              "salesQuotationLinks",
              "salesLinkRoutes",
              "salesLinkCallers",
              "salesQuotationEvents",
              "auditEvents",
              "idempotencyRecords",
            ] as const
          ).map((table) => ctx.db.query(table).collect()),
        ),
      ),
    );
    expect(everything).toContain("codeHash");
    expect(everything).not.toContain(code);
  });

  it("stops an address that tries many, before it hears of a good one", async () => {
    const w = await salesWorld();
    const { code } = await linked(w);
    const guess = (n: number) => `${n}`.padStart(43, "z");
    for (let n = 0; n < LINK_LIMITS.wrong.limit; n += 1)
      expect(await open(w, guess(n))).toEqual(NOT_FOUND);
    const stopped = { ok: false, code: "TOO_OFTEN" };
    expect(await open(w, guess(99))).toEqual(stopped);
    expect(await open(w, code)).toEqual(stopped);
    expect(await say(w, code, YES)).toEqual(stopped);
    // Somebody else goes on, and the address is not kept as it is.
    caller.ip = "198.51.100.4";
    expect((await opened(w, code)).ok).toBe(true);
    const callers = await w.world.t.run((ctx) =>
      ctx.db.query("salesLinkCallers").collect(),
    );
    expect(callers).toHaveLength(1);
    expect(JSON.stringify(callers)).not.toContain("203.0.113");
    // Good codes count for nobody, and what cannot be a code costs nothing.
    caller.ip = "192.0.2.1";
    await open(w, "short");
    await opened(w, code);
    expect(
      await w.world.t.run((ctx) => ctx.db.query("salesLinkCallers").collect()),
    ).toHaveLength(1);
  });

  it("is forgotten when the window ends", async () => {
    vi.useFakeTimers();
    try {
      const w = await salesWorld();
      await open(w, "a".repeat(43));
      const rows = () =>
        w.world.t.run((ctx) => ctx.db.query("salesLinkCallers").collect());
      expect(await rows()).toHaveLength(1);
      vi.advanceTimersByTime(LINK_LIMITS.wrong.windowMs);
      await w.world.t.finishInProgressScheduledFunctions();
      expect(await rows()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the count of the next ten minutes when the last ones end", async () => {
    vi.useFakeTimers();
    try {
      const { windowMs } = LINK_LIMITS.wrong;
      // One second before a window ends.
      vi.setSystemTime(Math.ceil(Date.now() / windowMs) * windowMs - 1_000);
      const w = await salesWorld();
      const rows = () =>
        w.world.t.run((ctx) => ctx.db.query("salesLinkCallers").collect());
      const planned = () =>
        w.world.t.run(async (ctx) =>
          (await ctx.db.system.query("_scheduled_functions").collect()).filter(
            ({ state }) => state.kind === "pending",
          ),
        );
      await open(w, "a".repeat(43));
      const [old] = await rows();
      const [forgets] = await planned();
      // The next window starts, and somebody tries before the old one is gone.
      vi.setSystemTime(old!.windowStart + windowMs);
      await open(w, "b".repeat(43));
      await open(w, "c".repeat(43));
      const args = forgets!.args[0] as never;
      await w.world.t.mutation(internal.sales.customerPage.forgetCaller, args);
      expect(await rows()).toMatchObject([
        { count: 2, windowStart: old!.windowStart + windowMs },
      ]);
      // That one is forgotten too, when its own window ends.
      const again = (await planned()).filter(
        ({ scheduledTime }) =>
          scheduledTime === old!.windowStart + 2 * windowMs,
      );
      expect(again).toHaveLength(1);
      await w.world.t.mutation(
        internal.sales.customerPage.forgetCaller,
        again[0]!.args[0] as never,
      );
      expect(await rows()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets one link answer only so often", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    const ask = (n: number) =>
      say(w, code, { kind: "CHANGE", message: `Please ${n}` });
    for (let n = 0; n < LINK_LIMITS.answers.limit; n += 1)
      expect(await ask(n)).toMatchObject({ ok: true });
    const { revision } = await see(w.nok.as, quotationId);
    expect(await ask(99)).toEqual({ ok: false, code: "TOO_OFTEN" });
    expect((await see(w.nok.as, quotationId)).revision).toBe(revision);
    // Looking is counted apart.
    expect((await opened(w, code)).ok).toBe(true);
  });
});

describe("opening it", () => {
  it("answers nothing, and is kept the first time for each version", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    const before = await see(w.nok.as, quotationId);
    // A preview in a chat is not the customer.
    caller.userAgent = "facebookexternalhit/1.1;line-poker/1.0";
    await opened(w, code);
    expect(await linkOf(w.nok.as, quotationId)).not.toHaveProperty("opened");
    caller.userAgent = PERSON.userAgent;
    await opened(w, code);
    const first = await linkOf(w.nok.as, quotationId);
    expect(first?.opened).toEqual({ versionNo: 1, at: expect.any(Number) });
    await opened(w, code);
    expect(await linkOf(w.nok.as, quotationId)).toEqual(first);
    expect(await see(w.nok.as, quotationId)).toEqual(before);
    await (await nextVersion(w, quotationId)).send();
    await opened(w, code);
    const seen = (await events(w.nok.as, quotationId)).filter(
      ({ kind }) => kind === "LINK_OPENED",
    );
    expect(seen.map(({ versionNo }) => versionNo)).toEqual([2, 1]);
    expect(seen[0]).toMatchObject({ byLink: true });
  });
});

describe("our people and the link", () => {
  it("make one for a sent quotation, and a second tap makes no other", async () => {
    const w = await salesWorld();
    const ready = await w.ready();
    const { quotationId } = ready;
    expect(await linkOf(w.nok.as, quotationId)).toBeNull();
    expect(await making(w, quotationId, 1)).toMatchObject({
      value: { ok: false, code: "NOT_SENT" },
    });
    saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "PRINT",
      }),
    );
    expect(await linkOf(w.nok.as, quotationId)).toEqual({
      linkNo: 1,
      open: false,
      mayChange: true,
    });
    const requestId = w.requestId();
    const taps = await Promise.all([
      making(w, quotationId, 1, { requestId }),
      making(w, quotationId, 1, { requestId }),
    ]);
    // Either tap may arrive first.
    const [value, twice] = taps
      .map((tap) => (tap as { value: Made }).value)
      .sort((a, b) => Number(a.replayed) - Number(b.replayed)) as [Made, Made];
    expect(value).toMatchObject({ ok: true, linkNo: 1, replayed: false });
    // Only the first has a code: a second tap makes none.
    expect(twice).toEqual({
      ok: true,
      linkNo: 1,
      replayed: true,
    });
    expect((await opened(w, value.linkCode!)).ok).toBe(true);
    expect(await linkOf(w.fah.as, quotationId)).toMatchObject({
      linkNo: 1,
      open: true,
      mayChange: false,
      madeBy: "Nok",
    });
    // Making or closing one leaves everybody's open page good.
    expect((await see(w.nok.as, quotationId)).revision).toBe(
      ready.revision + 1,
    );
  });

  it("close it once, and only the one they look at", async () => {
    const w = await salesWorld();
    const { quotationId, code } = await linked(w);
    const close = async (linkNo: number, requestId = w.requestId()) =>
      allowed(
        await w.nok.as.mutation(sales.links.close, {
          requestId,
          quotationId,
          linkNo,
        }),
      );
    expect(await close(2)).toMatchObject({ code: "VERSION_CONFLICT" });
    expect((await opened(w, code)).ok).toBe(true);
    const requestId = w.requestId();
    expect(await close(1, requestId)).toMatchObject({ ok: true });
    expect(await close(1, requestId)).toMatchObject({ replayed: true });
    expect(await close(1)).toMatchObject({ ok: true });
    expect(
      (await events(w.nok.as, quotationId)).filter(
        ({ kind }) => kind === "LINK_CLOSED",
      ),
    ).toHaveLength(1);
    // Who still sees the old link does not open another without knowing it.
    expect(await making(w, quotationId, 1)).toMatchObject({
      value: { ok: false, code: "VERSION_CONFLICT" },
    });
    expect(await linkOf(w.nok.as, quotationId)).toMatchObject({
      linkNo: 2,
      open: false,
    });
    expect(await making(w, quotationId, 2)).toMatchObject({
      value: { ok: true, linkNo: 2 },
    });
    expect(await close(1)).toMatchObject({ code: "VERSION_CONFLICT" });
  });

  it("have many codes for one link, and closing it stops them all", async () => {
    const w = await salesWorld();
    const { quotationId } = await w.sent();
    const mint = await w.member("Mint", "SALES_CONTACT");
    // Two people at the same time, before there is any.
    const codes = await Promise.all([
      codeOf(w, quotationId, 1),
      codeOf(w, quotationId, 1, { as: mint.as }),
    ]);
    codes.push(await codeOf(w, quotationId, 1));
    expect(new Set(codes).size).toBe(3);
    const [first] = await Promise.all(codes.map((code) => opened(w, code)));
    for (const code of codes) expect(await opened(w, code)).toEqual(first);
    await (await nextVersion(w, quotationId)).send();
    for (const code of codes)
      expect((await opened(w, code)).paper.versionNo).toBe(2);
    // One customer, whatever code they have: one yes, and one limit.
    expect(await say(w, codes[0]!, YES, 2)).toMatchObject({ ok: true });
    expect((await opened(w, codes[1]!)).state.answer).toMatchObject(YES);
    const links = await w.world.t.run((ctx) =>
      ctx.db.query("salesQuotationLinks").collect(),
    );
    expect(links).toEqual([
      expect.objectContaining({
        no: 1,
        codes: 3,
        looks: expect.objectContaining({ count: 10 }),
      }),
    ]);
    const made = async () =>
      (await events(w.nok.as, quotationId)).filter(
        ({ kind }) => kind === "LINK_MADE",
      ).length;
    expect(await made()).toBe(1);
    await closing(w, quotationId);
    for (const code of codes) expect(await open(w, code)).toEqual(NOT_FOUND);
    await codeOf(w, quotationId, 2);
    for (const code of codes) expect(await open(w, code)).toEqual(NOT_FOUND);
    expect(await made()).toBe(2);
  });

  it("make only so many codes: for one link, and for one person", async () => {
    const w = await salesWorld();
    const { quotationId } = await linked(w);
    const set = (codes: number) =>
      w.world.t.run(async (ctx) => {
        const link = (await ctx.db.query("salesQuotationLinks").first())!;
        await ctx.db.patch(link._id, { codes });
      });
    await set(LINK_LIMITS.codes - 1);
    await codeOf(w, quotationId, 1);
    expect(await making(w, quotationId, 1)).toMatchObject({
      value: { ok: false, code: "TOO_MANY_CODES" },
    });
    // Closing it is the way on.
    await closing(w, quotationId);
    for (let n = 2; n < LINK_LIMITS.make.limit; n += 1)
      await codeOf(w, quotationId, 2);
    expect(await making(w, quotationId, 2)).toMatchObject({
      value: { ok: false, code: "TOO_OFTEN" },
    });
  });

  it("need the right, in this organization", async () => {
    const w = await salesWorld();
    const { quotationId } = await linked(w);
    const close = { requestId: "link-close-1", quotationId, linkNo: 1 };
    for (const as of [w.beam.as, w.fah.as, w.korn.as, w.admin]) {
      expectDenied(await making(w, quotationId, 1, { as }));
      expectDenied(await as.mutation(sales.links.close, close));
    }
    expect(await making(w, quotationId, 1, { as: w.other })).toMatchObject({
      value: { ok: false, code: "NOT_FOUND" },
    });
    expect(allowed(await w.other.mutation(sales.links.close, close))).toEqual(
      NOT_FOUND,
    );
    expect(await linkOf(w.other, quotationId)).toBeNull();
    expectDenied(await w.beam.as.query(sales.links.get, { quotationId }));
    await expect(
      w.world.t.action(sales.links.make, { ...close }),
    ).rejects.toThrow();
    expect(await linkOf(w.nok.as, quotationId)).toMatchObject({
      linkNo: 1,
      open: true,
    });
  });

  it("make none for a customer who was archived", async () => {
    const w = await salesWorld();
    const { quotationId } = await w.sent();
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.customerId, { status: "ARCHIVED" }),
    );
    expect(await making(w, quotationId, 1)).toMatchObject({
      value: { ok: false, code: "CUSTOMER_ARCHIVED" },
    });
  });
});

describe("a file for the customer", () => {
  const post = (w: World, body: unknown) =>
    w.world.t.fetch(QUOTATION_FILE_PATH, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  async function withFiles(w: World) {
    const ready = await w.ready();
    const { quotationId } = ready;
    const ids = await w.world.t.run(async (ctx) => ({
      drawing: await w.fileRow(ctx, quotationId, "แบบกล่อง", {
        toCustomer: true,
      }),
      secret: await w.fileRow(ctx, quotationId, "Price of the board"),
    }));
    saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "LINE",
      }),
    );
    return { ...ids, ...(await linked(w, ready)) };
  }

  it("comes through us, so that nobody sees where it is stored", async () => {
    const w = await salesWorld();
    const { code } = await withFiles(w);
    const { sentAt } = (await opened(w, code)).paper;
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      return new Response("the drawing", {
        headers: { "content-type": "application/pdf", "x-amz-id": "secret" },
      });
    });
    try {
      const file = await post(w, { code, versionNo: 1, sentAt, place: 0 });
      expect(file.status).toBe(200);
      expect(await file.text()).toBe("the drawing");
      const headers = Object.fromEntries(file.headers);
      expect(headers).toMatchObject({
        "content-type": "application/pdf",
        "cache-control": "no-store",
        "access-control-allow-origin": "*",
        "x-content-type-options": "nosniff",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent("แบบกล่อง")}`,
      });
      expect(JSON.stringify(headers)).not.toMatch(/amz|org\/|r2\.test/);
      expect(asked).toHaveLength(1);

      // Not marked, not there, a wrong code, or nothing that can be read.
      for (const body of [
        { code, versionNo: 1, sentAt, place: 1 },
        { code, versionNo: 1, sentAt, place: -1 },
        { code: "a".repeat(43), versionNo: 1, sentAt, place: 0 },
        { code, versionNo: 1, place: 0 },
        { code },
        "{",
        "x".repeat(2_000),
      ]) {
        const refused = await post(w, body);
        expect([refused.status, await refused.json()]).toEqual([
          404,
          NOT_FOUND,
        ]);
      }
      expect(
        (await post(w, { code, versionNo: 2, sentAt, place: 0 })).status,
      ).toBe(409);
      expect(
        (await post(w, { code, versionNo: 1, sentAt: sentAt - 1, place: 0 }))
          .status,
      ).toBe(409);
      expect(asked).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("goes from the page as soon as it is not for them any more", async () => {
    const w = await salesWorld();
    const { code, quotationId, drawing } = await withFiles(w);
    const { sentAt } = (await opened(w, code)).paper;
    const titles = async () =>
      (await opened(w, code)).paper.files.map(({ title }) => title);
    expect(await titles()).toEqual(["แบบกล่อง"]);
    saved(
      await w.nok.as.mutation(sales.files.setForCustomer, {
        requestId: w.requestId(),
        quotationId,
        documentId: drawing,
        toCustomer: false,
      }),
    );
    expect(await titles()).toEqual([]);
    expect(
      (await post(w, { code, versionNo: 1, sentAt, place: 0 })).status,
    ).toBe(404);
    await w.world.t.run(async (ctx) => {
      const [link] = await ctx.db.query("salesQuotationFiles").collect();
      await ctx.db.patch(link!._id, { toCustomer: true });
      await ctx.db.patch(drawing, {
        state: "ARCHIVED",
      } satisfies Partial<Doc<"customerDocuments">>);
    });
    expect(await titles()).toEqual([]);
  });
});
