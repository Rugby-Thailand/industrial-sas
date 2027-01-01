import type { FunctionReturnType } from "convex/server";

import type { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

type Answer = FunctionReturnType<typeof api.sales.ordersReads.get>;
export type Order = NonNullable<Extract<Answer, { ok: true }>["value"]>;
type Question = Order["questions"][number];

export const ORDER_ID = "order-1" as Id<"salesOrders">;
const asked = { by: "Nok Dee", at: 1 };

/**
 * An order that differs from its quotation in the price and a day, with every
 * question asked, exactly as the local server answered the Planner: no price,
 * no sum, no words of the customer and no question about a price.
 */
export const plannerOrder: Order = {
  orderId: ORDER_ID,
  number: "SO-0004",
  poNumber: "PO-7782",
  status: "CHECK",
  revision: 2,
  answers: 1,
  asksDays: false,
  cameBy: "EMAIL",
  contact: "Nok Dee",
  updatedAt: 1,
  customer: { customerId: "customer-1" as Id<"customers">, name: "Rayong" },
  quotation: {
    quotationId: "quotation-1" as Id<"salesQuotations">,
    number: "QT-0004",
    deliveryOn: "2027-01-15",
  },
  actions: [],
  open: [
    { step: "PRICE", count: 1 },
    { step: "PLAN", count: 2 },
  ],
  versionNo: 1,
  versions: [{ versionNo: 1 }],
  lines: [
    {
      no: 1,
      kind: "PRODUCT",
      text: "Mailer box\n260 × 180 × 60 mm",
      unit: "pcs",
      quantity: { units: 12_000, scale: 0 },
      deliveries: [
        {
          no: 2,
          quantity: { units: 8000, scale: 0 },
          on: "2027-01-15",
          wantedOn: "2027-01-13",
          place: "Dock 2",
        },
        { no: 3, quantity: { units: 4000, scale: 0 } },
      ],
    },
  ],
  questions: [
    {
      key: "day:2027-01-13",
      kind: "DAY",
      step: "PLAN",
      revision: 1,
      state: "ASKED",
      asked,
      day: { ours: "2027-01-15", theirs: "2027-01-13" },
      choices: ["TAKE", "KEEP", "OTHER"],
      mayReopen: false,
    },
    {
      key: "make:1",
      kind: "MAKE",
      reason: "NO_PRODUCT",
      line: 1,
      step: "PLAN",
      revision: 1,
      state: "ASKED",
      asked,
      choices: ["OTHER", "NO_JOB"],
      mayReopen: false,
    },
  ],
  differs: {
    days: [{ line: 1, delivery: 2, ours: "2027-01-15", theirs: "2027-01-13" }],
  },
  jobs: [],
};

const priceQuestion: Question = {
  key: "price:1",
  kind: "PRICE_DIFFERS",
  line: 1,
  step: "PRICE",
  revision: 1,
  state: "ASKED",
  asked,
  price: {
    from: { kind: "QUOTATION", number: "QT-0004" },
    ourSatang: 420,
    theirSatang: 400,
  },
  choices: ["TAKE", "KEEP", "OTHER"],
  mayReopen: false,
};
const choosing = (question: Question, choices: Question["choices"]) => ({
  ...question,
  choices,
});
const [dayQuestion, makeQuestion] = plannerOrder.questions as [
  Question,
  Question,
];

/** The same order for Customer contact: with the money, without the cost. */
export const contactOrder: Order = {
  ...plannerOrder,
  actions: ["save", "ask", "confirm", "drop"],
  questions: [
    choosing(dayQuestion, ["KEEP"]),
    choosing(makeQuestion, []),
    choosing(priceQuestion, ["KEEP"]),
  ],
  differs: {
    ...plannerOrder.differs,
    prices: [{ line: 1, ourSatang: 420, theirSatang: 400 }],
  },
  offer: {
    said: "Call Khun Dao",
    files: [],
    lines: [
      {
        line: 1,
        asksPrice: false,
        known: {
          ask: false,
          eachSatang: 420,
          from: { kind: "QUOTATION", number: "QT-0004" },
          quantity: { units: 12_000, scale: 0 },
          quoted: true,
        },
        netSatang: 5_040_000,
        paysSatang: 420,
        price: { eachSatang: 420 },
        theirSatang: 400,
      },
    ],
    money: {
      goodsSatang: 5_040_000,
      subtotalSatang: 5_040_000,
      offSatang: 0,
      netSatang: 5_040_000,
      vatSatang: 352_800,
      totalSatang: 5_392_800,
      depositSatang: 1_617_840,
    },
    paper: { company: null, customer: { name: "Rayong" }, files: [] },
    terms: {
      deliveryOn: "2027-01-15",
      depositBps: 3000,
      paymentDays: 30,
      validUntil: "2027-01-30",
    },
  },
};

/** For the Price setter: with the cost, and only the price to answer. */
export const priceOrder: Order = {
  ...contactOrder,
  actions: [],
  questions: [
    choosing(dayQuestion, []),
    choosing(makeQuestion, []),
    priceQuestion,
  ],
  costs: [{ line: 1, eachE4: 34_440, extras: [] }],
  profit: {
    baseSatang: 5_040_000,
    costSatang: 4_132_800,
    limitBps: 1200,
    linesWithoutCost: 0,
    marginBps: 1800,
    profitSatang: 907_200,
    under: false,
  },
};

/** Every question answered: the price stays ours, the day is theirs. */
export const readyOrder: Order = {
  ...contactOrder,
  answers: 4,
  open: [],
  questions: [
    {
      ...dayQuestion,
      state: "ANSWERED",
      choices: ["KEEP"],
      mayReopen: true,
      answer: { choice: "TAKE", by: "Krit Dee", at: 2 },
    },
    {
      ...makeQuestion,
      state: "ANSWERED",
      choices: [],
      mayReopen: true,
      answer: { choice: "OTHER", perPallet: 1200, by: "Krit Dee", at: 2 },
    },
    {
      ...priceQuestion,
      state: "ANSWERED",
      choices: ["KEEP"],
      mayReopen: true,
      answer: { choice: "KEEP", by: "Fah Dee", at: 3 },
    },
  ],
  lines: contactOrder.lines.map((line) => ({
    ...line,
    deliveries: line.deliveries.map((one) =>
      one.wantedOn ? { ...one, on: one.wantedOn } : one,
    ),
  })),
  differs: { days: [], prices: contactOrder.differs.prices! },
};

/** It runs without a day for the rest, and a day for 3,000 of it is asked. */
export const sendingOrder: Order = {
  ...plannerOrder,
  status: "RUNNING",
  agreement: "NOT_NEEDED",
  open: [{ step: "PLAN", count: 1 }],
  versions: [
    { versionNo: 1, confirmed: { by: "Nok Dee", at: 4, way: "PRINT" } },
  ],
  questions: [
    {
      key: "send:4",
      kind: "SEND",
      line: 1,
      step: "PLAN",
      revision: 1,
      state: "ASKED",
      asked,
      send: {
        no: 4,
        quantity: { units: 3000, scale: 0 },
        on: "2027-01-15",
        place: "Dock 2",
      },
      choices: ["TAKE", "OTHER"],
      mayReopen: false,
    },
  ],
};

/** Confirmed on LINE by hand, and it waits for their yes. */
export const sentOrder: Order = {
  ...readyOrder,
  status: "SENT",
  agreement: "WAITING",
  actions: ["agree", "refuse", "startAnyway"],
  questions: readyOrder.questions.map((one) => ({
    ...one,
    choices: [],
    mayReopen: false,
  })),
  versions: [
    { versionNo: 1, confirmed: { by: "Nok Dee", at: 4, way: "LINE" } },
  ],
};

/** Their low price and their credit limit, for the Price approver. */
export const approverOrder: Order = {
  ...priceOrder,
  open: [{ step: "APPROVE", count: 2 }],
  questions: [
    {
      key: "lowPrice",
      kind: "LOW_PRICE",
      step: "APPROVE",
      revision: 1,
      state: "ASKED",
      asked,
      choices: ["ALLOW", "REFUSE"],
      mayReopen: false,
    },
    {
      key: "credit",
      kind: "CREDIT",
      step: "APPROVE",
      revision: 1,
      state: "ASKED",
      asked,
      credit: {
        limitSatang: 20_000_000,
        owedSatang: 4_500_000,
        totalSatang: 18_618_000,
        overSatang: 3_118_000,
      },
      choices: ["ALLOW", "DEPOSIT"],
      mayReopen: false,
    },
  ],
  profit: { ...priceOrder.profit!, marginBps: 800, under: true },
};

/** Agreed, and nothing of the deposit came yet. */
export const depositOrder: Order = {
  ...sentOrder,
  status: "DEPOSIT",
  agreement: "AGREED",
  actions: ["refuse", "startAnyway", "deposit"],
  deposit: {
    dueSatang: 1_617_840,
    cameSatang: 0,
    complete: false,
    needsYes: false,
    mayStart: true,
    came: [],
  },
};

type FollowAnswer = FunctionReturnType<typeof api.sales.ordersFollow.get>;
export type Follow = NonNullable<Extract<FollowAnswer, { ok: true }>["value"]>;
export type FollowLine = Follow["lines"][number];
export type FollowDelivery = FollowLine["deliveries"][number];

const PRODUCT = "p1" as Id<"finishedGoodsProducts">;

/** It runs, and Customer contact may send some of what waits. */
export const runningOrder: Order = {
  ...readyOrder,
  status: "RUNNING",
  agreement: "NOT_NEEDED",
  actions: ["sendSome"],
  questions: [],
  versions: [
    { versionNo: 1, confirmed: { by: "Nok Dee", at: 4, way: "PRINT" } },
  ],
};

export const followDelivery = (
  over: Partial<FollowDelivery> = {},
): FollowDelivery => ({
  kind: "DELIVERY",
  no: 2,
  state: "WAITING",
  pieces: 8000,
  on: "2027-01-13",
  place: "Dock 2",
  here: 0,
  left: 0,
  arrived: 0,
  short: 0,
  jobs: [],
  shipments: [],
  mayTakeBack: false,
  ...over,
});

export const followLine = (over: Partial<FollowLine> = {}): FollowLine => ({
  no: 1,
  kind: "PRODUCT",
  productId: PRODUCT,
  text: "Mailer box\n260 × 180 × 60 mm",
  unit: "pcs",
  quantity: { units: 12_000, scale: 0 },
  make: { productId: PRODUCT, perPallet: 1200 },
  tracked: true,
  left: 0,
  arrived: 0,
  deliveries: [followDelivery()],
  waits: { pieces: 4000, here: 0, toMake: 4000, jobs: [] },
  otherJobs: [],
  ...over,
});

/** 8,000 have a day; the other 4,000 are still being made and wait. */
export const runningFollow: Follow = {
  revision: 2,
  more: false,
  lines: [followLine()],
};

/** The same for a change or a close, with the job that was made of it. */
export const changeableOrder: Order = {
  ...runningOrder,
  actions: ["change", "closeRest"],
  jobs: [
    {
      jobId: "job-1" as Id<"stockPackJobs">,
      warehouseId: "warehouse-1" as Id<"warehouses">,
      number: "FO-1193",
      line: 1,
      pieces: 8000,
      perPallet: 1200,
      deliveryOn: "2027-01-13",
      status: "OPEN",
    },
  ],
};

/** While it is changed, as it runs. */
export const changedRunningOrder: Order = {
  ...changeableOrder,
  actions: [],
  change: { status: "CHECK", versionNo: 2, open: [] },
  versions: [{ versionNo: 2 }, ...changeableOrder.versions],
};

/** Its change: 10,000 pieces for 12,000, every question answered. */
export const changeVersionOrder: Order = {
  ...readyOrder,
  actions: ["save", "ask", "confirm", "giveUp"],
  change: { status: "CHECK", versionNo: 2, open: [] },
  versionNo: 2,
  versions: changedRunningOrder.versions,
  questions: [],
  differs: { days: [], prices: [] },
};
