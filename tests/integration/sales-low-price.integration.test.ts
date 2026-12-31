import { describe, expect, it } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";
import { expectDenied } from "../fixtures/domain-results";
import {
  allowed,
  BOX,
  BOX_COST,
  sales,
  salesWorld,
  saved,
} from "../fixtures/sales-world";

type World = Awaited<ReturnType<typeof salesWorld>>;
type Person = World["nok"]["as"];
type At = Parameters<World["at"]>[0];

const REASON = "They order 12,000 every month. We keep 4 percent.";
/** 3.80 at a cost of 3.4440: 9.4%, under the 12% of the organization. */
const LOW = [430, 380];

/** Asks for a yes to a low price, with everything the approver needs. */
async function asked(w: World, from?: At, prices = LOW, as: Person = w.fah.as) {
  return saved(
    await as.mutation(sales.prices.save, {
      ...(await w.priceArgs(from ?? (await w.costed()), prices)),
      reason: REASON,
    }),
  );
}
const decide = async (
  w: World,
  as: Person,
  from: At,
  yes: boolean,
  words = "",
) =>
  allowed(
    await as.mutation(sales.approvals.answer, { ...w.at(from), yes, words }),
  );
const see = async (as: Person, quotationId: Id<"salesQuotations">) =>
  allowed(await as.query(sales.reads.get, { quotationId }))!;
const kinds = async (as: Person, quotationId: Id<"salesQuotations">) =>
  allowed(await as.query(sales.reads.history, { quotationId })).events.map(
    ({ kind }) => kind,
  );
const waits = async (as: Person) => ({
  count: allowed(await as.query(sales.reads.waitingCount, {})).count,
  rows: allowed(await as.query(sales.reads.waiting, {})).flatMap(
    ({ quotations }) => quotations.map(({ quotationId }) => quotationId),
  ),
  others: allowed(
    await as.query(sales.reads.list, { group: "OPEN", pageSize: 50 }),
  ).quotations.map(({ quotationId }) => quotationId),
});

describe("a price under the limit", () => {
  it("goes to the approver with everything, and after a yes it is ready", async () => {
    const w = await salesWorld();
    const ask = await asked(w);
    expect(ask).toMatchObject({ status: "TO_APPROVE" });
    const { quotationId } = ask;
    const seen = await see(w.korn.as, quotationId);
    expect(seen).toMatchObject({
      status: "TO_APPROVE",
      waitsFor: "APPROVE",
      actions: ["answerLowPrice"],
      lowPrice: { reason: REASON, by: "Fah" },
      offer: { money: { netSatang: 4_560_000 } },
      costs: [BOX_COST],
      profit: { profitSatang: 427_200, under: true, limitBps: 1_200 },
    });
    expect(seen.lowPrice).not.toHaveProperty("answer");
    expect(seen.offer).not.toHaveProperty("readyAt");
    expect(await waits(w.korn.as)).toEqual({
      count: 1,
      rows: [quotationId],
      others: [],
    });
    // Nobody sends it before the yes.
    expect(
      allowed(
        await w.nok.as.mutation(sales.sending.send, {
          ...w.at(ask),
          way: "PRINT",
        }),
      ),
    ).toEqual({ ok: false, code: "STEP_IS_OVER" });

    const yes = saved({
      ok: true,
      value: await decide(w, w.korn.as, ask, true, "Fine this once."),
    });
    expect(yes.status).toBe("READY");
    expect(await see(w.fah.as, quotationId)).toMatchObject({
      waitsFor: "CONTACT",
      lowPrice: { answer: { yes: true, words: "Fine this once.", by: "Korn" } },
      profit: { allowed: { by: "Korn" } },
    });
    expect(
      saved(
        await w.nok.as.mutation(sales.sending.send, {
          ...w.at(yes),
          way: "LINE",
        }),
      ).status,
    ).toBe("SENT");
  });

  it("needs a reason, and a no needs words", async () => {
    const w = await salesWorld();
    const low = await w.priceArgs(await w.costed(), LOW);
    const save = async (reason: string) =>
      allowed(
        await w.fah.as.mutation(sales.prices.save, {
          ...low,
          requestId: w.requestId(),
          reason,
        }),
      );
    for (const reason of ["", "   "])
      expect(await save(reason)).toEqual({
        ok: false,
        code: "LOW_PRICE_NEEDS_YES",
      });
    expect(await save("x".repeat(2_001))).toEqual({
      ok: false,
      code: "FIELD_INVALID",
      field: "reason",
    });
    const ask = saved({ ok: true, value: await save(REASON) });
    for (const words of ["", "  ", "x".repeat(2_001)])
      expect(await decide(w, w.korn.as, ask, false, words)).toEqual({
        ok: false,
        code: "FIELD_INVALID",
        field: "words",
      });
    expect(await decide(w, w.korn.as, ask, true, "x".repeat(2_001))).toEqual({
      ok: false,
      code: "FIELD_INVALID",
      field: "words",
    });
  });

  it("is back with the Price setter after a no, with the words", async () => {
    const w = await salesWorld();
    const ask = await asked(w);
    const no = saved({
      ok: true,
      value: await decide(w, w.korn.as, ask, false, "3.90 is fine."),
    });
    expect(no.status).toBe("PRICING");
    const { quotationId } = ask;
    expect(await see(w.fah.as, quotationId)).toMatchObject({
      waitsFor: "PRICE",
      lowPrice: { answer: { yes: false, words: "3.90 is fine.", by: "Korn" } },
    });
    // The same again is another question, and a price over the limit is none.
    expect((await asked(w, no)).status).toBe("TO_APPROVE");
  });

  it("does not ask for a price that is not low", async () => {
    const w = await salesWorld();
    const ready = await asked(w, undefined, [430, 420]);
    expect(ready.status).toBe("READY");
    expect(await see(w.fah.as, ready.quotationId)).not.toHaveProperty(
      "lowPrice",
    );
  });
});

