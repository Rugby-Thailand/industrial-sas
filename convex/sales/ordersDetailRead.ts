/**
 * Builds one order in full (`ordersDetail.ts`) from what this person may see.
 * The part with the money, which is only read for who may see a price, is in
 * `ordersOffer.ts`. For the Planner no price is taken out of an answer: its
 * table is not read at all. Registers no functions.
 */

import type { Doc } from "../_generated/dataModel";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { partsOf } from "../model/sales/deliveries";
import {
  amountOf,
  choicesFor,
  differsOf,
  mayDoOrder,
  ORDER_ACTION_NAMES,
  openSeen,
  orderSeen,
  questionSeen,
  QUESTIONS,
  quantityOf,
  type OrderAction,
  type OrderRights,
} from "../model/sales/orders";
import { defined } from "./common";
import { customersOf, namesOf, present } from "./lists";
import {
  factsOf,
  readGoods,
  readOldQuestions,
  readQuestions,
  type QuestionRow,
} from "./ordersContent";
import { mayBegin, readDeposit, type Deposit } from "./ordersDepositRows";
import { changeOf } from "./ordersDetail";
import { madeLowPrice } from "./ordersLowPrice";
import { offerOf } from "./ordersOffer";
import { paysBefore } from "./ordersPays";
import {
  atWork,
  orderRightsOf,
  type Order,
  type OrderVersion,
} from "./ordersShared";
import { readJobs } from "./ordersWork";

const MAX_VERSIONS = 50;

type ById = (stamp: {
  readonly byUserId: string;
  readonly at: number;
}) => Promise<{ by: string; at: number }>;

/** What goes on with an order that runs, whatever is changed of it. */
const ALSO_CHANGED: ReadonlySet<OrderAction> = new Set(["deposit", "sendSome"]);

/** What this person may do now. What `mayDoOrder` cannot know is the deposit. */
function actionsOf(order: Order, rights: OrderRights, deposit: Deposit | null) {
  const changing = order.running !== undefined;
  // What runs while it is changed: everything else is on the change.
  const isLeftAlone = order.change !== undefined && !changing;
  const waitsForYes = deposit?.ask !== undefined && !deposit.ask.answer;
  const depositLets: { readonly [Action in OrderAction]?: boolean } = {
    startAnyway: order.status !== "DEPOSIT" || deposit?.mayStart === true,
    deposit: deposit !== null && deposit.dueSatang > 0,
    askLess: deposit?.needsYes === true && !waitsForYes && !deposit.mayStart,
    answerLess: waitsForYes,
  };
  return ORDER_ACTION_NAMES.filter(
    (action) =>
      mayDoOrder(action, { ...order, changing }, rights) &&
      (!isLeftAlone || ALSO_CHANGED.has(action)) &&
      depositLets[action] !== false,
  );
}

/**
 * The questions of the version that is looked at. One about a later delivery
 * is of the order that runs, also while it is changed.
 */
async function questionsOf(ctx: TenantFunctionContext, order: Order) {
  const own = await readQuestions(ctx, order._id);
  if (order.running) return own.filter(({ kind }) => kind !== "SEND");
  return order.change
    ? [
        ...(await readOldQuestions(ctx, order._id)),
        ...own.filter(({ kind }) => kind === "SEND"),
      ]
    : own;
}
async function questionShown(
  question: QuestionRow,
  rights: OrderRights,
  by: ById,
  {
    checking,
    own,
  }: {
    readonly checking: boolean;
    /** They made the price that is low. */
    readonly own: boolean;
  },
) {
  const { step } = QUESTIONS[question.kind];
  const { asked, answer } = question;
  return defined({
    key: question.key,
    revision: question.revision,
    kind: question.kind,
    step,
    line: question.line,
    ...factsOf(question),
    state: question.state,
    asked: asked && (await by(asked)),
    answer: answer && { ...withoutStamp(answer), ...(await by(answer)) },
    choices:
      checking || question.kind === "SEND" ? choicesFor(question, rights) : [],
    mayReopen:
      checking &&
      question.state === "ANSWERED" &&
      (rights.has("CONTACT") || rights.has(step)),
    own: own ? (true as const) : undefined,
  });
}
const withoutStamp = <T extends { byUserId: string; at: number }>({
  byUserId: _byUserId,
  at: _at,
  ...rest
}: T) => rest;

function lineShown(
  line: Doc<"salesOrderLines">,
  deliveries: readonly Doc<"salesOrderDeliveries">[],
) {
  const later = deliveries.reduce(
    (rest, { quantity }) => rest - amountOf(quantity),
    amountOf(line.quantity),
  );
  return defined({
    no: line.no,
    kind: line.kind,
    productId: line.productId,
    text: line.text,
    unit: line.unit,
    quantity: line.quantity,
    make: line.make,
    whenNeeded: line.whenNeeded,
    deliveries: deliveries.map(
      ({ no, quantity, wantedOn, on, place, siteId, fromStock }) =>
        defined({ no, quantity, wantedOn, on, place, siteId, fromStock }),
    ),
    later: later > 0 ? quantityOf(later) : undefined,
  });
}

async function jobsShown(
  ctx: TenantFunctionContext,
  links: readonly Doc<"salesOrderJobs">[],
) {
  const jobs = await Promise.all(
    links
      .filter(({ over }) => !over)
      .map(async ({ line, jobId, warehouseId, send }) => {
        const job = await ctx.tenantDb.get<Doc<"stockPackJobs">>(
          "stockPackJobs",
          jobId,
        );
        return job === null
          ? null
          : defined({
              send,
              jobId,
              warehouseId,
              number: job.number,
              line,
              pieces: job.ordered,
              perPallet: job.perPallet,
              deliveryOn: job.deliveryOn ?? null,
              status: job.status,
            });
      }),
  );
  return jobs.filter(present);
}

