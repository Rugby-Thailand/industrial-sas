/**
 * Everything the order screens read. Each answer is built from what this
 * person may see (`orderSeen` in `model/sales/orders.ts`). For the Planner no
 * price is taken out of an answer: its table is not read at all.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { canAccessWarehouse } from "../customers";
import { memoizeLookup } from "../lib/tenantContextLookups";
import {
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ORDER_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import { normalizeCustomerName } from "../model/customers/customers";
import { isIsoDate } from "../model/hr/calendar";
import { partsOf } from "../model/sales/deliveries";
import {
  amountOf,
  choicesFor,
  differsOf,
  mayDoOrder,
  ORDER_ACTION_NAMES,
  ORDER_LIMITS as LIMITS,
  ORDER_STEP_PERMISSION,
  ORDER_STEPS,
  orderEventSeen,
  orderSeen,
  paysEach,
  QUESTIONS,
  quantityOf,
  type OrderRights,
  type OrderStep,
} from "../model/sales/orders";
import { productForJob } from "../stock";
import { readGoods, readQuestions } from "./ordersContent";
import { offerOf } from "./ordersOffer";
import { poKeyOf } from "./orders";
import { stepHolders } from "./people";
import { soldBefore } from "./ordersPrices";
import {
  loadOrder,
  orderRightsOf,
  type Order,
  type OrderVersion,
} from "./ordersShared";
import {
  agreement,
  answerValues,
  choice,
  knownPrice,
  make,
  orderAction,
  orderCameBy,
  orderEventKind,
  orderGroup,
  orderStatus,
  orderStep,
  pays,
  priceFields,
  priceFrom,
  questionFacts,
  questionKind,
  questionState,
  summaryItem,
} from "./ordersValidators";
import { paysBefore } from "./ordersPays";
import { readJobs } from "./ordersWork";
import { defined } from "./shared";
import {
  costFields,
  lineFields,
  moneyFields,
  paperFields,
  profitFields,
  quantityFields,
  sentWay,
  termsFields,
  wholeDiscount,
} from "./validators";

const anyOrder = {
  anyPermissionCodes: ORDER_PERMISSION_CODES,
  target: { table: "salesOrders" },
} as const;

/** Rows of what waits; past this the screen says there are more. */
const MAX_WAITING = 50;
const MAX_PAGE = 50;
/** Counted for a badge, which then reads "99+". */
const MAX_COUNTED = 99;
const MAX_FOUND = 20;
const MAX_FOUND_CUSTOMERS = 5;
const MAX_VERSIONS = 50;
const MAX_WAREHOUSES = 20;
const MAX_PRODUCTS = 100;

const present = <T>(value: T | null): value is T => value !== null;
const namesOf = (ctx: TenantFunctionContext) =>
  memoizeLookup(
    async (userId: string) => (await ctx.members.displayName(userId)) ?? "—",
  );

/* ---------- lists ---------- */

const customer = v.object({
  customerId: v.id("customers"),
  name: v.string(),
});
const waits = v.array(v.object({ step: orderStep, count: v.number() }));
const row = v.object({
  orderId: v.id("salesOrders"),
  number: v.string(),
  status: orderStatus,
  versionNo: v.number(),
  updatedAt: v.number(),
  customer,
  poNumber: v.optional(v.string()),
  /** The number of the quotation it came from. */
  quotation: v.optional(v.string()),
  items: v.array(summaryItem),
  moreItems: v.number(),
  /**
   * The open questions, by who has them. Empty in `CHECK`: it can be confirmed.
   * In `RUNNING`: days for the Planner, and for `CONTACT` items that are ready
   * and wait so long that somebody asks the customer.
   */
  open: waits,
  /** `RUNNING`, and all that is left waits until the customer needs it. */
  onlyWaits: v.optional(v.literal(true)),
  agreement: v.optional(agreement),
  /** Only for who may see a price. */
  totalSatang: v.optional(v.number()),
});

