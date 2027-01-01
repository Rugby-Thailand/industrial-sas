import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id, TableNames } from "../../convex/_generated/dataModel";
import { DEFAULT_ROLES } from "../../convex/lib/permissions";
import {
  SALES_PERMISSION,
  SALES_PERMISSION_CODES,
} from "../../convex/model/authorization/navigationPermissions";
import schema from "../../convex/schema";
import { expectDenied } from "../fixtures/domain-results";
import {
  allowed,
  BOX,
  BOX_COST,
  COST_NOTE,
  REQUEST,
  sales,
  salesWorld,
  saved,
} from "../fixtures/sales-world";

// Signing is local SigV4 math, so placeholder credentials sign offline.
beforeEach(() => {
  vi.stubEnv("R2_BUCKET", "photos-test");
  vi.stubEnv("R2_ENDPOINT", "https://account.r2.test");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
});

type World = Awaited<ReturnType<typeof salesWorld>>;
type Person = World["nok"]["as"];

/** Every key and every number in an answer, however deep. */
function contents(answer: unknown) {
  const keys = new Set<string>();
  const numbers = new Set<number>();
  const walk = (value: unknown) => {
    if (typeof value === "number") numbers.add(value);
    if (Array.isArray(value)) value.forEach(walk);
    else if (value !== null && typeof value === "object")
      for (const [key, part] of Object.entries(value)) {
        keys.add(key);
        walk(part);
      }
  };
  walk(answer);
  return { keys, numbers, text: JSON.stringify(answer) };
}

/** Everything one person can read about one quotation. */
async function readAll(as: Person, quotationId: Id<"salesQuotations">) {
  return {
    get: allowed(await as.query(sales.reads.get, { quotationId })),
    history: allowed(await as.query(sales.reads.history, { quotationId })),
    waiting: allowed(await as.query(sales.reads.waiting, {})),
    open: allowed(
      await as.query(sales.reads.list, { group: "OPEN", pageSize: 50 }),
    ),
    done: allowed(
      await as.query(sales.reads.list, { group: "DONE", pageSize: 50 }),
    ),
    found: allowed(await as.query(sales.reads.find, { text: "QT-" })),
    count: allowed(await as.query(sales.reads.waitingCount, {})),
  };
}

/** What a cost or a profit is called, and what they are in these tests. */
const COST_KEYS = [
  "costs",
  "costNote",
  "eachE4",
  "extras",
  "amountE4",
  "costSatang",
];
const PROFIT_KEYS = [
  "profit",
  "baseSatang",
  "profitSatang",
  "marginBps",
  "under",
  "limitBps",
  "linesWithoutCost",
  "allowed",
  "costLineTaken",
  "lowered",
  "mineBps",
];
const PRICE_KEYS = [
  "offer",
  "eachSatang",
  "money",
  "totalSatang",
  "netSatang",
  "discount",
  "chosen",
  "terms",
  "note",
  "paper",
  "answer",
  "sentWays",
];
const COST_NUMBERS = [35_120, 34_440, 4_132_800];
const PROFIT_NUMBERS = [907_200, 1_800, 1_200];
const PRICE_NUMBERS = [430, 420, 5_040_000, 5_392_800];

function expectWithout(
  answer: unknown,
  keys: readonly string[],
  numbers: readonly number[],
) {
  const found = contents(answer);
  expect(keys.filter((key) => found.keys.has(key))).toEqual([]);
  expect(numbers.filter((number) => found.numbers.has(number))).toEqual([]);
  return found;
}

/** The quotation at every step, each in a world of its own. */
const STEPS = ["requested", "costed", "ready", "sent"] as const;

