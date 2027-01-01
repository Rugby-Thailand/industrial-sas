/**
 * The rows of a change of a running order: the questions of the agreed version
 * step aside while the change asks its own, and come back when it is given up.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import {
  readOrderContent,
  readOldQuestions,
  readQuestions,
  OLD,
  type OrderContent,
  type OrderDraft,
  type QuestionRow,
} from "./ordersContent";
import { madeFor } from "./ordersPrices";
import type { Order, OrderChange } from "./ordersShared";
import { defined } from "./common";

/** An answer about how an item is made is still true in a change. */
const staysTrue = ({ kind }: QuestionRow) => kind === "MAKE";
/** One about a later delivery is of the order that runs, changed or not. */
const ofVersion = ({ kind }: QuestionRow) => kind !== "SEND";
/** What a change starts with: the questions that are answered already. */
export const questionsKept = async (
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
) => (await readQuestions(ctx, orderId)).filter(staysTrue);

export async function setQuestionsAside(
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
) {
  for (const row of (await readQuestions(ctx, orderId)).filter(ofVersion)) {
    const key = `${OLD}${row.key}`;
    if (staysTrue(row)) {
      const { _id, _creationTime, orgId: _orgId, ...fields } = row;
      await ctx.tenantDb.insert("salesOrderQuestions", { ...fields, key });
    } else await ctx.tenantDb.patch("salesOrderQuestions", row._id, { key });
  }
}

/** The change is over: its questions stay, or those from before come back. */
export async function endQuestions(
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
  stays: "CHANGE" | "BEFORE",
) {
  const [own, old] = await Promise.all([
    readQuestions(ctx, orderId),
    readOldQuestions(ctx, orderId),
  ]);
  for (const { _id } of stays === "CHANGE" ? old : own.filter(ofVersion))
    await ctx.tenantDb.delete("salesOrderQuestions", _id);
  if (stays === "BEFORE")
    for (const { _id, key } of old)
      await ctx.tenantDb.patch("salesOrderQuestions", _id, {
        key: key.slice(OLD.length),
      });
}

/**
 * The agreed version as a change starts from it: every price is one we said,
 * and every day the one it has now. What they wrote first was settled then.
 */
export const agreedDrafts = (
  { number }: Pick<Order, "number">,
  { drafts, prices, deliveries }: OrderContent,
) =>
  drafts.map((draft) => {
    const row = prices.find(({ line }) => line === draft.no);
    return {
      ...draft,
      theirSatang: undefined,
      asksPrice: false,
      known:
        row?.price &&
        defined({
          ...madeFor(draft.quantity, { ...row, price: row.price }),
          from: { kind: "ORDER" as const, number },
          quoted: true,
          ask: false,
          agreed: true as const,
        }),
      deliveries: draft.deliveries.map((delivery) => ({
        ...delivery,
        wantedOn: deliveries.find(({ no }) => no === delivery.no)?.on,
      })),
    };
  });

/** The agreed version of an order that is changed. */
export const readAgreed = (
  ctx: TenantFunctionContext,
  running: Pick<Order, "versionId">,
) => {
  if (running.versionId === undefined)
    throw new Error("A running order has no agreed version");
  return readOrderContent(ctx, running.versionId);
};

/** The next number of a version: one that was given up keeps its own. */
export async function newVersion(
  ctx: TenantFunctionContext,
  orderId: Id<"salesOrders">,
  { now }: Pick<OrderChange, "now">,
) {
  const [last] = await ctx.tenantDb
    .byIndex<Doc<"salesOrderVersions">>(
      "salesOrderVersions",
      "by_orgId_orderId_no",
      [{ field: "orderId", value: orderId }],
    )
    .take(1, "desc");
  const versionNo = (last?.no ?? 0) + 1;
  const versionId = (await ctx.tenantDb.insert("salesOrderVersions", {
    orderId,
    no: versionNo,
    createdAt: now,
  })) as Id<"salesOrderVersions">;
  return { versionId, versionNo };
}

/**
 * A change may take back what it left out: the items and deliveries of the
 * agreed version keep their numbers. These are only looked up by number.
 */
export const withNumbersOf = (
  drafts: readonly OrderDraft[],
  agreed: readonly OrderDraft[],
): OrderDraft[] => [
  ...drafts.map((draft) => {
    const was = agreed.find(({ no }) => no === draft.no);
    const own = new Set(draft.deliveries.map(({ no }) => no));
    return {
      ...draft,
      deliveries: [
        ...draft.deliveries,
        ...(was?.deliveries.filter(({ no }) => !own.has(no)) ?? []),
      ],
    };
  }),
  // Their price is looked up again.
  ...agreed
    .filter(({ no }) => !drafts.some((draft) => draft.no === no))
    .map((draft) => ({ ...draft, known: undefined })),
];
