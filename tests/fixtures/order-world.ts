import type { Doc, Id } from "../../convex/_generated/dataModel";
import { addDays } from "../../convex/model/hr/calendar";
import { dashboardRows } from "./dashboard-world";
import { allowed, sales, saved, salesWorld, TERMS } from "./sales-world";

const MODULES = {
  "../convex/sales/creditLimits.ts": () =>
    import("../../convex/sales/creditLimits"),
  "../convex/sales/ordersDeposit.ts": () =>
    import("../../convex/sales/ordersDeposit"),
  "../convex/sales/ordersChange.ts": () =>
    import("../../convex/sales/ordersChange"),
  "../convex/sales/ordersClose.ts": () =>
    import("../../convex/sales/ordersClose"),
  "../convex/sales/ordersClosing.ts": () =>
    import("../../convex/sales/ordersClosing"),
  "../convex/sales/orders.ts": () => import("../../convex/sales/orders"),
  "../convex/sales/ordersConfirm.ts": () =>
    import("../../convex/sales/ordersConfirm"),
  "../convex/sales/ordersFiles.ts": () =>
    import("../../convex/sales/ordersFiles"),
  "../convex/sales/ordersFollow.ts": () =>
    import("../../convex/sales/ordersFollow"),
  "../convex/sales/ordersKept.ts": () =>
    import("../../convex/sales/ordersKept"),
  "../convex/sales/ordersSends.ts": () =>
    import("../../convex/sales/ordersSends"),
  "../convex/sales/ordersQuestions.ts": () =>
    import("../../convex/sales/ordersQuestions"),
  "../convex/sales/ordersReads.ts": () =>
    import("../../convex/sales/ordersReads"),
  "../convex/stock/asking.ts": () => import("../../convex/stock/asking"),
};

// Loaded before the first test, which has a time limit.
await Promise.all(Object.values(MODULES).map((load) => load()));

type OrderSaved =
  | {
      readonly ok: true;
      readonly orderId: Id<"salesOrders">;
      readonly revision: number;
      readonly answers: number;
      readonly status: Doc<"salesOrders">["status"];
      readonly changing?: Doc<"salesOrders">["status"];
      readonly versionNo: number;
      readonly replayed: boolean;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly field?: string;
      readonly packed?: number;
    };
type Outcome = Parameters<typeof allowed<OrderSaved>>[0];
export function ordered(answer: Outcome) {
  const value = allowed(answer);
  if (!value.ok) throw new Error(`Refused: ${JSON.stringify(value)}`);
  return value;
}

/** Today and so many days on: a job cannot be for a day far away. */
const TODAY = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
export const day = (days: number) => addDays(TODAY, days);
export const pieces = (units: number) => ({ units, scale: 0 });

interface QuotedItem {
  readonly kind?: "PRODUCT" | "TEXT";
  readonly productId?: Id<"finishedGoodsProducts">;
  readonly text: string;
  readonly amount: number;
  readonly eachSatang: number;
  readonly costE4: number;
}

/**
 * The people of the quotations and Krit, the Planner. `office` does every step
 * of a quotation, to have an accepted one quickly.
 */