async function depositShown({ ask, rows, ...deposit }: Deposit, by: ById) {
  return defined({
    dueSatang: deposit.dueSatang,
    cameSatang: deposit.cameSatang,
    complete: deposit.complete,
    needsYes: deposit.needsYes,
    mayStart: deposit.mayStart,
    ask:
      ask &&
      defined({
        reason: ask.reason,
        ...(await by(ask)),
        answer:
          ask.answer &&
          defined({
            yes: ask.answer.yes,
            words: ask.answer.words,
            ...(await by(ask.answer)),
          }),
      }),
    came: await Promise.all(
      rows.map(async (row) =>
        defined({
          depositId: row._id,
          amountSatang: row.amountSatang,
          on: row.on,
          way: row.way,
          note: row.note,
          ...(await by(row)),
          takenBack: row.takenBack && (await by(row.takenBack)),
        }),
      ),
    ),
  });
}

/** `null` when it is not this person's to open, or has no such version. */
export async function readDetail(
  ctx: TenantFunctionContext,
  saved: Order,
  versionNo: number | undefined,
) {
  const rights = await orderRightsOf(ctx);
  const sees = orderSeen(rights);
  if (sees === null) return null;
  const order =
    saved.change && saved.change.versionNo === versionNo
      ? atWork(saved)
      : saved;
  const versions = await ctx.tenantDb
    .byIndex<OrderVersion>("salesOrderVersions", "by_orgId_orderId_no", [
      { field: "orderId", value: order._id },
    ])
    .take(MAX_VERSIONS, "desc");
  const version = versions.find(
    ({ no }) => no === (versionNo ?? order.versionNo),
  );
  if (version === undefined) return null;
  // An older version is only to look at.
  const isNewest = version._id === order.versionId;
  const checking = isNewest && order.status === "CHECK";
  const nameOf = namesOf(ctx);
  const by: ById = async ({ byUserId, at }) => ({
    by: await nameOf(byUserId),
    at,
  });

  const { lines, deliveries } = await readGoods(ctx, version._id);
  const [customerNow, contact, questions, jobs, money] = await Promise.all([
    customersOf(ctx)(order.customerId),
    nameOf(order.contactUserId),
    isNewest ? questionsOf(ctx, order) : [],
    readJobs(ctx, order._id),
    sees.money
      ? offerOf(ctx, order, version, lines, sees.profit, nameOf)
      : null,
  ]);
  const deposit =
    money && isNewest ? await readDeposit(ctx, order._id, money.sums) : null;
  const ofLine = (no: number) => deliveries.filter(({ line }) => line === no);
  const differs = differsOf(
    lines.map(({ no, quantity }) => {
      const price = money?.prices.find(({ line }) => line === no);
      return {
        no,
        amount: amountOf(quantity),
        theirSatang: price?.theirSatang,
        price: price?.price,
        deliveries: ofLine(no),
      };
    }),
  );
  const parts = partsOf(
    lines.map(({ no, kind, quantity }) => ({
      kind,
      amount: amountOf(quantity),
      deliveries: ofLine(no).map((one) => ({
        amount: amountOf(one.quantity),
        on: one.on,
      })),
    })),
  );
  const paysSuggested =
    checking && sees.money && parts > 1
      ? (order.pays ?? (await paysBefore(ctx, order)))
      : undefined;

  return defined({
    orderId: order._id,
    number: order.number,
    status: order.status,
    change: changeOf(order, sees),
    closed: order.closed,
    revision: order.revision,
    answers: order.answers,
    updatedAt: order.updatedAt,
    customer: customerNow,
    quotation:
      order.quotation &&
      defined({
        quotationId: order.quotation.quotationId,
        number: order.quotation.number,
        deliveryOn: order.quotation.deliveryOn,
      }),
    poNumber: order.poNumber,
    cameBy: order.cameBy,
    asksDays: order.asksDays,
    agreement: order.agreement,
    agreedBy: order.agreedBy,
    contact,
    actions: isNewest ? actionsOf(order, rights, deposit) : [],
    open: isNewest ? openSeen(order, sees) : [],
    versions: await Promise.all(
      versions.map(async ({ no, confirmed, givenUp }) =>
        defined({
          givenUp: givenUp && (await by(givenUp)),
          versionNo: no,
          confirmed: confirmed && {
            way: confirmed.way,
            ...(await by(confirmed)),
          },
        }),
      ),
    ),
    versionNo: version.no,
    lines: lines.map((line) => lineShown(line, ofLine(line.no))),
    questions: await Promise.all(
      questions
        .filter(({ kind }) => questionSeen(kind, sees))
        .map((question) =>
          questionShown(question, rights, by, {
            checking,
            own:
              question.kind === "LOW_PRICE" &&
              madeLowPrice(
                questions,
                money?.prices ?? [],
                question,
                ctx.tenant.actor._id,
              ),
          }),
        ),
    ),
    differs: sees.money ? differs : { days: differs.days },
    jobs: await jobsShown(ctx, jobs),
    offer: money
      ? defined({ ...money.offer, pays: version.pays, paysSuggested })
      : undefined,
    deposit:
      deposit && (deposit.dueSatang > 0 || deposit.rows.length > 0)
        ? await depositShown(deposit, by)
        : undefined,
    depositFirst:
      money &&
      deposit &&
      (order.status === "CHECK" || order.status === "SENT") &&
      !mayBegin(order, deposit, money.sums)
        ? (true as const)
        : undefined,
    costs: money?.costs,
    profit: money?.profit,
  });
}
