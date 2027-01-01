import { describe, expect, it } from "vitest";

import type { Doc } from "../../convex/_generated/dataModel";
import { orderWorld } from "../fixtures/order-world";
import {
  allowed,
  BOX,
  BOX_COST,
  COST_NOTE,
  REQUEST,
  sales,
  salesWorld,
  saved,
  TERMS,
} from "../fixtures/sales-world";

type World = Awaited<ReturnType<typeof salesWorld>>;
const versions = (w: World) =>
  w.world.t.run((ctx) => ctx.db.query("salesQuotationVersions").collect());
/** Every stored row of one version, to see that nothing touched it. */
const stored = (w: World, no: number) =>
  w.world.t.run(async (ctx) => {
    const version = (
      await ctx.db.query("salesQuotationVersions").collect()
    ).find((row) => row.no === no)!;
    const own = <T extends { versionId: string }>(rows: T[]) =>
      rows.filter((row) => row.versionId === version._id);
    return {
      version,
      lines: own(await ctx.db.query("salesQuotationLines").collect()),
      costs: own(await ctx.db.query("salesLineCosts").collect()),
      notes: own(await ctx.db.query("salesCostNotes").collect()),
      profits: own(await ctx.db.query("salesQuotationProfits").collect()),
    };
  });

describe("one request through four people", () => {
  it("goes from the request to the customer's yes with the drawing's numbers", async () => {
    const w = await salesWorld();
    const first = await w.requested();
    expect(first).toMatchObject({ status: "COSTING", revision: 1 });

    const cost = saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(first),
        lines: [{ ...BOX, ...BOX_COST }],
        finish: true,
      }),
    );
    expect(cost).toMatchObject({ status: "PRICING", revision: 2 });

    const price = saved(
      await w.fah.as.mutation(sales.prices.save, await w.priceArgs(cost)),
    );
    expect(price).toMatchObject({ status: "READY", revision: 3 });
    const { quotationId } = price;
    const seen = allowed(
      await w.fah.as.query(sales.reads.get, { quotationId }),
    )!;
    expect(seen.number).toBe("QT-0001");
    expect(seen.offer?.money).toEqual({
      goodsSatang: 5_040_000,
      subtotalSatang: 5_040_000,
      offSatang: 0,
      netSatang: 5_040_000,
      vatSatang: 352_800,
      totalSatang: 5_392_800,
      depositSatang: 0,
    });
    expect(seen.profit).toMatchObject({
      costSatang: 4_132_800,
      profitSatang: 907_200,
      marginBps: 1_800,
      under: false,
      limitBps: 1_200,
    });

    const sent = saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(price),
        way: "LINE",
      }),
    );
    expect(sent.status).toBe("SENT");
    const yes = saved(
      await w.nok.as.mutation(sales.sending.answer, {
        ...w.at(sent),
        versionNo: 1,
        kind: "YES",
        name: "Khun Anan",
        poNumber: "PO-77",
      }),
    );
    expect(yes.status).toBe("ACCEPTED");
    expect(
      allowed(await w.nok.as.query(sales.reads.get, { quotationId })),
    ).toMatchObject({
      waitsFor: "CONTACT",
      answer: { kind: "YES", poNumber: "PO-77", by: "Nok", versionNo: 1 },
      offer: {
        sentWays: ["LINE"],
        paper: {
          customer: { name: "Rayong Wiring Systems" },
          preparedBy: "Fah",
          sentBy: "Nok",
        },
      },
    });
    const history = allowed(
      await w.nok.as.query(sales.reads.history, { quotationId }),
    );
    expect(history.events.map(({ kind }) => kind).sort()).toEqual([
      "ANSWERED_YES",
      "COST_ASKED",
      "COST_DONE",
      "CREATED",
      "PRICE_READY",
      "SENT",
    ]);
  });

  it("numbers quotations one after the other, for each organization", async () => {
    const w = await salesWorld();
    await w.requested();
    const second = await w.requested();
    expect(
      allowed(
        await w.nok.as.query(sales.reads.get, {
          quotationId: second.quotationId,
        }),
      )?.number,
    ).toBe("QT-0002");
  });

  it.each(["second version", "first send taken back"])(
    "keeps the customer through a question and a dropped request (%s)",
    async (scenario) => {
      const w = await salesWorld();
      const customerId = await w.world.t.run(async (ctx) => {
        const { _id, _creationTime, ...row } = (await ctx.db.get(
          w.customerId,
        ))!;
        return ctx.db.insert("customers", { ...row, code: "CAP" });
      });
      const sent = await w.sent();
      const { quotationId } = sent;
      let price;
      if (scenario === "second version") {
        price = saved(
          await w.fah.as.mutation(sales.prices.newVersion, w.at(sent)),
        );
      } else {
        const link = await w.nok.as.action(sales.links.make, {
          requestId: w.requestId(),
          quotationId,
          linkNo: 1,
        });
        expect(link).toMatchObject({ value: { ok: true } });
        const { messages } = allowed(
          await w.nok.as.query(sales.lineSending.get, { quotationId }),
        )!;
        const back = saved(
          await w.nok.as.mutation(sales.lineSending.takeBack, {
            ...w.at(sent),
            messageId: messages[0]!.messageId,
          }),
        );
        price = saved(
          await w.fah.as.mutation(sales.prices.takeBack, w.at(back)),
        );
      }
      const costing = saved(
        await w.fah.as.mutation(sales.prices.askCostMaker, {
          ...w.at(price),
          question: "Check the board",
        }),
      );
      const asked = saved(
        await w.beam.as.mutation(sales.costs.askContact, {
          ...w.at(costing),
          question: "Which size?",
        }),
      );
      const change = async (from: typeof asked) => {
        const args = { ...w.at(from), customerId, request: REQUEST };
        expect(
          allowed(await w.nok.as.mutation(sales.requests.saveRequest, args)),
        ).toEqual({
          ok: false,
          code: "QUOTATION_CUSTOMER_FIXED",
          field: "customerId",
        });
        // Neither of the other commands accepts a customer field.
        await expect(
          w.nok.as.mutation(sales.requests.askForCost, args),
        ).rejects.toThrow(/customerId/);
        await expect(
          w.nok.as.mutation(sales.requests.useEarlierCost, {
            ...args,
            earlierId: quotationId,
          }),
        ).rejects.toThrow(/customerId/);
      };
      await change(asked);
      const dropped = saved(
        await w.nok.as.mutation(sales.requests.drop, w.at(asked)),
      );
      const back = saved(
        await w.nok.as.mutation(sales.requests.bringBack, w.at(dropped)),
      );
      await change(back);
      saved(
        await w.nok.as.mutation(sales.requests.saveRequest, {
          ...w.at(back),
          customerId: w.customerId,
          request: REQUEST,
        }),
      );
    },
  );

  it("keeps the customer once an item is one of their products", async () => {
    const w = await orderWorld();
    const other = await w.customer("XYZ", "Other");
    const asked = await w.requested();
    const cost = saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(asked),
        lines: [{ ...BOX, ...BOX_COST }],
        finish: false,
      }),
    );
    const change = async (from: typeof asked, customerId: typeof other) =>
      allowed(
        await w.nok.as.mutation(sales.requests.saveRequest, {
          ...w.at(from),
          request: REQUEST,
          customerId,
        }),
      );
    const ask = async (from: typeof asked) =>
      saved(
        await w.beam.as.mutation(sales.costs.askContact, {
          ...w.at(from),
          question: "Whose box is it?",
        }),
      );
    // Words belong to nobody.
    const moved = saved({
      ok: true,
      value: await change(await ask(cost), other),
    });
    const again = saved(
      await w.nok.as.mutation(sales.requests.askForCost, {
        ...w.at(moved),
        answer: "To Other",
      }),
    );
    const product = await w.product("XYZ-BOX", "Their box", {
      customerId: other,
    });
    const office = await w.member("Office", "ORG_ADMIN", "SALES_COST");
    const chosen = saved(
      await office.as.mutation(sales.costs.save, {
        ...w.at(again),
        lines: [{ ...BOX, productId: product, ...BOX_COST }],
        finish: false,
      }),
    );
    expect(await change(await ask(chosen), w.customerId)).toEqual({
      ok: false,
      code: "PRODUCTS_BELONG_TO_CUSTOMER",
      field: "customerId",
    });
  });

  it("asks back, answers, and the other way round", async () => {
    const w = await salesWorld();
    const asked = saved(
      await w.beam.as.mutation(sales.costs.askContact, {
        ...w.at(await w.requested()),
        question: "Is the height 50 or 60?",
      }),
    );
    expect(asked.status).toBe("QUESTION");
    const { quotationId } = asked;
    expect(
      allowed(await w.nok.as.query(sales.reads.get, { quotationId }))?.question,
    ).toMatchObject({
      from: "COST",
      text: "Is the height 50 or 60?",
      by: "Beam",
    });
    const answered = saved(
      await w.nok.as.mutation(sales.requests.askForCost, {
        ...w.at(asked),
        request: { ...REQUEST, what: "Mailer box, height 60" },
        answer: "60",
      }),
    );
    expect(answered.status).toBe("COSTING");
    const cost = saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(answered),
        lines: [{ ...BOX, ...BOX_COST }],
        finish: true,
      }),
    );
    const back = saved(
      await w.fah.as.mutation(sales.prices.askCostMaker, {
        ...w.at(cost),
        question: "What with a cheaper board?",
      }),
    );
    expect(back.status).toBe("COSTING");
    expect(
      allowed(await w.beam.as.query(sales.reads.get, { quotationId }))
        ?.question,
    ).toMatchObject({ from: "PRICE", text: "What with a cheaper board?" });
  });

  it("lets the Cost maker take the cost back until the price is ready", async () => {
    const w = await salesWorld();
    const cost = await w.costed();
    const back = saved(
      await w.beam.as.mutation(sales.costs.takeBack, w.at(cost)),
    );
    expect(back.status).toBe("COSTING");
    const ready = await w.ready();
    expect(
      allowed(await w.beam.as.mutation(sales.costs.takeBack, w.at(ready))),
    ).toEqual({ ok: false, code: "STEP_IS_OVER" });
  });

  it("opens it for the Cost maker when the cost is taken back", async () => {
    const w = await salesWorld();
    const mai = await w.member("Mai", "SALES_COST", "SALES_PRICE");
    const made = saved(
      await w.nok.as.mutation(sales.requests.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        request: { what: "Mailer box" },
      }),
    );
    // Nobody asked for a cost, so Beam has nothing of it.
    const pricing = saved(
      await mai.as.mutation(sales.prices.startWithoutCost, w.at(made)),
    );
    const { quotationId } = pricing;
    saved(await mai.as.mutation(sales.costs.takeBack, w.at(pricing)));
    // What Home counts can be opened.
    expect(
      allowed(await w.beam.as.query(sales.reads.waitingCount, {})),
    ).toEqual({ count: 1, more: false });
    expect(
      allowed(await w.beam.as.query(sales.reads.waiting, {})),
    ).toMatchObject([{ step: "COST", quotations: [{ quotationId }] }]);
    expect(
      allowed(await w.beam.as.query(sales.reads.get, { quotationId }))?.status,
    ).toBe("COSTING");
  });

  it("drops what is no price request, and brings it back", async () => {
    const w = await salesWorld();
    const made = saved(
      await w.nok.as.mutation(sales.requests.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        request: { what: "When do you open?" },
      }),
    );
    expect(made.status).toBe("REQUEST");
    const dropped = saved(
      await w.nok.as.mutation(sales.requests.drop, w.at(made)),
    );
    const done = allowed(
      await w.nok.as.query(sales.reads.list, { group: "DONE", pageSize: 10 }),
    );
    expect(done.quotations).toMatchObject([{ status: "DROPPED" }]);
    expect(
      saved(await w.nok.as.mutation(sales.requests.bringBack, w.at(dropped)))
        .status,
    ).toBe("REQUEST");
  });

  it("uses the cost of an earlier quotation of the same customer", async () => {
    const w = await salesWorld();
    const old = await w.sent();
    const made = saved(
      await w.nok.as.mutation(sales.requests.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        request: { what: "Same box again" },
      }),
    );
    const earlier = allowed(
      await w.nok.as.query(sales.reads.earlier, {
        quotationId: made.quotationId,
      }),
    );
    expect(earlier).toMatchObject([
      { quotationId: old.quotationId, number: "QT-0001" },
    ]);
    const used = saved(
      await w.nok.as.mutation(sales.requests.useEarlierCost, {
        ...w.at(made),
        earlierId: old.quotationId,
      }),
    );
    expect(used.status).toBe("PRICING");
    const seen = allowed(
      await w.fah.as.query(sales.reads.get, { quotationId: made.quotationId }),
    )!;
    expect(seen).toMatchObject({
      costFrom: "QT-0001",
      costs: [BOX_COST],
      // It explains that cost, in the name of who wrote it.
      costNote: { text: COST_NOTE, by: "Beam", mine: false },
      // The old price is not taken with it.
      offer: { lines: [{ eachSatang: [null, null] }] },
    });
  });
});