function rowReader(ctx: TenantFunctionContext, rights: OrderRights) {
  const customerOf = memoizeLookup((id: Id<"customers">) =>
    ctx.tenantDb.get<Doc<"customers">>("customers", id),
  );
  const money = orderSeen(rights)?.money;
  return async (order: Order) =>
    defined({
      orderId: order._id,
      number: order.number,
      status: order.status,
      versionNo: order.versionNo,
      updatedAt: order.updatedAt,
      customer: {
        customerId: order.customerId,
        name: (await customerOf(order.customerId))?.name ?? "—",
      },
      poNumber: order.poNumber,
      quotation: order.quotation?.number,
      items: order.items,
      moreItems: order.moreItems,
      open: order.open,
      onlyWaits: order.onlyWaits,
      agreement: order.agreement,
      totalSatang:
        money && order.versionId
          ? (
              await ctx.tenantDb
                .byIndex<Doc<"salesOrderSums">>(
                  "salesOrderSums",
                  "by_orgId_versionId",
                  [{ field: "versionId", value: order.versionId }],
                )
                .unique()
            )?.money.totalSatang
          : undefined,
    });
}

/** Who has something to do on it; the same as its `salesOrderWaits`. */
const stepsOf = ({ status, open }: Order): OrderStep[] =>
  status === "CHECK" && open.length === 0
    ? ["CONTACT"]
    : open.map(({ step }) => step);

const waitingFor = (ctx: TenantFunctionContext, step: OrderStep) =>
  ctx.tenantDb.byIndex<Doc<"salesOrderWaits">>(
    "salesOrderWaits",
    "by_orgId_step_since",
    [{ field: "step", value: step }],
  );

/** Each order once, by its longest wait, for all steps of this person. */
async function waitsOf(
  ctx: TenantFunctionContext,
  rights: OrderRights,
  most: number,
) {
  const found = await Promise.all(
    [...rights].map((step) => waitingFor(ctx, step).upTo(most)),
  );
  const since = new Map<Id<"salesOrders">, number>();
  for (const one of found.flatMap(({ rows }) => rows))
    since.set(
      one.orderId,
      Math.min(since.get(one.orderId) ?? one.since, one.since),
    );
  const all = [...since].sort(([, a], [, b]) => a - b);
  return {
    waits: all.slice(0, most),
    more: all.length > most || found.some(({ truncated }) => truncated),
  };
}

/** What waits for this person, the longest wait first. */
export const waiting = queryWithOrg({
  ...anyOrder,
  args: {},
  returns: v.object({
    orders: v.array(v.object({ ...row.fields, waitsSince: v.number() })),
    more: v.boolean(),
  }),
  handler: async (ctx) => {
    const rights = await orderRightsOf(ctx);
    const read = rowReader(ctx, rights);
    const found = await waitsOf(ctx, rights, MAX_WAITING);
    const orders = await Promise.all(
      found.waits.map(async ([orderId, waitsSince]) => {
        const order = await loadOrder(ctx, orderId);
        return order && { ...(await read(order)), waitsSince };
      }),
    );
    return { orders: orders.filter(present), more: found.more };
  },
});

/** How many wait for this person, for Home. */
export const waitingCount = queryWithOrg({
  ...anyOrder,
  args: {},
  returns: v.object({ count: v.number(), more: v.boolean() }),
  handler: async (ctx) => {
    const { waits: found, more } = await waitsOf(
      ctx,
      await orderRightsOf(ctx),
      MAX_COUNTED,
    );
    return { count: found.length, more };
  },
});

/**
 * The rest, the newest change first. A page may hold fewer rows than asked
 * for, because what waits for this person is in `waiting`.
 */