describe.each(STEPS)("a quotation that is %s", (step) => {
  it("has no cost and no profit for Customer contact", async () => {
    const w = await salesWorld();
    const { quotationId } = await w[step]();
    const line = allowed(
      await w.nok.as.query(sales.lineSending.get, { quotationId }),
    );
    const all = { ...(await readAll(w.nok.as, quotationId)), line };
    const { text } = expectWithout(
      all,
      [...COST_KEYS, ...PROFIT_KEYS],
      [...COST_NUMBERS, ...PROFIT_NUMBERS],
    );
    expect(text).not.toContain("3.21");
    const priced = step === "ready" || step === "sent";
    // The words for the LINE group have the total, and only when it is ready.
    expect(line?.text?.includes("53,928.00") ?? false).toBe(priced);
    expect(all.get?.offer?.money.totalSatang).toBe(
      priced ? 5_392_800 : undefined,
    );
    // Not before it is finished, in no list either.
    if (!priced) expectWithout(all, PRICE_KEYS, PRICE_NUMBERS);
  });

  it("has no price and no profit for the Cost maker, except the hoped price", async () => {
    const w = await salesWorld();
    const { quotationId } = await w[step]();
    const all = await readAll(w.beam.as, quotationId);
    expectWithout(
      all,
      [...PRICE_KEYS, ...PROFIT_KEYS],
      [...PRICE_NUMBERS, ...PROFIT_NUMBERS],
    );
    expect(all.get?.request.hopedSatang).toBe(400);
    expect(all.get?.costs).toEqual(
      step === "requested"
        ? []
        : [{ lineId: all.get?.lines[0]!.lineId, ...BOX_COST }],
    );
    expect(all.get?.costNote).toEqual(
      step === "requested"
        ? undefined
        : { text: COST_NOTE, by: "Beam", mine: true },
    );
  });

  it("is whole for the Price setter and the Price approver", async () => {
    const w = await salesWorld();
    const { quotationId } = await w[step]();
    for (const as of [w.fah.as, w.korn.as]) {
      const { get } = await readAll(as, quotationId);
      expect(get).toMatchObject({ offer: {}, costs: expect.any(Array) });
      expect(get?.costNote).toEqual(
        step === "requested"
          ? undefined
          : { text: COST_NOTE, by: "Beam", mine: false },
      );
      if (step === "ready" || step === "sent")
        expect(get?.profit).toMatchObject({ profitSatang: 907_200 });
    }
  });

  it("is not there for another organization, or without a right", async () => {
    const w = await salesWorld();
    const { quotationId } = await w[step]();
    const elsewhere = await readAll(w.other, quotationId);
    expect(elsewhere).toEqual({
      get: null,
      history: { events: [] },
      waiting: [
        { step: "CONTACT", quotations: [], more: false },
        { step: "COST", quotations: [], more: false },
        { step: "PRICE", quotations: [], more: false },
        { step: "APPROVE", quotations: [], more: false },
      ],
      open: { quotations: [] },
      done: { quotations: [] },
      found: [],
      count: { count: 0, more: false },
    });
    expectDenied(await w.admin.query(sales.reads.get, { quotationId }));
  });
});