describe("the yes is for one version and these exact sums", () => {
  async function approved(w: World) {
    const ask = await asked(w);
    const yes = saved({
      ok: true,
      value: await decide(w, w.korn.as, ask, true),
    });
    return saved(await w.fah.as.mutation(sales.prices.takeBack, w.at(yes)));
  }
  type Args = Awaited<ReturnType<World["priceArgs"]>>;
  const finish = async (
    w: World,
    from: At,
    change: (args: Args) => object = () => ({}),
    prices = LOW,
  ) => {
    const args = await w.priceArgs(from, prices);
    return allowed(
      await w.fah.as.mutation(sales.prices.save, { ...args, ...change(args) }),
    );
  };

  it("still counts when nothing of the money changed", async () => {
    const w = await salesWorld();
    const back = await approved(w);
    const again = await finish(w, back, ({ lines, terms }) => ({
      lines: lines.map((line) => ({ ...line, text: "Mailer box, white" })),
      terms: { ...terms, paymentDays: 45 },
    }));
    expect(again).toMatchObject({ ok: true, status: "READY" });
    expect((await see(w.fah.as, back.quotationId)).profit).toMatchObject({
      allowed: { by: "Korn" },
    });
    // Said once, not again.
    expect(
      (await kinds(w.fah.as, back.quotationId)).filter(
        (kind) => kind === "LOW_PRICE_ALLOWED",
      ),
    ).toHaveLength(1);
  });

  it.each([
    ["price", {}, [430, 379]],
    ["better price that is still low", {}, [430, 385]],
    ["price of another quantity", {}, [440, 380]],
    ["discount on everything", { discount: { kind: "AMOUNT", value: 1 } }, LOW],
  ] as const)(
    "is asked again for another %s",
    async (_what, change, prices) => {
      const w = await salesWorld();
      const back = await approved(w);
      expect(await finish(w, back, () => change, [...prices])).toEqual({
        ok: false,
        code: "LOW_PRICE_NEEDS_YES",
      });
    },
  );

  it("is asked again for another discount or cost of a line", async () => {
    const w = await salesWorld();
    const back = await approved(w);
    expect(
      await finish(w, back, ({ lines }) => ({
        lines: lines.map((line) => ({
          ...line,
          discount: { kind: "PERCENT", value: 100 },
        })),
      })),
    ).toMatchObject({ code: "LOW_PRICE_NEEDS_YES" });

    const costing = saved(
      await w.beam.as.mutation(sales.costs.takeBack, w.at(back)),
    );
    const { lines } = await see(w.beam.as, back.quotationId);
    const cheaper = saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(costing),
        lines: [
          {
            ...BOX,
            lineId: lines[0]!.lineId,
            eachE4: [35_120, 34_430],
            extras: [],
          },
        ],
        finish: true,
      }),
    );
    expect(await finish(w, cheaper)).toMatchObject({
      code: "LOW_PRICE_NEEDS_YES",
    });
  });

  it("does not go to the next version", async () => {
    const w = await salesWorld();
    const ready = saved({
      ok: true,
      value: await finish(w, await approved(w)),
    });
    const sent = saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "LINE",
      }),
    );
    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, w.at(sent)),
    );
    expect(await see(w.fah.as, next.quotationId)).not.toHaveProperty(
      "lowPrice",
    );
    expect(await finish(w, next)).toMatchObject({
      code: "LOW_PRICE_NEEDS_YES",
    });
  });
});