export const list = queryWithOrg({
  ...anyOrder,
  args: {
    group: orderGroup,
    pageSize: v.number(),
    cursor: v.optional(v.string()),
    /** With `RUNNING`: only those with `onlyWaits`, or only the others. */
    onlyWaits: v.optional(v.boolean()),
  },
  returns: v.object({
    orders: v.array(row),
    /** Missing on the last page. */
    cursor: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const rights = await orderRightsOf(ctx);
    const found = await ctx.tenantDb
      .byIndex<Order>(
        "salesOrders",
        args.onlyWaits === undefined
          ? "by_orgId_group_updatedAt"
          : "by_orgId_group_onlyWaits_updatedAt",
        [
          { field: "group", value: args.group },
          ...(args.onlyWaits === undefined
            ? []
            : [
                args.onlyWaits
                  ? { field: "onlyWaits", value: true }
                  : ({
                      field: "onlyWaits",
                      value: undefined,
                      missing: true,
                    } as const),
              ]),
        ],
      )
      .page({
        limit: Math.min(Math.max(1, Math.trunc(args.pageSize)), MAX_PAGE),
        ...(args.cursor === undefined ? {} : { cursor: args.cursor }),
        order: "desc",
      });
    return {
      orders: await Promise.all(
        found.page
          .filter((order) => !stepsOf(order).some((step) => rights.has(step)))
          .map(rowReader(ctx, rights)),
      ),
      ...(found.isDone ? {} : { cursor: found.continueCursor }),
    };
  },
});

/** By the start of our number, of theirs, or of the customer's name. */
export const find = queryWithOrg({
  ...anyOrder,
  args: { text: v.string() },
  returns: v.array(row),
  handler: async (ctx, { text }) => {
    const typed = text.normalize("NFKC").trim();
    if (typed === "" || typed.length > 100) return [];
    const { tenantDb } = ctx;
    const startsWith = (field: string, value: string) => ({
      field,
      lower: { value, inclusive: true },
      upper: { value: `${value}\uffff`, inclusive: false },
    });
    // "388" finds SO-0388 too.
    const digits = /^\d+$/.test(typed) ? `SO-${typed.padStart(4, "0")}` : null;
    const [byNumber, byTheirs, customers] = await Promise.all([
      tenantDb
        .byIndex<Order>(
          "salesOrders",
          "by_orgId_number",
          [],
          startsWith("number", digits ?? typed.toUpperCase()),
        )
        .take(MAX_FOUND),
      tenantDb
        .byIndex<Order>(
          "salesOrders",
          "by_orgId_poKey",
          [],
          startsWith("poKey", poKeyOf(typed)),
        )
        .take(MAX_FOUND),
      tenantDb
        .byIndex<Doc<"customers">>(
          "customers",
          "by_orgId_normalizedName",
          [],
          startsWith("normalizedName", normalizeCustomerName(typed)),
        )
        .take(MAX_FOUND_CUSTOMERS),
    ]);
    const byCustomer = await Promise.all(
      customers.map(({ _id }) =>
        tenantDb
          .byIndex<Order>("salesOrders", "by_orgId_customerId_updatedAt", [
            { field: "customerId", value: _id },
          ])
          .take(MAX_FOUND, "desc"),
      ),
    );
    const found = new Map(
      [...byNumber, ...byTheirs, ...byCustomer.flat()].map((one) => [
        one._id,
        one,
      ]),
    );
    return await Promise.all(
      [...found.values()]
        .slice(0, MAX_FOUND)
        .map(rowReader(ctx, await orderRightsOf(ctx))),
    );
  },
});

/* ---------- one order ---------- */

const stamp = { by: v.string(), at: v.number() };
const detail = v.object({
  orderId: v.id("salesOrders"),
  number: v.string(),
  status: orderStatus,
  /** Send it back as `expectedRevision`. */
  revision: v.number(),
  /** Send it back as `expectedAnswers` to confirm. */
  answers: v.number(),
  updatedAt: v.number(),
  customer,
  quotation: v.optional(
    v.object({
      quotationId: v.id("salesQuotations"),
      number: v.string(),
      deliveryOn: v.optional(v.string()),
    }),
  ),
  poNumber: v.optional(v.string()),
  cameBy: v.optional(orderCameBy),
  /** The Planner was asked about all days. */
  asksDays: v.boolean(),
  agreement: v.optional(agreement),
  agreedBy: v.optional(v.string()),
  /** The Customer contact of this order. */
  contact: v.string(),
  /** What this person may do with the order now. */
  actions: v.array(orderAction),
  /** The newest first. */
  versions: v.array(
    v.object({
      versionNo: v.number(),
      confirmed: v.optional(v.object({ way: sentWay, ...stamp })),
    }),
  ),
  /** The version the rest of the answer is about. */
  versionNo: v.number(),
  lines: v.array(
    v.object({
      no: v.number(),
      ...lineFields,
      quantity: v.object(quantityFields),
      /** Missing: no job is made of it, or not yet. */
      make: v.optional(make),
      deliveries: v.array(
        v.object({
          no: v.number(),
          quantity: v.object(quantityFields),
          /** The day they wrote, and the day it has now. */
          wantedOn: v.optional(v.string()),
          on: v.optional(v.string()),
          place: v.optional(v.string()),
          siteId: v.optional(v.id("customerSites")),
          /** So many come from stock; the rest is made. */
          fromStock: v.optional(v.object(quantityFields)),
        }),
      ),
      /** What has no day is only made when the customer needs it. */
      whenNeeded: v.optional(v.literal(true)),
      /** What no delivery has: the customer says later. */
      later: v.optional(v.object(quantityFields)),
    }),
  ),
  /** Only of the newest version, and only those this person may know of. */
  questions: v.array(
    v.object({
      key: v.string(),
      /** Send it back as `expectedRevision` with the answer. */
      revision: v.number(),
      kind: questionKind,
      /** Whose question it is. */
      step: orderStep,
      line: v.optional(v.number()),
      ...questionFacts,
      state: questionState,
      asked: v.optional(v.object(stamp)),
      answer: v.optional(v.object({ ...answerValues, ...stamp })),
      /** What this person may answer now. */
      choices: v.array(choice),
      mayReopen: v.boolean(),
    }),
  ),
  /** What we send and they wrote otherwise. They have to agree to it. */
  differs: v.object({
    /** Only for who may see a price. */
    prices: v.optional(
      v.array(
        v.object({
          line: v.number(),
          theirSatang: v.number(),
          ourSatang: v.number(),
        }),
      ),
    ),
    days: v.array(
      v.object({
        line: v.number(),
        delivery: v.number(),
        theirs: v.string(),
        ours: v.string(),
      }),
    ),
  }),
  jobs: v.array(
    v.object({
      jobId: v.id("stockPackJobs"),
      warehouseId: v.id("warehouses"),
      number: v.string(),
      line: v.number(),
      pieces: v.number(),
      perPallet: v.number(),
      deliveryOn: v.union(v.string(), v.null()),
      /** It is of a delivery that came later, see `ordersFollow.get`. */
      send: v.optional(v.number()),
      status: v.union(v.literal("OPEN"), v.literal("CLOSED")),
    }),
  ),
  /** Not for the Planner. */
  offer: v.optional(
    v.object({
      /** In the order of `lines`. */
      lines: v.array(
        v.object({
          line: v.number(),
          theirSatang: v.optional(v.number()),
          known: v.optional(knownPrice),
          asksPrice: v.boolean(),
          /** Missing until somebody says a price; it counts as 0. */
          price: v.optional(v.object(priceFields)),
          paysSatang: v.optional(v.number()),
          netSatang: v.number(),
        }),
      ),
      /** What they wrote or said. */
      said: v.optional(v.string()),
      discount: v.optional(wholeDiscount),
      terms: v.object(termsFields),
      /** When they pay. Missing: it goes in one part, or is not confirmed. */
      pays: v.optional(pays),
      /** To confirm an order in more than one part: what they had last time. */
      paysSuggested: v.optional(pays),
      money: v.object(moneyFields),
      paper: v.object(paperFields),
      files: v.array(
        v.object({
          documentId: v.id("customerDocuments"),
          title: v.string(),
          mimeType: v.string(),
          size: v.number(),
          ...stamp,
        }),
      ),
    }),
  ),
  /** For the Price setter and the Price approver. */
  costs: v.optional(
    v.array(
      v.object({
        line: v.number(),
        eachE4: v.union(v.number(), v.null()),
        extras: costFields.extras,
      }),
    ),
  ),
  profit: v.optional(v.object(profitFields)),
});

/** One order, by default its newest version. */
export const get = queryWithOrg({
  ...anyOrder,
  args: { orderId: v.string(), versionNo: v.optional(v.number()) },
  returns: v.union(v.null(), detail),
  handler: async (ctx, args) => {
    const order = await loadOrder(ctx, args.orderId);
    const rights = await orderRightsOf(ctx);
    const sees = orderSeen(rights);
    if (order === null || sees === null) return null;
    const { tenantDb } = ctx;
    const versions = await tenantDb
      .byIndex<OrderVersion>("salesOrderVersions", "by_orgId_orderId_no", [
        { field: "orderId", value: order._id },
      ])
      .take(MAX_VERSIONS, "desc");
    const version = versions.find(
      ({ no }) => no === (args.versionNo ?? order.versionNo),
    );
    if (version === undefined) return null;
    const isNewest = version._id === order.versionId;
    const nameOf = namesOf(ctx);
    const by = async ({ byUserId, at }: { byUserId: string; at: number }) => ({
      by: await nameOf(byUserId),
      at,
    });

    const { lines, deliveries } = await readGoods(ctx, version._id);
    const [who, contact, rows, jobs, money] = await Promise.all([
      tenantDb.get<Doc<"customers">>("customers", order.customerId),
      nameOf(order.contactUserId),
      isNewest ? readQuestions(ctx, order._id) : [],
      readJobs(ctx, order._id),
      sees.money
        ? offerOf(ctx, order, version, lines, sees.profit, nameOf)
        : null,
    ]);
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
    const checking = isNewest && order.status === "CHECK";
    const paysSuggested =
      checking &&
      sees.money &&
      partsOf(
        lines.map(({ no, kind, quantity }) => ({
          kind,
          amount: amountOf(quantity),
          deliveries: ofLine(no).map((one) => ({
            amount: amountOf(one.quantity),
            on: one.on,
          })),
        })),
      ) > 1
        ? (order.pays ?? (await paysBefore(ctx, order)))
        : undefined;

    return defined({
      orderId: order._id,
      number: order.number,
      status: order.status,
      revision: order.revision,
      answers: order.answers,
      updatedAt: order.updatedAt,
      customer: { customerId: order.customerId, name: who?.name ?? "—" },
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
      // An older version is only to look at.
      actions: isNewest
        ? ORDER_ACTION_NAMES.filter((action) =>
            mayDoOrder(action, order, rights),
          )
        : [],
      versions: await Promise.all(
        versions.map(async ({ no, confirmed }) =>
          defined({
            versionNo: no,
            confirmed: confirmed && {
              way: confirmed.way,
              ...(await by(confirmed)),
            },
          }),
        ),
      ),
      versionNo: version.no,
      lines: lines.map((line) => {
        const own = ofLine(line.no);
        const later = own.reduce(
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
          deliveries: own.map(
            ({ no, quantity, wantedOn, on, place, siteId, fromStock }) =>
              defined({ no, quantity, wantedOn, on, place, siteId, fromStock }),
          ),
          later: later > 0 ? quantityOf(later) : undefined,
        });
      }),
      questions: await Promise.all(
        rows
          .filter(({ kind }) => sees.money || !QUESTIONS[kind].money)
          .map(async (question) => {
            const { step } = QUESTIONS[question.kind];
            const { asked, answer } = question;
            return defined({
              key: question.key,
              revision: question.revision,
              kind: question.kind,
              step,
              line: question.line,
              price: question.price,
              discount: question.discount,
              day: question.day,
              reason: question.reason,
              state: question.state,
              asked: asked && (await by(asked)),
              answer: answer && {
                ...withoutStamp(answer),
                ...(await by(answer)),
              },
              send: question.send,
              choices:
                checking || (isNewest && question.kind === "SEND")
                  ? choicesFor(question, rights)
                  : [],
              mayReopen:
                checking &&
                question.state === "ANSWERED" &&
                (rights.has("CONTACT") || rights.has(step)),
            });
          }),
      ),
      differs: sees.money ? differs : { days: differs.days },
      jobs: (
        await Promise.all(
          jobs.map(async ({ line, jobId, warehouseId, send }) => {
            const job = await tenantDb.get<Doc<"stockPackJobs">>(
              "stockPackJobs",
              jobId,
            );
            return (
              job &&
              defined({
                send,
                jobId,
                warehouseId,
                number: job.number,
                line,
                pieces: job.ordered,
                perPallet: job.perPallet,
                deliveryOn: job.deliveryOn ?? null,
                status: job.status,
              })
            );
          }),
        )
      ).filter(present),
      offer: money
        ? defined({ ...money.offer, pays: version.pays, paysSuggested })
        : undefined,
      costs: money?.costs,
      profit: money?.profit,
    });
  },
});
const withoutStamp = <T extends { byUserId: string; at: number }>({
  byUserId: _byUserId,
  at: _at,
  ...rest
}: T) => rest;