export async function orderWorld() {
  const w = await salesWorld(MODULES);
  const krit = await w.member("Krit", "SALES_PLANNER");
  const office = await w.member(
    "Office",
    "ORG_ADMIN",
    "SALES_CONTACT",
    "SALES_COST",
    "SALES_PRICE",
  );
  const customer = (code: string, name: string) =>
    w.world.t.run((ctx) => dashboardRows(ctx, w.world).customer(code, name));
  const product = (
    sku: string,
    name: string,
    more: Partial<Doc<"finishedGoodsProducts">> = {},
  ) =>
    w.world.t.run((ctx) =>
      ctx.db.insert("finishedGoodsProducts", {
        orgId: w.world.orgA,
        warehouseId: w.world.warehouses.alphaA,
        customerId: w.customerId,
        sku,
        name,
        unit: "ใบ",
        storageFormat: "PALLET",
        defaultQuantity: 1000,
        storageCondition: "ANY",
        status: "ACTIVE",
        createdAt: 1,
        createdByUserId: w.world.userA,
        updatedAt: 1,
        updatedByUserId: w.world.userA,
        ...more,
      }),
    );

  /** A quotation that was sent, by default for the first customer. */
  const quoted = async (
    items: readonly QuotedItem[],
    {
      customerId = w.customerId,
      terms = {},
      discount,
    }: {
      readonly customerId?: Id<"customers">;
      readonly terms?: {
        readonly deliveryOn?: string;
        readonly depositBps?: number;
        readonly validUntil?: string;
      };
      readonly discount?: {
        readonly kind: "PERCENT" | "AMOUNT";
        readonly value: number;
      };
    } = {},
  ) => {
    const requested = saved(
      await office.as.mutation(sales.requests.create, {
        requestId: w.requestId(),
        customerId,
        request: { what: items[0]!.text },
        askForCost: true,
      }),
    );
    const costed = saved(
      await office.as.mutation(sales.costs.save, {
        ...w.at(requested),
        lines: items.map(
          ({ kind = "PRODUCT", productId, text, amount, costE4 }) => ({
            kind,
            ...(productId ? { productId } : {}),
            text,
            unit: "ใบ",
            quantities: [pieces(amount)],
            eachE4: [costE4],
            extras: [],
          }),
        ),
        finish: true,
      }),
    );
    const { lines } = allowed(
      await office.as.query(sales.reads.get, {
        quotationId: costed.quotationId,
      }),
    )!;
    const ready = saved(
      await office.as.mutation(sales.prices.save, {
        ...w.at(costed),
        lines: lines.map(({ addedBy: _addedBy, ...line }, index) => ({
          ...line,
          quantities: line.quantities.map((quantity) => ({
            ...quantity,
            eachSatang: items[index]!.eachSatang,
          })),
          chosen: 0,
        })),
        ...(discount ? { discount } : {}),
        terms: { ...TERMS, ...terms },
        ready: true,
      }),
    );
    return saved(
      await office.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "PRINT",
      }),
    );
  };
  const accepted = async (...args: Parameters<typeof quoted>) =>
    saved(
      await office.as.mutation(sales.sending.answer, {
        ...w.at(await quoted(...args)),
        versionNo: 1,
        kind: "YES",
        name: "Khun Malee",
        poNumber: "PO-7781",
      }),
    );

  type At = Pick<
    ReturnType<typeof ordered>,
    "orderId" | "revision" | "answers"
  >;
  const on = ({ orderId }: Pick<At, "orderId">) => ({
    requestId: w.requestId(),
    orderId,
  });
  const at = (order: At) => ({
    ...on(order),
    expectedRevision: order.revision,
  });
  const read = async (orderId: Id<"salesOrders">, as = w.nok.as) =>
    allowed(await as.query(sales.ordersReads.get, { orderId }))!;
  const fromQuotation = async (quotation: ReturnType<typeof saved>) =>
    ordered(
      await w.nok.as.mutation(sales.orders.fromQuotation, w.at(quotation)),
    );
  /** Answer one question as it stands now. */
  const answer = async (
    { orderId }: Pick<At, "orderId">,
    as: typeof w.nok.as,
    key: string,
    values: Omit<
      Parameters<typeof as.mutation<typeof sales.ordersQuestions.answer>>[1],
      "requestId" | "orderId" | "key" | "expectedRevision"
    >,
  ) => {
    // Who answers may see more than Customer contact, or less.
    const question = [await read(orderId, as), await read(orderId)]
      .flatMap(({ questions }) => questions)
      .find((one) => one.key === key);
    if (!question) throw new Error(`No question ${key}`);
    return await as.mutation(sales.ordersQuestions.answer, {
      ...on({ orderId }),
      key,
      expectedRevision: question.revision,
      ...values,
    });
  };
  const confirm = async ({ orderId }: Pick<At, "orderId">) => {
    const { revision, answers } = await read(orderId);
    return await w.nok.as.mutation(sales.ordersConfirm.confirm, {
      ...at({ orderId, revision, answers }),
      expectedAnswers: answers,
      way: "LINE",
    });
  };
  const jobs = () =>
    w.world.t.run((ctx) => ctx.db.query("stockPackJobs").collect());

  /** A customer's running order that was made elsewhere, for so much. */
  const owes = (customerId: Id<"customers">, totalSatang: number) =>
    w.world.t.run(async (ctx) => {
      const by = { byUserId: w.nok.userId, at: 1 };
      const orderId = await ctx.db.insert("salesOrders", {
        orgId: w.world.orgA,
        number: `SO-9${totalSatang}`,
        customerId,
        status: "RUNNING",
        group: "RUNNING",
        revision: 1,
        answers: 0,
        versionNo: 1,
        asksDays: false,
        lastLine: 1,
        lastDelivery: 0,
        items: [],
        moreItems: 0,
        open: [],
        contactUserId: w.nok.userId,
        createdAt: 1,
        createdByUserId: w.nok.userId,
        updatedAt: 1,
        updatedByUserId: w.nok.userId,
      });
      const versionId = await ctx.db.insert("salesOrderVersions", {
        orgId: w.world.orgA,
        orderId,
        no: 1,
        confirmed: { way: "PRINT", ...by },
        createdAt: 1,
      });
      await ctx.db.patch(orderId, { versionId });
      const zero = {
        goodsSatang: 0,
        subtotalSatang: 0,
        offSatang: 0,
        netSatang: 0,
        vatSatang: 0,
        depositSatang: 0,
      };
      await ctx.db.insert("salesOrderSums", {
        orgId: w.world.orgA,
        orderId,
        versionId,
        terms: { paymentDays: 30 },
        money: { ...zero, totalSatang },
      });
      return orderId;
    });
  const limit = async (
    customerId: Id<"customers">,
    limitSatang: number | null,
    expectedVersion = 0,
  ) =>
    allowed(
      await w.korn.as.mutation(sales.creditLimits.set, {
        requestId: w.requestId(),
        customerId,
        limitSatang,
        expectedVersion,
      }),
    );

  /**
   * Bang Na Bakery called: 60,000 cake boxes, of which 10,000 for day 15. They
   * paid 3.10 for 20,000 before, owe 45,000.00 and may owe 200,000.00.
   */
  const bakery = async () => {
    const customerId = await customer("BNB", "Bang Na Bakery");
    const cake = await product("BNB-CAKE", "Cake box", { customerId });
    await quoted(
      [
        {
          productId: cake,
          text: "Cake box",
          amount: 20_000,
          eachSatang: 310,
          costE4: 24_500,
        },
      ],
      { customerId },
    );
    await owes(customerId, 4_500_000);
    await limit(customerId, 20_000_000);
    const lines = [
      {
        kind: "PRODUCT" as const,
        productId: cake,
        text: "Cake box",
        unit: "ใบ",
        quantity: pieces(60_000),
        deliveries: [{ quantity: pieces(10_000), wantedOn: day(15) }],
      },
    ];
    const order = ordered(
      await w.nok.as.mutation(sales.orders.create, {
        requestId: w.requestId(),
        customerId,
        cameBy: "PHONE",
        lines,
      }),
    );
    return { ...order, customerId, cake, lines };
  };

  /**
   * Rayong: 12,000 boxes were quoted at 4.20 for day 15. They wrote 4.00 and
   * day 13, and 5,000 labels they bought before at 1.60.
   */
  const rayong = async () => {
    const box = await product("RWS-BOX", "Mailer box");
    const label = await product("RWS-LABEL", "Label sticker");
    await quoted([
      {
        productId: label,
        text: "Label sticker",
        amount: 5_000,
        eachSatang: 160,
        costE4: 10_000,
      },
    ]);
    const order = await fromQuotation(
      await accepted(
        [
          {
            productId: box,
            text: "Mailer box",
            amount: 12_000,
            eachSatang: 420,
            costE4: 34_440,
          },
        ],
        { terms: { deliveryOn: day(15) } },
      ),
    );
    const lines = [
      {
        no: 1,
        kind: "PRODUCT" as const,
        productId: box,
        text: "Mailer box",
        unit: "ใบ",
        quantity: pieces(12_000),
        theirSatang: 400,
        deliveries: [{ no: 1, quantity: pieces(12_000), wantedOn: day(13) }],
      },
      {
        kind: "PRODUCT" as const,
        productId: label,
        text: "Label sticker",
        unit: "ใบ",
        quantity: pieces(5_000),
        deliveries: [{ quantity: pieces(5_000), wantedOn: day(13) }],
      },
    ];
    const written = ordered(
      await w.nok.as.mutation(sales.orders.save, {
        ...at(order),
        poNumber: "PO-7781",
        cameBy: "LINE",
        said: "Please 4.00 this time",
        lines,
      }),
    );
    return { ...written, lines, box, label };
  };

  return {
    ...w,
    krit,
    office,
    customer,
    product,
    quoted,
    accepted,
    on,
    atOrder: at,
    read,
    fromQuotation,
    answer,
    confirm,
    jobs,
    owes,
    limit,
    bakery,
    rayong,
  };
}
export type OrderWorld = Awaited<ReturnType<typeof orderWorld>>;