describe("the note that goes with the cost", () => {
  const LINES = [{ ...BOX, ...BOX_COST }];
  const noteOf = async (w: World, { quotationId }: { quotationId: string }) =>
    allowed(await w.fah.as.query(sales.reads.get, { quotationId }))?.costNote
      ?.text;

  it("stays while the cost goes back and forth, until it is changed", async () => {
    const w = await salesWorld();
    const back = saved(
      await w.beam.as.mutation(sales.costs.takeBack, w.at(await w.costed())),
    );
    expect(await noteOf(w, back)).toBe(COST_NOTE);
    const args = { ...w.at(back), lines: LINES, note: "  New  ", finish: true };
    const changed = saved(await w.beam.as.mutation(sales.costs.save, args));
    expect(await noteOf(w, changed)).toBe("New");

    // The same request again does nothing; with another note it is another.
    expect(saved(await w.beam.as.mutation(sales.costs.save, args))).toEqual({
      ...changed,
      replayed: true,
    });
    expect(
      allowed(
        await w.beam.as.mutation(sales.costs.save, { ...args, note: "Other" }),
      ),
    ).toEqual({ ok: false, code: "REQUEST_ARGUMENT_CONFLICT" });

    const priced = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...(await w.priceArgs(changed)),
        ready: false,
      }),
    );
    const asked = saved(
      await w.fah.as.mutation(sales.prices.askCostMaker, {
        ...w.at(priced),
        question: "Cheaper?",
      }),
    );
    expect(await noteOf(w, asked)).toBe("New");

    // Another Cost maker who leaves the words alone did not write them.
    const dao = await w.member("Dao", "SALES_COST");
    const same = saved(
      await dao.as.mutation(sales.costs.save, {
        ...w.at(asked),
        lines: LINES,
        note: "New",
        finish: false,
      }),
    );
    expect(
      allowed(
        await dao.as.query(sales.reads.get, { quotationId: same.quotationId }),
      )?.costNote,
    ).toEqual({ text: "New", by: "Beam", mine: false });
    const cleared = saved(
      await dao.as.mutation(sales.costs.save, {
        ...w.at(same),
        lines: LINES,
        note: " \n ",
        finish: true,
      }),
    );
    expect(await noteOf(w, cleared)).toBeUndefined();
  });

  it("is refused when it is too long, and then nothing is saved", async () => {
    const w = await salesWorld();
    const first = await w.requested();
    expect(
      allowed(
        await w.beam.as.mutation(sales.costs.save, {
          ...w.at(first),
          lines: LINES,
          note: "x".repeat(2_001),
          finish: true,
        }),
      ),
    ).toEqual({ ok: false, code: "FIELD_INVALID", field: "note" });
    expect(await stored(w, 1)).toMatchObject({ lines: [], notes: [] });
  });

  it("goes to the next version, and leaves the sent one as it was", async () => {
    const w = await salesWorld();
    const sent = await w.sent();
    const before = await stored(w, 1);
    expect(before.notes).toMatchObject([{ text: COST_NOTE }]);
    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, w.at(sent)),
    );
    expect(await noteOf(w, next)).toBe(COST_NOTE);
    const asked = saved(
      await w.fah.as.mutation(sales.prices.askCostMaker, {
        ...w.at(next),
        question: "Still right?",
      }),
    );
    const again = saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(asked),
        lines: LINES,
        note: "Board went up.",
        finish: true,
      }),
    );
    expect(await noteOf(w, again)).toBe("Board went up.");
    expect(await stored(w, 1)).toEqual(before);
    expect(
      allowed(
        await w.fah.as.query(sales.reads.get, {
          quotationId: again.quotationId,
          versionNo: 1,
        }),
      )?.costNote?.text,
    ).toBe(COST_NOTE);
  });

  it("makes place for the note of an earlier cost that is used instead", async () => {
    const w = await salesWorld();
    const old = await w.costed();
    const asked = async () => {
      const kept = saved(
        await w.beam.as.mutation(sales.costs.save, {
          ...w.at(await w.requested()),
          lines: LINES,
          note: "Half done",
          finish: false,
        }),
      );
      return saved(
        await w.beam.as.mutation(sales.costs.askContact, {
          ...w.at(kept),
          question: "Same as last time?",
        }),
      );
    };
    const use = async (earlierId: typeof old.quotationId) =>
      saved(
        await w.nok.as.mutation(sales.requests.useEarlierCost, {
          ...w.at(await asked()),
          earlierId,
        }),
      );
    expect(await noteOf(w, await use(old.quotationId))).toBe(COST_NOTE);
    const plain = saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(await w.requested()),
        lines: LINES,
        finish: true,
      }),
    );
    expect(await noteOf(w, await use(plain.quotationId))).toBeUndefined();
  });
});