describe("who answers", () => {
  it("is never who asked, while somebody else can", async () => {
    const w = await salesWorld();
    const dao = await w.member("Dao", "SALES_PRICE", "SALES_APPROVER");
    const ask = await asked(w, undefined, LOW, dao.as);
    const { quotationId } = ask;
    expect(await decide(w, dao.as, ask, true)).toEqual({
      ok: false,
      code: "OWN_LOW_PRICE",
    });
    // It does not wait for Dao, and is still in the list of what others have.
    expect(await waits(dao.as)).toEqual({
      count: 0,
      rows: [],
      others: [quotationId],
    });
    expect((await see(dao.as, quotationId)).actions).toEqual(["takePriceBack"]);
    expect(await waits(w.korn.as)).toMatchObject({ count: 1 });

    // Korn left meanwhile: now Dao is the only one.
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.korn.membershipId, { status: "REVOKED" }),
    );
    expect(await decide(w, dao.as, ask, true)).toMatchObject({
      ok: true,
      status: "READY",
    });
  });

  it("is only a Price approver of this organization", async () => {
    const w = await salesWorld();
    const ask = await asked(w);
    const args = { ...w.at(ask), yes: true };
    for (const as of [w.nok.as, w.beam.as, w.fah.as, w.admin])
      expectDenied(await as.mutation(sales.approvals.answer, args));
    expect(
      allowed(await w.other.mutation(sales.approvals.answer, args)),
    ).toEqual({ ok: false, code: "NOT_FOUND" });
    await expect(
      w.world.t.mutation(sales.approvals.answer, args),
    ).rejects.toThrow();
    expect((await see(w.korn.as, ask.quotationId)).status).toBe("TO_APPROVE");
  });

  it("is the first of two at the same time, and a double tap is one", async () => {
    const w = await salesWorld();
    const ploy = await w.member("Ploy", "SALES_APPROVER");
    const ask = await asked(w);
    const tap = { ...w.at(ask), yes: true, words: "Yes." };
    const [one, twice, other] = await Promise.all([
      w.korn.as.mutation(sales.approvals.answer, tap),
      w.korn.as.mutation(sales.approvals.answer, tap),
      ploy.as.mutation(sales.approvals.answer, {
        ...w.at(ask),
        yes: false,
        words: "No.",
      }),
    ]);
    expect(saved(one)).toMatchObject({ status: "READY", replayed: false });
    expect(saved(twice)).toEqual({ ...saved(one), replayed: true });
    expect(allowed(other)).toEqual({
      ok: false,
      code: "VERSION_CONFLICT",
      changedBy: "Korn",
    });
    expect(
      (await kinds(w.korn.as, ask.quotationId))
        .filter((kind) => kind.startsWith("LOW_PRICE"))
        .sort(),
    ).toEqual(["LOW_PRICE_ALLOWED", "LOW_PRICE_ASKED"]);
  });

  it("cannot answer an old page after the question was taken back", async () => {
    const w = await salesWorld();
    const ask = await asked(w);
    const back = saved(
      await w.fah.as.mutation(sales.prices.takeBack, w.at(ask)),
    );
    expect(back.status).toBe("PRICING");
    expect(await decide(w, w.korn.as, ask, true)).toMatchObject({
      code: "VERSION_CONFLICT",
      changedBy: "Fah",
    });
    expect(await decide(w, w.korn.as, back, true)).toEqual({
      ok: false,
      code: "STEP_IS_OVER",
    });
    const other = await asked(w, back, [430, 370]);
    expect(await decide(w, w.korn.as, ask, true)).toMatchObject({
      code: "VERSION_CONFLICT",
    });
    expect(await decide(w, w.korn.as, other, true)).toMatchObject({ ok: true });
  });
});