describe("words that name a price or a cost", () => {
  it("stay with the people who may read them", async () => {
    const w = await salesWorld();
    const back = saved(
      await w.fah.as.mutation(sales.prices.askCostMaker, {
        ...w.at(await w.costed()),
        question: "Can 3.44 become 3.20?",
      }),
    );
    const { quotationId } = back;
    const contact = await readAll(w.nok.as, quotationId);
    expect(contents(contact).text).not.toContain("3.44");
    // They are told that it is with the Cost maker again, and no more.
    expect(contact.get?.status).toBe("COSTING");
    expect(contact.get).not.toHaveProperty("question");
    expect(contact.history.events.map(({ kind }) => kind)).toContain(
      "COST_MAKER_ASKED",
    );
    for (const as of [w.beam.as, w.fah.as, w.korn.as])
      expect(contents(await readAll(as, quotationId)).text).toContain("3.44");
  });

  it("are nowhere but with the cost when they are the Cost maker's note", async () => {
    const w = await salesWorld();
    const { quotationId } = await w.sent();
    // The history, the audit, the kept answers and the message in LINE too.
    const holders = await w.world.t.run(async (ctx) => {
      const found: string[] = [];
      for (const table of Object.keys(schema.tables) as TableNames[])
        if (
          JSON.stringify(await ctx.db.query(table).collect()).includes("3.21")
        )
          found.push(table);
      return found;
    });
    expect(holders).toEqual(["salesCostNotes"]);

    const made = (await w.nok.as.action(sales.links.make, {
      requestId: w.requestId(),
      quotationId,
      linkNo: 1,
    })) as { ok: true; value: { linkCode: string } };
    const page = await w.world.t.mutation(sales.customerPage.open, {
      code: made.value.linkCode,
    });
    expect(page).toMatchObject({ ok: true, paper: { number: "QT-0001" } });
    const { keys, text } = contents(page);
    expect(keys).not.toContain("costNote");
    expect(text).not.toContain("3.21");
  });

  it("leave the customer's answer out for the Cost maker", async () => {
    const w = await salesWorld();
    const { quotationId } = saved(
      await w.nok.as.mutation(sales.sending.answer, {
        ...w.at(await w.sent()),
        versionNo: 1,
        kind: "CHANGE",
        message: "We pay 3.90",
        wishes: [{ position: 0, eachSatang: 390 }],
      }),
    );
    const maker = expectWithout(
      await readAll(w.beam.as, quotationId),
      [...PRICE_KEYS, "wishes", "message"],
      [390],
    );
    expect(maker.text).not.toContain("3.90");
    expect(contents(await readAll(w.nok.as, quotationId)).text).toContain(
      "3.90",
    );
  });

  it("say nothing of the limit to Customer contact and the Cost maker", async () => {
    const w = await salesWorld();
    const boss = await w.member("Boss", "SALES_PRICE", "SALES_APPROVER");
    await w.world.t.run((ctx) =>
      ctx.db.patch(w.korn.membershipId, { status: "REVOKED" }),
    );
    const { quotationId } = saved(
      await boss.as.mutation(
        sales.prices.save,
        await w.priceArgs(await w.costed(), [430, 380]),
      ),
    );
    for (const as of [w.nok.as, w.beam.as]) {
      const all = await readAll(as, quotationId);
      expectWithout(all, PROFIT_KEYS, []);
      expect(all.history.events.map(({ kind }) => kind)).not.toContain(
        "LOW_PRICE_ALLOWED",
      );
      expectDenied(await as.query(sales.settings.get, {}));
    }
    expect(
      (await readAll(w.fah.as, quotationId)).history.events.map(
        ({ kind }) => kind,
      ),
    ).toContain("LOW_PRICE_ALLOWED");
  });

  it("say nothing of a taken line to Customer contact and the Cost maker", async () => {
    const w = await salesWorld();
    const args = await w.priceArgs(await w.costed(), [430, 420]);
    const save = (more = {}) =>
      w.fah.as.mutation(sales.prices.save, {
        ...args,
        lines: [
          {
            kind: "TEXT",
            text: "Our own box",
            unit: "ใบ",
            quantities: [{ units: 12_000, scale: 0, eachSatang: 420 }],
            chosen: 0,
          },
        ],
        ...more,
      });
    expect(allowed(await save())).toMatchObject({
      code: "LOW_PRICE_NEEDS_YES",
    });
    const asked = saved(await save({ reason: "Another box" }));
    const { quotationId } = asked;
    const readByEach = async () => {
      for (const { as } of [w.nok, w.beam]) {
        const { keys, text } = contents(await readAll(as, quotationId));
        expect(PROFIT_KEYS.filter((key) => keys.has(key))).toEqual([]);
        expect(text).not.toMatch(/COST_LINE_TAKEN|LOW_PRICE|Another box/);
      }
      for (const { as } of [w.fah, w.korn]) {
        const { keys, text } = contents(await readAll(as, quotationId));
        expect(keys.has("costLineTaken")).toBe(true);
        expect(text).toContain("COST_LINE_TAKEN");
      }
    };
    await readByEach();
    const ready = saved(
      await w.korn.as.mutation(sales.approvals.answer, {
        ...w.at(asked),
        yes: true,
      }),
    );
    await readByEach();
    saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "PRINT",
      }),
    );
    await readByEach();
  });

  it("never come back from an earlier cost that is used again", async () => {
    const w = await salesWorld();
    const old = await w.sent();
    const made = saved(
      await w.nok.as.mutation(sales.requests.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        request: { what: "Same again" },
      }),
    );
    const { quotationId } = made;
    const used = await w.nok.as.mutation(sales.requests.useEarlierCost, {
      ...w.at(made),
      earlierId: old.quotationId,
    });
    expectWithout(
      [
        used,
        await w.nok.as.query(sales.reads.earlier, { quotationId }),
        (await readAll(w.nok.as, quotationId)).get,
        (await readAll(w.nok.as, quotationId)).history,
      ],
      [...COST_KEYS, ...PROFIT_KEYS],
      [...COST_NUMBERS, ...PRICE_NUMBERS],
    );
  });
});

