/**
 * What differs, asked and answered. A question goes by its own `revision`, not
 * by the order's: everybody can answer at the same time, and only two answers
 * to the same question meet.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { CODE } from "../model/authorization/featureRegistry";
import { ORDER_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import { isIsoDate } from "../model/hr/calendar";
import { ok, type Result } from "../model/result";
import { WHOLE_BPS } from "../model/sales/money";
import { firstDeposit } from "../model/sales/orderSums";
import {
  choicesFor,
  lineKey,
  ORDER_LIMITS as LIMITS,
  orderSeen,
  questionSeen,
  QUESTIONS,
  type Answer,
  type OrderRights,
} from "../model/sales/orders";
import { readOnceWriter } from "../stock";
import {
  defined,
  refuse,
  wholeNumber,
  words,
  commandArgs,
  withChangedBy,
} from "./common";
import {
  OLD,
  orderProduct,
  readOrderContent,
  readQuestions,
  factsOf,
  shortText,
  type OrderContent,
  type QuestionRow,
} from "./ordersContent";
import { judgeOrder } from "./ordersJudge";
import { isSendKey } from "./ordersKept";
import { isOwnLowPrice, refusedLowPrice } from "./ordersLowPrice";
import { answerSend } from "./ordersSends";
import {
  atWork,
  loadOrder,
  loadOrderVersion,
  onOrder,
  orderOutcome,
  runOrderCommand,
  type Order,
  type OrderChange,
  type OrderDone,
  type OrderRefusal,
} from "./ordersShared";
import { answerValues } from "./ordersValidators";
import { saveJudged } from "./ordersWrite";

const ofOrder = { ...commandArgs, orderId: v.id("salesOrders") };
const ofQuestion = {
  ...ofOrder,
  key: v.string(),
  /** The `revision` of the question the person was looking at. */
  expectedRevision: v.number(),
};

type Step = OrderChange & {
  readonly order: Order;
  readonly content: OrderContent;
};
/** A step on an order that is checked, by whoever has a part in it. */
const whileChecked = (
  ctx: TenantFunctionContext,
  operation: string,
  args: {
    readonly requestId: string;
    readonly orderId: Id<"salesOrders">;
    readonly key?: string;
  },
  run: (step: Step) => Promise<Result<OrderDone, OrderRefusal>>,
) =>
  runOrderCommand(
    ctx,
    { operation, args, fields: ["questions"] },
    async (change) => {
      const saved = await loadOrder(ctx, args.orderId);
      if (saved === null) return refuse("NOT_FOUND");
      const order = atWork(saved);
      if (order.status !== "CHECK") return refuse("STEP_IS_OVER");
      const { _id } = await loadOrderVersion(ctx, order);
      return run({
        ...change,
        order,
        content: await readOrderContent(ctx, _id),
      });
    },
  );

/** About a price, and not for the yes to it. */
const isPrice = ({ kind }: Pick<QuestionRow, "kind">) =>
  QUESTIONS[kind].money && QUESTIONS[kind].step !== "APPROVE";

/** Work the order out again after a question changed, and save it. */
async function saveAnswered(
  ctx: TenantFunctionContext,
  { order, content, ...change }: Step,
  {
    drafts = content.drafts,
    asksDays = order.asksDays,
    given,
    about,
    savedBy,
    ...how
  }: {
    readonly drafts?: OrderContent["drafts"];
    readonly asksDays?: boolean;
    readonly given?: ReadonlyMap<string, Answer | null>;
    /** The question that is answered, as the person saw it. */
    readonly about?: {
      readonly row: QuestionRow;
      /** What it asks is another thing now, and nobody here changed it. */
      readonly changedOutside: () => void;
    };
    /** Whose change others read it as. */
    readonly savedBy?: Id<"users"> | undefined;
    readonly askNow?: ReadonlySet<string>;
    readonly reopenTo?: "NEW" | "ASKED";
  },
): Promise<Result<OrderDone, OrderRefusal>> {
  const judged = await judgeOrder(ctx, order, {
    drafts,
    sums: content.sums,
    asksDays,
    ...(given ? { given } : {}),
    ...(about && isPrice(about.row) ? { by: change.actor } : {}),
  });
  if (!judged.ok) return judged;
  const done = await saveJudged(ctx, order, {
    versionId: content.versionId,
    before: content,
    judged: judged.value,
    change,
    counts: "answers",
    savedBy,
    ...how,
  });
  // What it was about changed outside of the order, such as the product. The
  // page has to show that, so it is saved although the answer is refused.
  if (
    !about ||
    judged.value.compared.questions.some(
      ({ key, basis }) => key === about.row.key && basis === about.row.basis,
    )
  )
    return ok(done);
  about.changedOutside();
  return refuse("VERSION_CONFLICT");
}