/** What happened, the newest first. */
export const history = queryWithOrg({
  ...anyOrder,
  args: { orderId: v.string(), cursor: v.optional(v.string()) },
  returns: v.object({
    events: v.array(
      v.object({
        kind: orderEventKind,
        versionNo: v.number(),
        ...stamp,
        question: v.optional(questionKind),
        /** The role that was asked. */
        step: v.optional(orderStep),
        /** The item it was about. */
        item: v.optional(v.string()),
        answer: v.optional(v.object(answerValues)),
        ...questionFacts,
        jobs: v.optional(v.array(v.string())),
        /** Pieces that came from stock. */
        pieces: v.optional(v.number()),
        /** The boxes stay until this day. */
        until: v.optional(v.string()),
        way: v.optional(sentWay),
        /** Only for who may see a price: somebody's own words may name one. */
        text: v.optional(v.string()),
      }),
    ),
    cursor: v.optional(v.string()),
  }),
  handler: async (ctx, args) => {
    const order = await loadOrder(ctx, args.orderId);
    const sees = orderSeen(await orderRightsOf(ctx));
    if (order === null || sees === null) return { events: [] };
    const found = await ctx.tenantDb
      .byIndex<Doc<"salesOrderEvents">>(
        "salesOrderEvents",
        "by_orgId_orderId_at",
        [{ field: "orderId", value: order._id }],
      )
      .page({
        limit: MAX_PAGE,
        ...(args.cursor === undefined ? {} : { cursor: args.cursor }),
        order: "desc",
      });
    const nameOf = namesOf(ctx);
    const events = await Promise.all(
      found.page.map(async (event) => {
        const seen = orderEventSeen(event, sees);
        if (!seen.line) return null;
        return defined({
          kind: event.kind,
          versionNo: event.versionNo,
          by: await nameOf(event.byUserId),
          at: event.at,
          question: event.question,
          step: event.step,
          item: event.item,
          answer: event.answer,
          price: event.price,
          discount: event.discount,
          day: event.day,
          reason: event.reason,
          send: event.send,
          jobs: event.jobs,
          pieces: event.pieces,
          until: event.until,
          way: event.way,
          text: seen.words ? event.text : undefined,
        });
      }),
    );
    return {
      events: events.filter(present),
      ...(found.isDone ? {} : { cursor: found.continueCursor }),
    };
  },
});