describe("what a price may do", () => {
  it("takes discounts and lines without a cost into the total", async () => {
    const w = await salesWorld();
    const args = await w.priceArgs(await w.costed());
    const { quotationId } = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...args,
        lines: [
          ...args.lines,
          {
            kind: "TEXT",
            text: "Foam insert, black\n20 mm thick",
            unit: "ชิ้น",
            quantities: [{ units: 12_000, scale: 0, eachSatang: 150 }],
            chosen: 0,
            discount: { kind: "PERCENT", value: 1_000 },
          },
        ],
        discount: { kind: "PERCENT", value: 200 },
        terms: { ...TERMS, depositBps: 3_000 },
      }),
    );
    const seen = allowed(
      await w.fah.as.query(sales.reads.get, { quotationId }),
    )!;
    expect(seen.offer?.money).toMatchObject({
      subtotalSatang: 6_660_000,
      offSatang: 133_200,
      totalSatang: 6_983_676,
      depositSatang: 2_095_103,
    });
    expect(seen.profit).toMatchObject({
      linesWithoutCost: 1,
      profitSatang: 806_400,
    });
  });

  it("refuses a price under the limit, and saves nothing", async () => {
    const w = await salesWorld();
    const cost = await w.costed();
    const low = await w.priceArgs(cost, [430, 391]);
    expect(allowed(await w.fah.as.mutation(sales.prices.save, low))).toEqual({
      ok: false,
      code: "LOW_PRICE_NEEDS_YES",
    });
    const { quotationId } = cost;
    const now = allowed(
      await w.fah.as.query(sales.reads.get, { quotationId }),
    )!;
    expect(now).toMatchObject({ status: "PRICING", revision: cost.revision });
    // It may be kept while nobody said yes, and 3.92 needs no yes.
    const kept = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...low,
        requestId: w.requestId(),
        ready: false,
      }),
    );
    expect(kept.status).toBe("PRICING");
    expect(
      saved(
        await w.fah.as.mutation(
          sales.prices.save,
          await w.priceArgs(kept, [430, 392]),
        ),
      ).status,
    ).toBe("READY");
  });

  it("lets only the one approver say yes to their own low price", async () => {
    const w = await salesWorld();
    const both = await w.member("Dao", "SALES_PRICE", "SALES_APPROVER");
    const cost = await w.costed();
    const low = await w.priceArgs(cost, [430, 391]);
    // Korn may say yes too, so Dao may not say it alone.
    expect(
      allowed(await both.as.mutation(sales.prices.save, low)),
    ).toMatchObject({ code: "LOW_PRICE_NEEDS_YES" });
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.korn.membershipId, { status: "SUSPENDED" }),
    );
    const { quotationId, status } = saved(
      await both.as.mutation(sales.prices.save, {
        ...low,
        requestId: w.requestId(),
      }),
    );
    expect(status).toBe("READY");
    expect(
      allowed(await both.as.query(sales.reads.get, { quotationId }))?.profit,
    ).toMatchObject({ under: true, allowed: { by: "Dao" } });
  });

  it("follows the organization's own limit", async () => {
    const w = await salesWorld();
    expect(allowed(await w.fah.as.query(sales.settings.get, {}))).toEqual({
      lowPriceBps: 1_200,
      mineBps: 1_200,
      version: 0,
    });
    const args = {
      requestId: w.requestId(),
      lowPriceBps: 2_000,
      expectedVersion: 0,
    };
    expect(
      allowed(await w.korn.as.mutation(sales.settings.save, args)),
    ).toMatchObject({ written: true, replayed: false });
    expect(
      allowed(await w.korn.as.mutation(sales.settings.save, args)),
    ).toMatchObject({ written: true, replayed: true });
    expect(
      allowed(
        await w.korn.as.mutation(sales.settings.save, {
          ...args,
          requestId: w.requestId(),
        }),
      ),
    ).toMatchObject({ written: false, error: { code: "VERSION_CONFLICT" } });
    // 18% was fine before.
    expect(
      allowed(
        await w.fah.as.mutation(
          sales.prices.save,
          await w.priceArgs(await w.costed()),
        ),
      ),
    ).toMatchObject({ code: "LOW_PRICE_NEEDS_YES" });
  });

  it("does not finish without a price for each quantity or an end day", async () => {
    const w = await salesWorld();
    const args = await w.priceArgs(await w.costed());
    const save = async (more: object) =>
      allowed(
        await w.fah.as.mutation(sales.prices.save, {
          ...args,
          ...more,
          requestId: w.requestId(),
        }),
      );
    expect(
      await save({
        lines: args.lines.map((line) => ({
          ...line,
          quantities: line.quantities.map(({ units, scale }, index) => ({
            units,
            scale,
            ...(index === 1 ? { eachSatang: 420 } : {}),
          })),
        })),
      }),
    ).toMatchObject({ code: "PRICE_MISSING", field: "lines.0.quantities.0" });
    expect(await save({ terms: { paymentDays: 30 } })).toMatchObject({
      code: "VALID_UNTIL_NEEDED",
    });
    expect(
      await save({ terms: { ...TERMS, validUntil: "2020-01-01" } }),
    ).toMatchObject({ code: "VALID_UNTIL_NEEDED" });
    expect(await save({ lines: [] })).toMatchObject({ code: "LINE_MISSING" });
    expect(
      await save({ terms: { ...TERMS, validUntil: "2099-02-31" } }),
    ).toMatchObject({ code: "FIELD_INVALID", field: "terms.validUntil" });
  });

  it("leaves the cost of a line to the Cost maker", async () => {
    const w = await salesWorld();
    const args = await w.priceArgs(await w.costed());
    const [line] = args.lines;
    const save = async (lines: typeof args.lines) =>
      allowed(
        await w.fah.as.mutation(sales.prices.save, {
          ...args,
          requestId: w.requestId(),
          lines,
        }),
      );
    // Another quantity would have an unknown cost, and pass the limit.
    expect(
      await save([
        {
          ...line!,
          quantities: [{ units: 9_000, scale: 0, eachSatang: 100 }],
          chosen: 0,
        },
      ]),
    ).toMatchObject({ code: "COST_MAKER_NEEDED", field: "lines.0.quantities" });
    expect(
      allowed(
        await w.fah.as.mutation(sales.prices.save, {
          ...args,
          requestId: w.requestId(),
          lines: [{ ...line!, cost: null }],
        }),
      ),
    ).toMatchObject({ code: "COST_MAKER_NEEDED", field: "lines.0.cost" });
    // On a line of their own the Price setter may.
    const { quotationId } = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...args,
        requestId: w.requestId(),
        lines: [
          line!,
          {
            kind: "TEXT",
            text: "Cutting die",
            unit: "ชุด",
            quantities: [{ units: 1, scale: 0, eachSatang: 630_000 }],
            chosen: 0,
            cost: {
              eachE4: [null],
              extras: [{ name: "Die", amountE4: 45_000_000, per: "ONCE" }],
            },
          },
        ],
      }),
    );
    expect(
      allowed(await w.fah.as.query(sales.reads.get, { quotationId }))?.profit,
    ).toMatchObject({
      linesWithoutCost: 0,
      costSatang: 4_132_800 + 450_000,
    });
  });

  it("keeps prices with their quantity when the cost is done again", async () => {
    const w = await salesWorld();
    const cost = await w.costed();
    const priced = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...(await w.priceArgs(cost)),
        ready: false,
      }),
    );
    const back = saved(
      await w.beam.as.mutation(sales.costs.takeBack, w.at(priced)),
    );
    const { quotationId } = back;
    const mine = allowed(
      await w.beam.as.query(sales.reads.get, { quotationId }),
    )!;
    saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(back),
        lines: [
          {
            ...BOX,
            lineId: mine.lines[0]!.lineId,
            quantities: [
              { units: 12_000, scale: 0 },
              { units: 20_000, scale: 0 },
            ],
            eachE4: [35_000, 33_000],
            extras: [],
          },
        ],
        finish: true,
      }),
    );
    expect(
      allowed(await w.fah.as.query(sales.reads.get, { quotationId })),
    ).toMatchObject({
      status: "PRICING",
      offer: { lines: [{ chosen: 0, eachSatang: [420, null] }] },
      profit: { costSatang: 4_200_000 },
    });
  });

  it("starts without a cost, and says so instead of making up a profit", async () => {
    const w = await salesWorld();
    const free = saved(
      await w.fah.as.mutation(
        sales.prices.startWithoutCost,
        w.at(await w.requested()),
      ),
    );
    expect(free.status).toBe("PRICING");
    const { quotationId } = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...w.at(free),
        lines: [
          {
            kind: "TEXT",
            text: "Delivery",
            unit: "เที่ยว",
            quantities: [{ units: 15, scale: 1, eachSatang: 333_333 }],
            chosen: 0,
          },
        ],
        terms: TERMS,
        ready: true,
      }),
    );
    expect(
      allowed(await w.fah.as.query(sales.reads.get, { quotationId })),
    ).toMatchObject({
      // 1.5 × 3,333.33 is 4,999.995, and half a satang goes up.
      offer: { money: { netSatang: 500_000, vatSatang: 35_000 } },
      profit: { linesWithoutCost: 1, marginBps: null, under: false },
    });
  });
});