/** What an answer has to say, checked; nothing else of it is kept. */
async function checkAnswer(
  ctx: TenantFunctionContext,
  { order, content, rights }: Step,
  question: QuestionRow,
  given: Answer,
): Promise<Result<Answer, OrderRefusal>> {
  const { choice } = given;
  if (choice === "DEPOSIT") {
    const agreed = content.sums.terms.depositBps;
    const first = firstDeposit(agreed);
    const depositBps = given.depositBps ?? first;
    // Another percent is the Price approver's, and never under the agreed one.
    if (depositBps !== first && !rights.has("APPROVE"))
      return refuse("CHOICE_NOT_YOURS", "depositBps");
    return wholeNumber(depositBps, Math.max(1, agreed ?? 0), WHOLE_BPS)
      ? ok({ choice, depositBps })
      : refuse("FIELD_INVALID", "depositBps");
  }
  if (choice !== "OTHER") return ok({ choice });
  switch (question.kind) {
    case "PRICE_DIFFERS":
    case "PRICE_NEEDED":
    case "NEW_ITEM": {
      const { eachSatang } = given;
      return eachSatang !== undefined &&
        // Nothing is a price too, for a free sample.
        wholeNumber(eachSatang, 0, LIMITS.eachSatang)
        ? ok({ choice, eachSatang })
        : refuse("FIELD_INVALID", "eachSatang");
    }
    case "DISCOUNT": {
      const { discount } = given;
      return discount &&
        wholeNumber(
          discount.value,
          0,
          discount.kind === "PERCENT" ? WHOLE_BPS : Number.MAX_SAFE_INTEGER,
        )
        ? ok({ choice, discount })
        : refuse("FIELD_INVALID", "discount");
    }
    case "DAY":
      return given.on !== undefined && isIsoDate(given.on)
        ? ok({ choice, on: given.on })
        : refuse("FIELD_INVALID", "on");
    case "DAYS": {
      const days = given.days ?? [];
      const own = new Set(
        content.deliveries.flatMap(({ no, on }) => (on ? [no] : [])),
      );
      return days.length > 0 &&
        new Set(days.map(({ delivery }) => delivery)).size === days.length &&
        days.every(({ delivery, on }) => own.has(delivery) && isIsoDate(on))
        ? ok({ choice, days })
        : refuse("FIELD_INVALID", "days");
    }
    case "SEND":
      // Its order runs already: `answerSend` checks it.
      return refuse("STEP_IS_OVER");
    case "MAKE": {
      const productId =
        question.reason === "NO_PRODUCT"
          ? (given.productId as Id<"finishedGoodsProducts"> | undefined)
          : content.lines.find(({ no }) => no === question.line)?.productId;
      const found = productId && (await orderProduct(ctx, order, productId));
      if (!found) return refuse("FIELD_INVALID", "productId");
      const perPallet = given.perPallet ?? found.perPallet;
      return perPallet !== null && wholeNumber(perPallet, 1, LIMITS.perPallet)
        ? ok({ choice, productId, perPallet })
        : refuse("FIELD_INVALID", "perPallet");
    }
    case "LOW_PRICE":
    case "CREDIT":
      return refuse("CHOICE_NOT_YOURS", "choice");
  }
}

/** The question as this person saw it. */
async function questionOf(
  ctx: TenantFunctionContext,
  args: {
    readonly orderId: Id<"salesOrders">;
    readonly key: string;
    readonly expectedRevision: number;
  },
  rights: OrderRights,
): Promise<Result<QuestionRow, OrderRefusal>> {
  const question = await loadQuestion(ctx, args);
  // One somebody may not know of is not there for them, in a refusal either.
  // Nor is one of the version that runs, while the order is changed.
  if (
    question === null ||
    question.key.startsWith(OLD) ||
    !questionSeen(question.kind, orderSeen(rights))
  )
    return refuse("QUESTION_IS_GONE");
  return question.revision === args.expectedRevision
    ? ok(question)
    : refuse("VERSION_CONFLICT");
}
const loadQuestion = (
  ctx: TenantFunctionContext,
  { orderId, key }: { readonly orderId: string; readonly key: string },
) =>
  ctx.tenantDb
    .byIndex<QuestionRow>("salesOrderQuestions", "by_orgId_orderId_key", [
      { field: "orderId", value: orderId },
      { field: "key", value: key },
    ])
    .unique();