/** Everything somebody can read, without what counts every save. */
async function reads(as: Person, quotationId: Id<"salesQuotations">) {
  const all = [
    await as.query(sales.reads.get, { quotationId }),
    await as.query(sales.reads.history, { quotationId }),
    await as.query(sales.reads.waiting, {}),
    await as.query(sales.reads.waitingCount, {}),
    await as.query(sales.reads.list, { group: "OPEN", pageSize: 50 }),
    await as.query(sales.reads.list, { group: "DONE", pageSize: 50 }),
    await as.query(sales.reads.find, { text: "QT-" }),
  ].map((answer) => allowed<unknown>(answer as never));
  return JSON.parse(
    JSON.stringify(all, (key, value: unknown) =>
      key === "revision" || key === "updatedAt" ? undefined : value,
    ),
  ) as unknown;
}

describe("Customer contact and the Cost maker", () => {
  it("read the same before, while and after a low price is asked", async () => {
    const w = await salesWorld();
    const priced = await w.costed();
    const { quotationId } = priced;
    const both = await w.member("Mai", "SALES_CONTACT", "SALES_COST");
    const people = [w.nok.as, w.beam.as, both.as];
    const readings = () =>
      Promise.all(people.map((as) => reads(as, quotationId)));
    // A draft first, so that the Price setter is named already.
    const draft = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...(await w.priceArgs(priced, LOW)),
        ready: false,
      }),
    );
    const before = await readings();
    const ask = await asked(w, draft);
    expect(await readings()).toEqual(before);
    const no = saved({
      ok: true,
      value: await decide(w, w.korn.as, ask, false, "No."),
    });
    expect(await readings()).toEqual(before);
    // Also after more work on it, and when the question is taken back.
    const more = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...(await w.priceArgs(no, LOW)),
        ready: false,
      }),
    );
    expect(await readings()).toEqual(before);
    const again = await asked(w, more);
    saved(await w.fah.as.mutation(sales.prices.takeBack, w.at(again)));
    expect(await readings()).toEqual(before);
    for (const as of [w.fah.as, w.korn.as])
      expect(JSON.stringify(await reads(as, quotationId))).toContain(
        "LOW_PRICE_NOT_ASKED",
      );
  });

  it("read a yes as any finished price", async () => {
    const w = await salesWorld();
    const ask = await asked(w);
    const { quotationId } = ask;
    saved({ ok: true, value: await decide(w, w.korn.as, ask, true, "Yes.") });
    for (const as of [w.nok.as, w.beam.as]) {
      const all = JSON.stringify(await reads(as, quotationId));
      expect(all).not.toMatch(
        /Korn|LOW_PRICE|TO_APPROVE|lowPrice|"under"|APPROVE|allowed|limit/,
      );
      expect(all).not.toContain(REASON);
      const { events } = allowed(
        await as.query(sales.reads.history, { quotationId }),
      );
      expect(events.find(({ kind }) => kind === "PRICE_READY")).toMatchObject({
        by: "Fah",
      });
    }
  });

  it("hear nothing of it when they do something meanwhile", async () => {
    const w = await salesWorld();
    const cost = await w.costed();
    const ask = await asked(w, cost);
    // An old page says who saved, and it was the Price setter.
    const stale = async (as: Person) =>
      allowed(await as.mutation(sales.costs.takeBack, w.at(cost)));
    expect(await stale(w.beam.as)).toEqual({
      ok: false,
      code: "VERSION_CONFLICT",
      changedBy: "Fah",
    });
    const { quotationId } = ask;
    const started = allowed(
      await w.nok.as.mutation(sales.files.setForCustomer, {
        requestId: w.requestId(),
        quotationId,
        documentId: await w.world.t.run((ctx) =>
          w.fileRow(ctx, quotationId, "Drawing"),
        ),
        toCustomer: true,
      }),
    );
    expect(started).toMatchObject({ ok: true, status: "PRICING" });
    // They may still take the cost back, as while any price is being set.
    expect((await see(w.beam.as, quotationId)).actions).toEqual([
      "takeCostBack",
    ]);
    const no = saved({
      ok: true,
      value: await decide(w, w.korn.as, ask, false, "No."),
    });
    expect(await stale(w.beam.as)).toMatchObject({ changedBy: "Fah" });
    const second = await asked(w, no);
    const back = saved(
      await w.beam.as.mutation(sales.costs.takeBack, w.at(second)),
    );
    expect(back.status).toBe("COSTING");
    expect(await decide(w, w.korn.as, second, true)).toMatchObject({
      code: "VERSION_CONFLICT",
    });
  });
});