describe("a sent version never changes", () => {
  it("copies it to the next version and leaves every row of it alone", async () => {
    const w = await salesWorld();
    const sent = await w.sent();
    const before = await stored(w, 1);
    const asked = saved(
      await w.nok.as.mutation(sales.sending.answer, {
        ...w.at(sent),
        versionNo: 1,
        kind: "CHANGE",
        wishes: [{ position: 0, eachSatang: 400 }],
      }),
    );
    expect(asked.status).toBe("CHANGE_ASKED");
    // Nobody can write to it, whatever they call.
    for (const refused of [
      await w.fah.as.mutation(sales.prices.save, await w.priceArgs(asked)),
      await w.fah.as.mutation(sales.prices.takeBack, w.at(asked)),
      await w.beam.as.mutation(sales.costs.takeBack, w.at(asked)),
    ])
      expect(allowed(refused)).toMatchObject({ code: "STEP_IS_OVER" });

    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, w.at(asked)),
    );
    expect(next).toMatchObject({ status: "PRICING", versionNo: 2 });
    const args = await w.priceArgs(next);
    const ready = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...args,
        lines: args.lines.map((line) => ({
          ...line,
          discount: { kind: "EACH" as const, value: 400 },
        })),
      }),
    );
    expect(await stored(w, 1)).toEqual(before);

    const { quotationId } = ready;
    const total = async (versionNo?: number) =>
      allowed(
        await w.nok.as.query(sales.reads.get, {
          quotationId,
          ...(versionNo === undefined ? {} : { versionNo }),
        }),
      )?.offer?.money.totalSatang;
    expect(await total()).toBe(5_136_000);
    expect(await total(1)).toBe(5_392_800);

    // The answer names the version: an old page cannot accept the new price.
    const again = saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "EMAIL",
      }),
    );
    expect(
      allowed(
        await w.nok.as.mutation(sales.sending.answer, {
          ...w.at(again),
          versionNo: 1,
          kind: "YES",
        }),
      ),
    ).toMatchObject({ code: "VERSION_CONFLICT", field: "versionNo" });
    expect(await stored(w, 1)).toEqual(before);
  });

  it("says of a new version that it went by no way until it did", async () => {
    const w = await salesWorld();
    const sent = await w.sent();
    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, w.at(sent)),
    );
    const ready = saved(
      await w.fah.as.mutation(sales.prices.save, await w.priceArgs(next)),
    );
    const { quotationId } = ready;
    const offer = async () =>
      allowed(await w.nok.as.query(sales.reads.get, { quotationId }))?.offer;
    // The ways of version 1 would stop the screen from marking version 2.
    expect(await offer()).toMatchObject({ sentWays: [] });

    saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "PRINT",
      }),
    );
    expect(await offer()).toMatchObject({ sentWays: ["PRINT"] });
  });

  it("keeps the names on the paper as they were", async () => {
    const w = await salesWorld();
    const { quotationId } = await w.sent();
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.customerId, { name: "Another name" }),
    );
    expect(
      allowed(await w.nok.as.query(sales.reads.get, { quotationId })),
    ).toMatchObject({
      customer: { name: "Another name" },
      offer: { paper: { customer: { name: "Rayong Wiring Systems" } } },
    });
  });

  it("sends the same version by another way, once for each way", async () => {
    const w = await salesWorld();
    let now = await w.sent();
    for (const way of ["PRINT", "PRINT", "LINE"] as const)
      now = saved(
        await w.nok.as.mutation(sales.sending.send, { ...w.at(now), way }),
      );
    const { quotationId } = now;
    expect(
      allowed(await w.nok.as.query(sales.reads.get, { quotationId }))?.offer
        ?.sentWays,
    ).toEqual(["LINE", "PRINT"]);
    const { events } = allowed(
      await w.nok.as.query(sales.reads.history, { quotationId }),
    );
    expect(events.filter(({ kind }) => kind === "SENT")).toHaveLength(2);
  });
});