/**
 * Who changed a question that somebody else had open. Nobody did when the
 * product or something else outside of the order changed what it asks: then
 * the row only says who looked at it last.
 */
function whoChanged(
  ctx: TenantFunctionContext,
  args: Parameters<typeof loadQuestion>[1],
) {
  let outside = false;
  return {
    nobody: () => void (outside = true),
    changed: async () => {
      const by = outside
        ? undefined
        : (await loadQuestion(ctx, args))?.updatedByUserId;
      return by && ctx.members.displayName(by);
    },
  };
}

/** What the history says of a question. Its kind decides who reads it. */
const told = (
  question: QuestionRow,
  lines: readonly Doc<"salesOrderLines">[],
) => {
  const line = lines.find(({ no }) => no === question.line);
  return {
    question: question.kind,
    item: line && shortText(line.text),
    ...factsOf(question),
    // The history does not say it.
    replaced: undefined,
  };
};

/** The Planner's word on a delivery of a running order; see `ordersSends.ts`. */
const answerRunning = (
  ctx: TenantFunctionContext,
  args: Parameters<typeof questionOf>[1] &
    Answer & { readonly requestId: string },
) =>
  runOrderCommand(
    ctx,
    { operation: "answer", args, fields: ["questions"] },
    async (change) => {
      const order = await loadOrder(ctx, args.orderId);
      if (order === null) return refuse("NOT_FOUND");
      if (order.status !== "RUNNING") return refuse("STEP_IS_OVER");
      const question = await questionOf(ctx, args, change.rights);
      if (!question.ok) return question;
      return choicesFor(question.value, change.rights).includes(args.choice)
        ? answerSend(ctx, { ...change, order }, question.value, args)
        : refuse("CHOICE_NOT_YOURS", "choice");
    },
  );

/** Also to change an answer that was given, while the order is checked. */
export const answer = mutationWithOrg({
  anyPermissionCodes: ORDER_PERMISSION_CODES,
  target: onOrder,
  args: {
    ...ofQuestion,
    ...answerValues,
    /** The Price approver's, for the history. A `REFUSE` needs them. */
    words: v.optional(v.string()),
  },
  returns: orderOutcome,
  writer: readOnceWriter,
  handler: async (ctx, args) => {
    const who = whoChanged(ctx, args);
    return withChangedBy(
      isSendKey(args.key)
        ? await answerRunning(ctx, args)
        : await whileChecked(ctx, "answer", args, async (step) => {
            const question = await questionOf(ctx, args, step.rights);
            if (!question.ok) return question;
            const about = question.value;
            if (!choicesFor(about, step.rights).includes(args.choice))
              return refuse("CHOICE_NOT_YOURS", "choice");
            const checked = await checkAnswer(ctx, step, about, args);
            if (!checked.ok) return checked;
            const said = words(args.words, LIMITS.text);
            if (
              said === null ||
              (said === undefined
                ? args.choice === "REFUSE"
                : QUESTIONS[about.kind].step !== "APPROVE")
            )
              return refuse("FIELD_INVALID", "words");
            const isLow = about.kind === "LOW_PRICE";
            if (
              isLow &&
              args.choice === "ALLOW" &&
              (await isOwnLowPrice(ctx, step, about))
            )
              return refuse("OWN_LOW_PRICE");
            // An approver's name would say that the price was low.
            const savedBy = isLow ? about.asked?.byUserId : undefined;
            const done =
              args.choice === "REFUSE"
                ? await saveAnswered(
                    ctx,
                    { ...step, actor: savedBy ?? step.actor },
                    await refusedLowPrice(ctx, step, about),
                  )
                : await saveAnswered(ctx, step, {
                    given: new Map([[args.key, checked.value]]),
                    about: { row: about, changedOutside: who.nobody },
                    savedBy,
                  });
            if (done.ok)
              await step.log(step.order, "ANSWERED", {
                ...told(about, step.content.lines),
                answer: defined(
                  checked.value,
                ) as Doc<"salesOrderEvents">["answer"],
                text: said,
              });
            return done;
          }),
      who.changed,
    );
  },
});