/* ---------- to write one down ---------- */

/**
 * What this customer bought or was offered before, with what they pay for one,
 * the newest first. `today` is the reader's day: a query has no clock.
 */
export const known = queryWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: { table: "salesOrders" },
  args: { customerId: v.id("customers"), today: v.string() },
  returns: v.array(
    v.object({
      ...lineFields,
      quantity: v.object(quantityFields),
      paysSatang: v.number(),
      from: priceFrom,
      /** The price ran out: the Price setter says it again. */
      ask: v.boolean(),
    }),
  ),
  handler: async (ctx, { customerId, today }) => {
    if (!isIsoDate(today)) return [];
    const sold = await soldBefore(ctx, customerId, { today });
    return sold.slice(0, LIMITS.lines).map((item) => {
      const { known: price } = item.priceFor(item.amount);
      return defined({
        kind: item.kind,
        productId: item.productId,
        text: item.text,
        unit: item.unit,
        quantity: quantityOf(item.amount),
        paysSatang: paysEach(price, item.amount),
        from: price.from,
        ask: price.ask,
      });
    });
  },
});

/**
 * The customer's products in the warehouses this person works with, to choose
 * one for an item. It needs no right to see buildings.
 */
export const products = queryWithOrg({
  ...anyOrder,
  args: { customerId: v.id("customers") },
  returns: v.object({
    products: v.array(
      v.object({
        productId: v.id("finishedGoodsProducts"),
        sku: v.string(),
        name: v.string(),
        unit: v.string(),
        /** `null`: the Planner has to say it. */
        perPallet: v.union(v.number(), v.null()),
      }),
    ),
    more: v.boolean(),
  }),
  handler: async (ctx, { customerId }) => {
    const { tenantDb } = ctx;
    const warehouses = await tenantDb
      .byIndex<Doc<"warehouses">>("warehouses", "by_orgId_status_code", [
        { field: "status", value: "ACTIVE" },
      ])
      .upTo(MAX_WAREHOUSES);
    const found = await Promise.all(
      warehouses.rows.map(async ({ _id }) =>
        (await canAccessWarehouse(ctx, _id))
          ? await tenantDb
              .byIndex<Doc<"finishedGoodsProducts">>(
                "finishedGoodsProducts",
                "by_orgId_warehouseId_customerId",
                [
                  { field: "warehouseId", value: _id },
                  { field: "customerId", value: customerId },
                ],
              )
              .upTo(MAX_PRODUCTS)
          : { rows: [], truncated: false },
      ),
    );
    const active = found
      .flatMap(({ rows }) => rows)
      .filter(({ status }) => status === "ACTIVE")
      .sort((a, b) => a.sku.localeCompare(b.sku));
    return {
      products: await Promise.all(
        active.slice(0, MAX_PRODUCTS).map(async ({ _id, sku, name, unit }) => ({
          productId: _id,
          sku,
          name,
          unit,
          perPallet: (await productForJob(ctx, _id))?.perPallet ?? null,
        })),
      ),
      more:
        warehouses.truncated ||
        active.length > MAX_PRODUCTS ||
        found.some(({ truncated }) => truncated),
    };
  },
});

/** Who has each role now. `at` is the reader's time, rounded. */
export const people = queryWithOrg({
  ...anyOrder,
  args: { at: v.number() },
  returns: v.array(
    v.object({
      step: orderStep,
      names: v.array(v.string()),
      more: v.boolean(),
    }),
  ),
  handler: async (ctx, { at }) =>
    await stepHolders(
      ctx,
      ORDER_STEPS.map((step) => [step, ORDER_STEP_PERMISSION[step]] as const),
      at,
    ),
});