describe("Customer contact while the next version is worked on", () => {
  it("sees the version that was sent and not the new price", async () => {
    const w = await salesWorld();
    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, w.at(await w.sent())),
    );
    const { quotationId } = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...(await w.priceArgs(next, [430, 411])),
        ready: false,
      }),
    );
    const all = await readAll(w.nok.as, quotationId);
    expectWithout(all, ["offer", "money"], [411]);
    expect(
      allowed(
        await w.nok.as.query(sales.reads.get, { quotationId, versionNo: 1 }),
      ),
    ).toMatchObject({
      offer: { money: { totalSatang: 5_392_800 } },
      // An older version is only to look at.
      actions: [],
    });
  });
});

describe("who may do what", () => {
  it("shows each person only their own steps", async () => {
    const w = await salesWorld();
    const { quotationId } = await w.costed();
    const actions = async (as: Person) =>
      allowed(await as.query(sales.reads.get, { quotationId }))?.actions;
    expect(await actions(w.nok.as)).toEqual([]);
    expect(await actions(w.beam.as)).toEqual(["takeCostBack"]);
    expect(await actions(w.fah.as)).toEqual(["savePrice", "askCostMaker"]);
    expect(await actions(w.korn.as)).toEqual([]);
    const both = await w.member("Both", "SALES_COST", "SALES_PRICE");
    expect(await actions(both.as)).toEqual([
      "saveCost",
      "takeCostBack",
      "savePrice",
      "askCostMaker",
    ]);
  });

  it("denies the step of another role, and writes nothing", async () => {
    const w = await salesWorld();
    const cost = await w.costed();
    const lines = [{ ...BOX, ...BOX_COST }];
    const price = await w.priceArgs(cost);
    const create = {
      requestId: w.requestId(),
      customerId: w.customerId,
      request: REQUEST,
    };
    for (const as of [w.nok.as, w.beam.as, w.korn.as, w.admin])
      expectDenied(await as.mutation(sales.prices.save, price));
    for (const as of [w.nok.as, w.fah.as, w.korn.as, w.admin])
      expectDenied(
        await as.mutation(sales.costs.save, {
          ...w.at(cost),
          lines,
          finish: true,
        }),
      );
    for (const as of [w.beam.as, w.fah.as, w.korn.as, w.admin]) {
      expectDenied(await as.mutation(sales.requests.create, create));
      expectDenied(
        await as.mutation(sales.sending.send, { ...w.at(cost), way: "LINE" }),
      );
    }
    for (const as of [w.nok.as, w.beam.as, w.fah.as, w.admin])
      expectDenied(
        await as.mutation(sales.settings.save, {
          requestId: w.requestId(),
          lowPriceBps: 0,
          expectedVersion: 0,
        }),
      );
    expect(
      allowed(
        await w.fah.as.query(sales.reads.get, {
          quotationId: cost.quotationId,
        }),
      )?.revision,
    ).toBe(cost.revision);
  });

  it("writes nothing for another organization, with every right in it", async () => {
    const w = await salesWorld();
    const cost = await w.costed();
    const price = await w.priceArgs(cost);
    const { quotationId } = cost;
    for (const answer of [
      await w.other.mutation(sales.prices.save, price),
      await w.other.mutation(sales.requests.drop, w.at(cost)),
      await w.other.mutation(sales.costs.takeBack, w.at(cost)),
      await w.other.mutation(sales.sending.send, {
        ...w.at(cost),
        way: "LINE",
      }),
    ])
      expect(allowed(answer)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(
      allowed(
        await w.other.mutation(sales.requests.create, {
          requestId: w.requestId(),
          customerId: w.customerId,
          request: REQUEST,
        }),
      ),
    ).toMatchObject({ code: "FIELD_INVALID", field: "customerId" });
    expect(
      allowed(
        await w.other.mutation(sales.files.start, {
          quotationId,
          title: "A",
          kind: "OTHER",
          contentType: "application/pdf",
          size: 1,
        }),
      ),
    ).toEqual({ status: "refused", code: "NOT_FOUND" });
  });

  it("opens a request for the Cost maker from the moment a cost is asked", async () => {
    const w = await salesWorld();
    const made = saved(
      await w.nok.as.mutation(sales.requests.create, {
        requestId: w.requestId(),
        customerId: w.customerId,
        request: REQUEST,
      }),
    );
    const { quotationId } = made;
    const all = await readAll(w.beam.as, quotationId);
    expect(all.get).toBeNull();
    expect(all.open.quotations).toEqual([]);
    expect(all.found).toEqual([]);
    saved(await w.nok.as.mutation(sales.requests.askForCost, w.at(made)));
    const now = await readAll(w.beam.as, quotationId);
    expect(now.waiting).toMatchObject([
      { step: "COST", quotations: [{ quotationId }] },
    ]);
    expect(now.count).toEqual({ count: 1, more: false });
  });
});

describe("the lists", () => {
  it("puts each quotation with who has it, and the rest below", async () => {
    const w = await salesWorld();
    const { quotationId } = await w.costed();
    const mine = await readAll(w.fah.as, quotationId);
    expect(mine.waiting).toMatchObject([
      { step: "PRICE", quotations: [{ quotationId, status: "PRICING" }] },
    ]);
    expect(mine.open.quotations).toEqual([]);
    const contact = await readAll(w.nok.as, quotationId);
    expect(contact.waiting).toMatchObject([
      { step: "CONTACT", quotations: [] },
    ]);
    expect(contact.open.quotations).toMatchObject([
      { quotationId, waitsFor: "PRICE", customer: { name: REQUESTER } },
    ]);
  });

  it("finds one by its number and by the customer", async () => {
    const w = await salesWorld();
    await w.requested();
    for (const text of ["qt-0001", "1", "0001", "rayong", "Rayong Wiring"])
      expect(
        allowed(await w.nok.as.query(sales.reads.find, { text })),
      ).toMatchObject([{ number: "QT-0001" }]);
    for (const text of ["", "QT-0002", "Chonburi"])
      expect(allowed(await w.nok.as.query(sales.reads.find, { text }))).toEqual(
        [],
      );
  });

  it("goes on after the first page", async () => {
    const w = await salesWorld();
    for (let i = 0; i < 3; i += 1) await w.requested();
    const page = (cursor?: string) =>
      w.nok.as
        .query(sales.reads.list, {
          group: "OPEN",
          pageSize: 2,
          ...(cursor ? { cursor } : {}),
        })
        .then(allowed);
    const first = await page();
    expect(first.quotations).toHaveLength(2);
    expect((await page(first.cursor)).quotations).toHaveLength(1);
  });

  it("names who a step waits for", async () => {
    const w = await salesWorld();
    const at = Date.now();
    const names = async (as: Person) =>
      allowed(await as.query(sales.reads.people, { at }));
    expect(await names(w.nok.as)).toEqual([
      { step: "CONTACT", names: ["Nok"], more: false },
      { step: "COST", names: ["Beam"], more: false },
      { step: "PRICE", names: ["Fah"], more: false },
      { step: "APPROVE", names: ["Korn"], more: false },
    ]);
  });
});
const REQUESTER = "Rayong Wiring Systems";

describe("files", () => {
  const FILE = {
    title: "Drawing of the box",
    kind: "DRAWING" as const,
    contentType: "application/pdf",
    size: 2_048,
  };
  async function add(w: World, as: Person, id: Id<"salesQuotations">) {
    const started = allowed(
      await as.mutation(sales.files.start, { quotationId: id, ...FILE }),
    );
    if (started.status !== "pending") throw new Error(JSON.stringify(started));
    const { documentId } = started;
    const args = { requestId: w.requestId(), quotationId: id, documentId };
    const one = saved(await as.mutation(sales.files.finish, args));
    expect(saved(await as.mutation(sales.files.finish, args))).toEqual({
      ...one,
      replayed: true,
    });
    return documentId;
  }

  it("go with the request and the cost, and to the customer when told so", async () => {
    const w = await salesWorld();
    const made = await w.requested();
    const { quotationId } = made;
    const drawing = await add(w, w.nok.as, quotationId);
    const spec = await add(w, w.beam.as, quotationId);
    // Files do not make an open page stale.
    const cost = saved(
      await w.beam.as.mutation(sales.costs.save, {
        ...w.at(made),
        lines: [{ ...BOX, ...BOX_COST }],
        finish: true,
      }),
    );
    for (const as of [w.nok.as, w.beam.as, w.fah.as, w.korn.as]) {
      const get = allowed(await as.query(sales.reads.get, { quotationId }));
      expect(get?.files).toMatchObject([
        { documentId: drawing, addedBy: "CONTACT", by: "Nok" },
        { documentId: spec, addedBy: "COST", by: "Beam", toCustomer: false },
      ]);
      expect(
        allowed(
          await as.mutation(sales.files.sign, {
            quotationId,
            documentIds: [drawing, spec],
          }),
        ),
      ).toHaveLength(2);
    }
    const share = {
      requestId: w.requestId(),
      quotationId,
      documentId: drawing,
      toCustomer: true,
    };
    expectDenied(await w.beam.as.mutation(sales.files.setForCustomer, share));
    saved(await w.nok.as.mutation(sales.files.setForCustomer, share));
    const ready = saved(
      await w.fah.as.mutation(sales.prices.save, await w.priceArgs(cost)),
    );
    saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "LINE",
      }),
    );
    expect(
      allowed(await w.nok.as.query(sales.reads.get, { quotationId }))?.offer
        ?.paper.files,
    ).toEqual([{ documentId: drawing, title: FILE.title }]);
    const remove = (documentId: Id<"customerDocuments">) =>
      w.beam.as.mutation(sales.files.remove, {
        requestId: w.requestId(),
        quotationId,
        documentId,
      });
    expect(allowed(await remove(drawing))).toMatchObject({
      code: "FILE_WAS_SENT",
    });
    saved(await remove(spec));
    expect(
      allowed(await w.nok.as.query(sales.reads.get, { quotationId }))?.files,
    ).toMatchObject([{ documentId: drawing, sent: true }]);
  });

  it("are not opened from another quotation or organization", async () => {
    const w = await salesWorld();
    const one = await w.requested();
    const two = await w.requested();
    const documentId = await add(w, w.nok.as, one.quotationId);
    const sign = (as: Person, quotationId: Id<"salesQuotations">) =>
      as.mutation(sales.files.sign, {
        quotationId,
        documentIds: [documentId],
      });
    expect(allowed(await sign(w.nok.as, two.quotationId))).toEqual([]);
    expect(allowed(await sign(w.other, one.quotationId))).toEqual([]);
    expectDenied(await sign(w.admin, one.quotationId));
    // They belong to this customer, so the request stays with it.
    const customerId = await w.world.t.run(async (ctx) => {
      const { _id, _creationTime, ...row } = (await ctx.db.get(w.customerId))!;
      return ctx.db.insert("customers", { ...row, code: "CAP" });
    });
    const asked = saved(
      await w.beam.as.mutation(sales.costs.askContact, {
        ...w.at(one),
        question: "Which size?",
      }),
    );
    expect(
      allowed(
        await w.nok.as.mutation(sales.requests.saveRequest, {
          ...w.at(asked),
          request: REQUEST,
          customerId,
        }),
      ),
    ).toMatchObject({ code: "FILES_BELONG_TO_CUSTOMER" });
  });
});