/** Take an answer back, to ask or answer again. */
export const reopen = mutationWithOrg({
  anyPermissionCodes: ORDER_PERMISSION_CODES,
  target: onOrder,
  args: ofQuestion,
  returns: orderOutcome,
  handler: async (ctx, args) => {
    const who = whoChanged(ctx, args);
    return withChangedBy(
      await whileChecked(ctx, "reopen", args, async (step) => {
        const question = await questionOf(ctx, args, step.rights);
        if (!question.ok) return question;
        const about = question.value;
        const { rights } = step;
        if (!rights.has("CONTACT") && !rights.has(QUESTIONS[about.kind].step))
          return refuse("CHOICE_NOT_YOURS");
        if (about.state !== "ANSWERED") return refuse("STEP_IS_OVER");
        const done = await saveAnswered(ctx, step, {
          given: new Map([[args.key, null]]),
          about: { row: about, changedOutside: who.nobody },
          savedBy:
            about.kind === "LOW_PRICE" ? about.asked?.byUserId : undefined,
          reopenTo: rights.has("CONTACT") ? "NEW" : "ASKED",
        });
        if (done.ok)
          await step.log(
            step.order,
            "REOPENED",
            told(about, step.content.lines),
          );
        return done;
      }),
      who.changed,
    );
  },
});

/**
 * Give questions to their roles. Without `keys`: all that this person cannot
 * decide. One that was given or answered already stays as it is.
 */
export const ask = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...ofOrder, keys: v.optional(v.array(v.string())) },
  returns: orderOutcome,
  handler: (ctx, args) =>
    whileChecked(ctx, "ask", args, async (step) => {
      const asked = (await readQuestions(ctx, args.orderId)).filter(
        ({ key, kind, state }) => {
          const role = QUESTIONS[kind].step;
          return (
            state === "NEW" &&
            role !== "CONTACT" &&
            (args.keys ? args.keys.includes(key) : !step.rights.has(role))
          );
        },
      );
      await logAsked(step, asked);
      return saveAnswered(ctx, step, {
        askNow: new Set(asked.map(({ key }) => key)),
      });
    }),
});

/**
 * One line for each kind, so nobody reads of a kind that is not theirs. It
 * names the item, and says the reason, when all questions of the kind have
 * the same one.
 */
async function logAsked(
  { order, content, log }: Step,
  asked: readonly Pick<QuestionRow, "kind" | "line" | "reason">[],
) {
  for (const question of new Set(asked.map(({ kind }) => kind))) {
    const same = asked.filter(({ kind }) => kind === question);
    const no = onlyOne(same.map(({ line }) => line));
    const item = content.lines.find((line) => line.no === no);
    await log(order, "ASKED", {
      question,
      step: QUESTIONS[question].step,
      item: item && shortText(item.text),
      reason: onlyOne(same.map(({ reason }) => reason)),
    });
  }
}
/** What all of them are, or nothing when they differ. */
function onlyOne<T>(all: readonly T[]): T | undefined {
  const [first, ...others] = new Set(all);
  return others.length === 0 ? first : undefined;
}

/** An item has a price, and Customer contact wants the Price setter's word. */
export const askNewPrice = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: { ...ofOrder, line: v.number() },
  returns: orderOutcome,
  handler: (ctx, args) =>
    whileChecked(ctx, "askNewPrice", args, async (step) => {
      const { drafts } = step.content;
      if (!drafts.some(({ no }) => no === args.line))
        return refuse("FIELD_INVALID", "line");
      const mine = step.rights.has("PRICE");
      if (!mine)
        await logAsked(step, [{ kind: "PRICE_NEEDED", line: args.line }]);
      return saveAnswered(ctx, step, {
        drafts: drafts.map((draft) =>
          draft.no === args.line ? { ...draft, asksPrice: true } : draft,
        ),
        askNow: new Set(mine ? [] : [lineKey("price", args.line)]),
      });
    }),
});

/** Are the days possible? Asked again by itself when one changes. */
export const askDays = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: onOrder,
  args: ofOrder,
  returns: orderOutcome,
  handler: (ctx, args) =>
    whileChecked(ctx, "askDays", args, async (step) => {
      if (!step.content.deliveries.some(({ on }) => on !== undefined))
        return refuse("NO_DAYS");
      const mine = step.rights.has("PLAN");
      if (!mine) await logAsked(step, [{ kind: "DAYS" }]);
      return saveAnswered(ctx, step, {
        asksDays: true,
        askNow: new Set(mine ? [] : ["days"]),
      });
    }),
});
