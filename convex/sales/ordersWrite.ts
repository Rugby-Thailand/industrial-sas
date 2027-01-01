/**
 * Saves an order as it was judged (`ordersJudge.ts`), and its versions: a new
 * one, and one that we confirmed. Registers no functions.
 */
import type { Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { LOW_PRICE_KEY } from "../model/sales/orderSums";
import {
  asksItself,
  orderWaitsFor,
  QUESTIONS,
  type OrderStep,
  type Question,
} from "../model/sales/orders";
import { defined, todayOf } from "./common";
import {
  factsOf,
  shortText,
  type OrderContent,
  type QuestionRow,
} from "./ordersContent";
import type { Judged } from "./ordersJudge";
import {
  saveOrder,
  type Order,
  type OrderChange,
  type OrderVersion,
  type OrderPatch,
} from "./ordersShared";
import { nameOnPaper, paperParties } from "./paper";

type VersionId = Id<"salesOrderVersions">;
const MAX_ITEMS = 3;

type Fields = Readonly<Record<string, unknown>>;
const sorted = (value: unknown): string =>
  JSON.stringify(value, (_key, part: unknown) =>
    part !== null && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : part,
  );

/** Make the rows of a table these ones, and leave alone what is the same. */
async function syncRows(
  ctx: TenantFunctionContext,
  table:
    | "salesOrderLines"
    | "salesOrderDeliveries"
    | "salesOrderPrices"
    | "salesOrderCosts"
    | "salesOrderSums",
  before: ReadonlyMap<number, { readonly _id: string }>,
  next: ReadonlyMap<number, Fields>,
) {
  for (const [key, { _id }] of before)
    if (!next.has(key)) await ctx.tenantDb.delete(table, _id);
  for (const [key, fields] of next) {
    const row = before.get(key) as (Fields & { _id: string }) | undefined;
    if (row === undefined) await ctx.tenantDb.insert(table, defined(fields));
    else if (
      Object.entries(fields).some(
        ([name, value]) => sorted(row[name]) !== sorted(value),
      )
    )
      await ctx.tenantDb.patch(table, row._id, fields);
  }
}
const byLine = <Row extends { readonly line: number }>(rows: readonly Row[]) =>
  new Map(rows.map((row) => [row.line, row]));
const byNo = <Row extends { readonly no: number }>(rows: readonly Row[]) =>
  new Map(rows.map((row) => [row.no, row]));

/** Questions that come up, change or go away, and the answers given now. */
async function writeQuestions(
  ctx: TenantFunctionContext,
  order: Pick<Order, "_id" | "revision" | "answers">,
  { compared, rows, given }: Judged,
  { now, actor }: Pick<OrderChange, "now" | "actor">,
  /** These go to their role at once. */
  askNow: ReadonlySet<string>,
  /** Taken back by somebody who answers it anew themselves. */
  reopenTo: "NEW" | "ASKED",
) {
  const by = { byUserId: actor, at: now };
  const stands: Pick<QuestionRow, "kind" | "state">[] = [];
  const known = new Map(rows.map((row) => [row.key, row]));
  for (const row of rows)
    if (!compared.questions.some(({ key }) => key === row.key))
      await ctx.tenantDb.delete("salesOrderQuestions", row._id);
  for (const question of compared.questions) {
    const row = known.get(question.key);
    const facts = questionFields(question);
    const same = row?.basis === question.basis;
    const answer = given.get(question.key);
    if (row && same && answer === undefined && !askNow.has(question.key)) {
      stands.push(row);
      continue;
    }
    const itself = asksItself(question.kind);
    // Who was asked is still asked when only the numbers changed. One that
    // asks itself is asked anew, by who changed them.
    const waits =
      row?.state === "ASKED" && row.kind === question.kind && !itself;
    const state =
      same && answer
        ? ("ANSWERED" as const)
        : same && answer === null && !itself
          ? reopenTo
          : same && row.state === "ANSWERED" && answer !== null
            ? row.state
            : waits || itself || askNow.has(question.key)
              ? ("ASKED" as const)
              : ("NEW" as const);
    const fields = {
      ...facts,
      state,
      asked: state === "ASKED" ? (waits ? row.asked : by) : row?.asked,
      answer:
        state !== "ANSWERED"
          ? undefined
          : answer
            ? ({ ...defined(answer), ...by } as QuestionRow["answer"])
            : row?.answer,
      // Asking alone is not in the way of an answer.
      // Every save advances one of the two counters, including answers that
      // leave the order revision alone. A deleted key cannot reuse a revision.
      revision:
        same && answer === undefined
          ? row.revision
          : order.revision + order.answers + 1,
      updatedByUserId: actor,
    };
    if (row) await ctx.tenantDb.patch("salesOrderQuestions", row._id, fields);
    else
      await ctx.tenantDb.insert("salesOrderQuestions", {
        orderId: order._id,
        ...defined(fields),
      });
    stands.push({ kind: question.kind, state });
  }
  return stands;
}
const questionFields = (question: Question) => ({
  key: question.key,
  kind: question.kind,
  line: question.line,
  basis: question.basis,
  ...factsOf({ ...question, price: question.price && defined(question.price) }),
});

/**
 * Save an order as it was judged, on `before` or as a new version. Answers the
 * parts of the order's own row that follow from it.
 */
export async function writeOrder(
  ctx: TenantFunctionContext,
  {
    order,
    versionId,
    before,
    judged,
    change,
    askNow = new Set(),
    reopenTo = "NEW",
  }: {
    readonly order: Pick<Order, "_id" | "revision" | "answers">;
    readonly versionId: VersionId;
    readonly before: OrderContent | null;
    readonly judged: Judged;
    readonly change: Pick<OrderChange, "now" | "actor">;
    readonly askNow?: ReadonlySet<string>;
    readonly reopenTo?: "NEW" | "ASKED";
  },
) {
  const { drafts, compared, sums, money, asksDays } = judged;
  const owner = { orderId: order._id, versionId };
  await syncRows(
    ctx,
    "salesOrderLines",
    byNo(before?.lines ?? []),
    new Map(
      drafts.map((draft, position) => {
        const make = compared.makes.get(draft.no);
        return [
          draft.no,
          {
            ...owner,
            no: draft.no,
            position,
            kind: draft.kind,
            productId: draft.productId,
            text: draft.text,
            unit: draft.unit,
            quantity: draft.quantity,
            make: make ? defined(make) : undefined,
            whenNeeded: draft.whenNeeded,
          },
        ];
      }),
    ),
  );
  await syncRows(
    ctx,
    "salesOrderDeliveries",
    byNo(before?.deliveries ?? []),
    new Map(
      drafts.flatMap(({ no: line, deliveries }) =>
        deliveries.map((delivery) => [
          delivery.no,
          {
            ...owner,
            line,
            no: delivery.no,
            quantity: delivery.quantity,
            wantedOn: delivery.wantedOn,
            on: compared.days.get(delivery.no),
            place: delivery.place,
            siteId: delivery.siteId,
            fromStock: delivery.fromStock,
          },
        ]),
      ),
    ),
  );
  await syncRows(
    ctx,
    "salesOrderPrices",
    byLine(before?.prices ?? []),
    new Map(
      drafts.map(({ no: line, theirSatang, known, asksPrice }) => {
        const price = compared.prices.get(line);
        const made = price ? compared.made.get(line) : undefined;
        return [
          line,
          {
            ...owner,
            line,
            theirSatang,
            known,
            asksPrice,
            price: price ? defined(price) : undefined,
            by: made?.by,
            madeFor: made?.quantity,
          },
        ];
      }),
    ),
  );
  await syncRows(
    ctx,
    "salesOrderCosts",
    byLine(before?.costs ?? []),
    new Map(
      drafts.flatMap(({ no: line, cost }) =>
        cost ? [[line, { ...owner, line, ...cost }] as const] : [],
      ),
    ),
  );
  await syncRows(
    ctx,
    "salesOrderSums",
    new Map(before ? [[0, before.sums]] : []),
    new Map([
      [
        0,
        {
          ...owner,
          said: sums.said,
          quoted: sums.quoted,
          discount: compared.discount,
          discountWas: sums.discountWas,
          terms: sums.terms,
          depositBps: compared.depositBps,
          money,
        },
      ],
    ]),
  );
  const questions = await writeQuestions(
    ctx,
    order,
    judged,
    change,
    askNow,
    reopenTo,
  );
  const counts = new Map<OrderStep, number>();
  for (const { kind, state } of questions) {
    if (state === "ANSWERED") continue;
    const step = state === "NEW" ? "CONTACT" : QUESTIONS[kind].step;
    counts.set(step, (counts.get(step) ?? 0) + 1);
  }
  return {
    waitsFor: orderWaitsFor(questions),
    row: {
      asksDays,
      items: drafts.slice(0, MAX_ITEMS).map(({ text, unit, quantity }) => ({
        text: shortText(text),
        unit,
        quantity,
      })),
      moreItems: Math.max(0, drafts.length - MAX_ITEMS),
      open: [...counts].map(([step, count]) => ({ step, count })),
      asksLowPrice:
        compared.open.some(({ key }) => key === LOW_PRICE_KEY) || undefined,
    },
  };
}

/** The same with the order's own row; `patch` is what else changes of it. */
export async function saveJudged(
  ctx: TenantFunctionContext,
  order: Order,
  {
    patch,
    counts = "revision",
    savedBy,
    ...write
  }: Omit<Parameters<typeof writeOrder>[1], "order"> & {
    readonly patch?: OrderPatch;
    readonly counts?: "revision" | "answers";
    /** Whose change others read it as, when that is somebody else. */
    readonly savedBy?: Id<"users"> | undefined;
  },
) {
  const { now, actor } = write.change;
  const { row, waitsFor } = await writeOrder(ctx, {
    order,
    ...write,
  });
  return saveOrder(
    ctx,
    order,
    { now, actor: savedBy ?? actor },
    { ...patch, ...row },
    { counts, waitsFor },
  );
}

/* ---------- versions ---------- */

export const insertVersion = async (
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
  no: number,
  now: number,
) =>
  (await ctx.tenantDb.insert("salesOrderVersions", {
    orderId,
    no,
    createdAt: now,
  })) as VersionId;

/** The next number of a version: one that was given up keeps its own. */
export async function newVersion(
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
  { now }: Pick<OrderChange, "now">,
) {
  const [last] = await ctx.tenantDb
    .byIndex<OrderVersion>("salesOrderVersions", "by_orgId_orderId_no", [
      { field: "orderId", value: orderId },
    ])
    .take(1, "desc");
  const versionNo = (last?.no ?? 0) + 1;
  return {
    versionId: await insertVersion(ctx, orderId, versionNo, now),
    versionNo,
  };
}

/** A version as it goes to the customer. It never changes after this. */
export async function confirmVersion(
  ctx: TenantFunctionContext,
  { customerId }: Pick<Order, "customerId">,
  versionId: VersionId,
  { now, actor }: Pick<OrderChange, "now" | "actor">,
  {
    way,
    pays,
  }: Pick<NonNullable<OrderVersion["confirmed"]>, "way"> & {
    readonly pays: OrderVersion["pays"] | undefined;
  },
) {
  const [parties, sentBy] = await Promise.all([
    paperParties(ctx, customerId),
    nameOnPaper(ctx, actor),
  ]);
  await ctx.tenantDb.patch("salesOrderVersions", versionId, {
    confirmed: { way, byUserId: actor, at: now },
    paper: {
      ...parties,
      files: [],
      date: todayOf(ctx, now),
      ...(sentBy ? { sentBy } : {}),
    },
    pays,
  });
}