describe("two people, and two taps", () => {
  it("refuses the second save and says who was first", async () => {
    const w = await salesWorld();
    const cost = await w.costed();
    const mint = await w.member("Mint", "SALES_PRICE");
    const args = await w.priceArgs(cost);
    saved(
      await w.fah.as.mutation(sales.prices.save, { ...args, ready: false }),
    );
    expect(
      allowed(
        await mint.as.mutation(sales.prices.save, {
          ...args,
          requestId: w.requestId(),
        }),
      ),
    ).toEqual({ ok: false, code: "VERSION_CONFLICT", changedBy: "Fah" });
  });

  it("does every step once, however often it is sent", async () => {
    const w = await salesWorld();
    const twice = async <T extends object>(
      as: World["nok"]["as"],
      fn: Parameters<typeof as.mutation>[0],
      args: T,
    ) => {
      const one = saved((await as.mutation(fn, args)) as never);
      const two = saved((await as.mutation(fn, args)) as never);
      expect(two).toEqual({ ...one, replayed: true });
      return one;
    };
    const made = await twice(w.nok.as, sales.requests.create, {
      requestId: w.requestId(),
      customerId: w.customerId,
      request: REQUEST,
      askForCost: true,
    });
    const cost = await twice(w.beam.as, sales.costs.save, {
      ...w.at(made),
      lines: [{ ...BOX, ...BOX_COST }],
      finish: true,
    });
    const price = await twice(
      w.fah.as,
      sales.prices.save,
      await w.priceArgs(cost),
    );
    const sent = await twice(w.nok.as, sales.sending.send, {
      ...w.at(price),
      way: "LINE",
    });
    await twice(w.fah.as, sales.prices.newVersion, w.at(sent));
    expect(await versions(w)).toHaveLength(2);
    const rows = await w.world.t.run(async (ctx) => ({
      quotations: await ctx.db.query("salesQuotations").collect(),
      events: await ctx.db.query("salesQuotationEvents").collect(),
      // Beside the wrapper's own row for each call.
      audits: (await ctx.db.query("auditEvents").collect()).filter(
        ({ entityTable, changes }) =>
          entityTable === "salesQuotations" && changes !== undefined,
      ),
    }));
    expect(rows.quotations).toHaveLength(1);
    expect(rows.events).toHaveLength(6);
    expect(rows.audits).toHaveLength(5);
    // The audit names what was changed and never its value.
    for (const { changes } of rows.audits)
      for (const change of changes ?? [])
        expect(Object.keys(change)).toEqual(["field"]);
  });

  it("refuses the same request with other words, and from somebody else", async () => {
    const w = await salesWorld();
    const args = {
      requestId: w.requestId(),
      customerId: w.customerId,
      request: REQUEST,
    };
    saved(await w.nok.as.mutation(sales.requests.create, args));
    const mai = await w.member("Mai", "SALES_CONTACT");
    for (const answer of [
      await w.nok.as.mutation(sales.requests.create, {
        ...args,
        request: { what: "Something else" },
      }),
      await mai.as.mutation(sales.requests.create, args),
    ])
      expect(allowed(answer)).toMatchObject({
        code: "REQUEST_ARGUMENT_CONFLICT",
      });
  });

  it("refuses words, numbers and customers that cannot be", async () => {
    const w = await salesWorld();
    const create = async (request: Doc<"salesQuotations">["request"]) =>
      allowed(
        await w.nok.as.mutation(sales.requests.create, {
          requestId: w.requestId(),
          customerId: w.customerId,
          request,
        }),
      );
    expect(await create({ what: "  " })).toMatchObject({
      field: "request.what",
    });
    expect(await create({ what: "A", hopedSatang: 4.5 })).toMatchObject({
      field: "request.hopedSatang",
    });
    expect(await create({ what: "A", neededOn: "2027-13-01" })).toMatchObject({
      field: "request.neededOn",
    });
    const made = await w.requested();
    const save = async (line: object, finish = true) =>
      allowed(
        await w.beam.as.mutation(sales.costs.save, {
          ...w.at(made),
          lines: [{ ...BOX, ...BOX_COST, ...line }],
          finish,
        }),
      );
    expect(await save({ eachE4: [34_440.5, 1] })).toMatchObject({
      field: "lines.0.eachE4.0",
    });
    expect(await save({ eachE4: [null, 34_440] })).toMatchObject({
      code: "COST_MISSING",
    });
    expect(await save({ eachE4: [null, null] })).toMatchObject({
      code: "COST_MISSING",
    });
    expect(
      await save({
        quantities: [
          { units: 1, scale: 0 },
          { units: 10, scale: 1 },
        ],
      }),
    ).toMatchObject({ field: "lines.0.quantities.1" });
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.customerId, { status: "ARCHIVED" }),
    );
    expect(await create({ what: "A" })).toMatchObject({
      code: "CUSTOMER_ARCHIVED",
    });
  });
});