describe("Sales is off until an administrator turns it on", () => {
  it("is in no role from before, the administrator's included", () => {
    for (const { key, permissionCodes } of DEFAULT_ROLES)
      expect([
        key,
        permissionCodes.filter((code) => SALES_PERMISSION_CODES.includes(code)),
      ]).toEqual([
        key,
        {
          SALES_CONTACT: [SALES_PERMISSION.contact],
          SALES_COST: [SALES_PERMISSION.cost],
          SALES_PRICE: [SALES_PERMISSION.price],
          SALES_APPROVER: [SALES_PERMISSION.approve],
        }[key] ?? [],
      ]);
  });

  it("answers nobody without one of its roles", async () => {
    const w = await salesWorld();
    const { quotationId } = await w.requested();
    const people = [
      w.admin,
      (await w.member("Warehouse", "WAREHOUSE_MANAGER", "SUPERVISOR")).as,
      (await w.member("Office", "HR_ADMIN", "PAYROLL_OFFICER")).as,
      (await w.member("Nobody")).as,
    ];
    for (const as of people) {
      expectDenied(await as.query(sales.reads.waiting, {}));
      expectDenied(await as.query(sales.reads.waitingCount, {}));
      expectDenied(
        await as.query(sales.reads.list, { group: "OPEN", pageSize: 10 }),
      );
      expectDenied(await as.query(sales.reads.find, { text: "QT" }));
      expectDenied(await as.query(sales.reads.get, { quotationId }));
      expectDenied(await as.query(sales.reads.history, { quotationId }));
      expectDenied(await as.query(sales.reads.earlier, { quotationId }));
      expectDenied(await as.query(sales.reads.people, { at: 0 }));
      expectDenied(await as.query(sales.reads.logo, {}));
      expectDenied(await as.query(sales.settings.get, {}));
    }
  });
});
