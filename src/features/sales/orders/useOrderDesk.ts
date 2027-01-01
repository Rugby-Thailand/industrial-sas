"use client";

import { useMutation } from "convex/react";
import { useMemo, useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { useQuery_experimental } from "@/lib/convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { WholeDiscount } from "../../../../convex/model/sales/money";
import {
  orderSeen,
  QUESTIONS,
  type OrderAction,
  type OrderRights,
  type OrderStep,
} from "../../../../convex/model/sales/orders";
import { firstDeposit } from "../../../../convex/model/sales/orderSums";
import { bpsText } from "../numbers";
import type { Problem } from "../priceLine";
import { useSavedDraft } from "../useSavedDraft";
import { useTyping } from "../useTyping";
import { useOrderPeople } from "./orderAccess";
import { queryValue } from "../queryAnswer";
import {
  orderRefs,
  orderWrites,
  type OrderAnswer,
  type OrderDetail,
  type OrderEvent,
  type OrderPays,
  type OrderQuestion,
  type OrderSaved,
} from "./orderApi";
import {
  missingInOrder,
  orderArgs,
  orderDraftOf,
  type OrderDraft,
} from "./orderDraft";
import { useChangeWork } from "./useChangeWork";
import { useLand } from "./useLand";
import { itemName, useOrderCommand, type OrderRevIds } from "./useOrderCommand";
import { useOrderFormat } from "./useOrderFormat";

export type OrderTab = "check" | "deliveries" | "confirm" | "follow";

/** Without prices there is no paper, so nothing to confirm. */
export const orderTabsOf = (rights: OrderRights): readonly OrderTab[] =>
  orderSeen(rights)?.money
    ? ["check", "deliveries", "confirm", "follow"]
    : ["check", "deliveries", "follow"];

/** What makes a new revision of the order itself. */
const CHANGES: ReadonlySet<OrderEvent["kind"]> = new Set([
  "CHANGED",
  "CONFIRMED",
  "NEW_VERSION",
  "DROPPED",
  "DEPOSIT_CAME",
  "DEPOSIT_TAKEN_BACK",
  "CHANGE_STARTED",
  "CHANGE_GIVEN_UP",
  "CHANGE_APPLIED",
  "REST_CLOSED",
  "CLOSED",
  "OPENED_AGAIN",
]);

/** A day for some of what waits, asked while the order runs. */
export const asksToSend = ({ kind }: OrderQuestion) => kind === "SEND";
export const isOpen = ({ state }: OrderQuestion) => state !== "ANSWERED";

/** The tab with the next step for this person. */
function orderTabFor(
  {
    status,
    questions,
    open,
  }: Pick<OrderDetail, "status" | "questions" | "open">,
  rights: OrderRights,
): OrderTab {
  switch (status) {
    case "CHECK":
      return rights.has("CONTACT") &&
        !questions.some(isOpen) &&
        open.length === 0
        ? "confirm"
        : "check";
    case "SENT":
    case "DEPOSIT":
      return orderSeen(rights)?.money ? "confirm" : "follow";
    case "RUNNING":
    case "CLOSED":
      return "follow";
    case "DROPPED":
      return "check";
  }
}

interface OrderIds {
  readonly requestId: string;
  readonly orderId: Id<"salesOrders">;
}

/** Said once on top, after a step that moved the order on. */
export type OrderNews =
  /** All of the deposit came and the work started. */
  | "DEPOSIT"
  /** The change is agreed, and the order runs by it. */
  | "CHANGED"
  /** Some of the order was closed and the rest runs on. */
  | "CLOSED_SOME";

/** Who has something to do on a change, or may work on it at all. */
const takesPart = (change: OrderDetail, rights: OrderRights) =>
  rights.has("CONTACT") ||
  change.open.some(({ step }) => rights.has(step)) ||
  change.questions.some(
    (one) => isOpen(one) && rights.has(QUESTIONS[one.kind].step),
  );

/** The step of looking at an older version, which keeps what is typed. */
export const versionScope = (orderId: string) => `order-version:${orderId}`;

/** Typed words, prices, or days in an open question; kept across tabs. */
export interface QuestionDraft {
  readonly other?: boolean;
  readonly refuses?: boolean;
  readonly why?: string;
  readonly price?: string;
  readonly discountKind?: WholeDiscount["kind"];
  readonly discount?: string;
  readonly on?: string;
  readonly days?: Readonly<Record<number, string>>;
  readonly productId?: string;
  readonly perPallet?: string;
  readonly deposit?: string;
}

const questionDraftKey = (versionNo: number, key: string) =>
  `${versionNo}:${key}`;

function isQuestionDraftDirty(
  order: OrderDetail,
  question: OrderQuestion,
  draft: QuestionDraft | undefined,
): boolean {
  if (!draft) return false;
  if (draft.why?.trim()) return true;
  if (draft.price?.trim()) return true;
  if (draft.discount?.trim()) return true;
  if (draft.on !== undefined && draft.on !== (question.answer?.on ?? ""))
    return true;
  if (draft.days) {
    const dated = order.lines.flatMap((line) =>
      line.deliveries.flatMap(({ no, on }) => (on ? [[no, on] as const] : [])),
    );
    if (dated.some(([no, on]) => draft.days?.[no] && draft.days[no] !== on))
      return true;
  }
  if (
    draft.productId !== undefined &&
    draft.productId !== (question.answer?.productId ?? "")
  )
    return true;
  if (
    draft.perPallet !== undefined &&
    draft.perPallet !== (question.answer?.perPallet?.toString() ?? "")
  )
    return true;
  if (draft.deposit !== undefined) {
    const first =
      question.answer?.depositBps ??
      firstDeposit(order.offer?.agreedDepositBps);
    if (draft.deposit !== bpsText(first)) return true;
  }
  return false;
}

/**
 * One order at work: what is typed of it, one write at a time, and the tab.
 * While a running order is changed, `changed` is the change: every tab but
 * Follow works on it, and Follow stays on the order as it runs.
 */
export function useOrderDesk(
  running: OrderDetail,
  rights: OrderRights,
  changed: OrderDetail | null = null,
) {
  const first = changed && takesPart(changed, rights) ? changed : running;
  const [chosen, setTab] = useState<OrderTab>(() => orderTabFor(first, rights));
  // A role may be taken away while the page is open.
  const tab = orderTabsOf(rights).includes(chosen)
    ? chosen
    : orderTabFor(first, rights);
  const order = changed && tab !== "follow" ? changed : running;
  const { orderId, revision, lines } = order;
  const questions = order.questions.filter((one) => !asksToSend(one));
  const saved = useMemo(() => orderDraftOf(order), [order]);
  const draft = useSavedDraft(saved, revision);
  const who = useOrderPeople();
  const format = useOrderFormat();
  // A refusal counts the items as they were sent.
  const command = useOrderCommand(orderId, draft.value.lines);
  const typing = useTyping<Problem>();
  /** The version that is looked at is the change of a running order. */
  const changing = order.change?.versionNo === order.versionNo;
  /** Said for the change as it was then: what stock lacks is made new. */
  const [makesAt, setMakesAt] = useState<number>();
  const makesMissing = changing && makesAt === revision;
  const work = useChangeWork(
    changing ? order : null,
    format.today,
    makesMissing,
  );
  const [news, setNews] = useState<OrderNews>();
  /** The two dialogs that the bar and the cards open. */
  const [recording, setRecording] = useState(false);
  const [limits, setLimits] = useState(false);
  /** Their order is open to be changed. */
  const [edits, setEdits] = useState(false);
  /** Chosen before confirming; stays while another tab is looked at. */
  const [pays, setPays] = useState<OrderPays>();
  /** What is typed in the open questions. */
  const [questionDrafts, setQuestionDrafts] = useState<
    Readonly<Record<string, QuestionDraft>>
  >({});
  /** What they said when they said no; `null` while that box is closed. */
  const [refusal, setRefusal] = useState<string | null>(null);
  const { box, land } = useLand();
  const save = useMutation(orderWrites.save);

  const run = (
    name: string,
    content: unknown,
    dispatch: (ids: OrderIds) => Promise<OrderAnswer>,
    onDone?: (saved: OrderSaved) => void,
  ) =>
    command.run(
      name,
      [orderId, content],
      (requestId) => dispatch({ requestId, orderId }),
      onDone,
    );
  const write = <Args extends object>(
    name: string,
    args: Args,
    mutate: (full: OrderRevIds & Args) => Promise<OrderAnswer>,
    onDone?: (saved: OrderSaved) => void,
  ) => command.write(order, name, args, mutate, onDone);
  const open = (next: OrderTab, said?: OrderNews) => {
    typing.forget();
    command.clear();
    setNews(said);
    setTab(next);
  };
  const discard = () => {
    draft.discard();
    typing.forget();
    command.clear();
    setEdits(false);
    setQuestionDrafts({});
    setRefusal(null);
  };
  async function saveDraft(): Promise<boolean> {
    if (typing.problem) return false;
    const sent = draft.value;
    const missing = missingInOrder(sent);
    if (missing) {
      command.fail(missing.code, missing.field);
      return false;
    }
    const args = orderArgs(sent);
    return command.write(
      { orderId, revision: draft.revision },
      "save",
      args,
      save,
      (done) => {
        draft.saved(sent, done.revision);
        setEdits(false);
      },
    );
  }
  const visibleOrders = changed ? [running, changed] : [running];
  const hasQuestionWork = visibleOrders.some((one) =>
    one.questions.some((question) =>
      isQuestionDraftDirty(
        one,
        question,
        questionDrafts[questionDraftKey(one.versionNo, question.key)],
      ),
    ),
  );
  const hasRefusalWork =
    Boolean(refusal?.trim()) &&
    visibleOrders.some((one) => one.actions.includes("refuse"));
  const hasAnswers = hasQuestionWork || hasRefusalWork;
  useNavigationDraft({
    dirty: draft.dirty || hasAnswers,
    pending: false,
    discard,
    workflowScope: versionScope(orderId),
    ...(hasAnswers ? {} : { save: saveDraft }),
  });

  const history = useQuery_experimental({
    query: orderRefs.history,
    args: draft.behind ? { orderId } : "skip",
  });
  /** Whose change came in between; an answer to a question is not one. */
  const changedBy = queryValue(history)?.events.find(({ kind }) =>
    CHANGES.has(kind),
  )?.by;

  const may = (action: OrderAction) => order.actions.includes(action);
  const openOnes = questions.filter(isOpen);
  /** With this person now: to answer, or to pass on. */
  const isMine = (question: OrderQuestion) =>
    isOpen(question) &&
    (question.state === "NEW"
      ? rights.has("CONTACT") || rights.has(QUESTIONS[question.kind].step)
      : rights.has(QUESTIONS[question.kind].step));
  /** What goes to somebody else with one tap. */
  const toAsk = may("ask")
    ? questions.filter(
        ({ kind, state }) =>
          state === "NEW" &&
          QUESTIONS[kind].step !== "CONTACT" &&
          !rights.has(QUESTIONS[kind].step),
      )
    : [];
  return {
    /** The part of the page under the tabs, where focus lands. */
    box,
    land,
    order,
    running,
    changing,
    work,
    makesMissing,
    makeMissing: () => setMakesAt(revision),
    news,
    /** There is a change that this person works on or answers something of. */
    hasChange: changed !== null && takesPart(changed, rights),
    recording,
    setRecording,
    limits,
    setLimits,
    rights,
    sees: orderSeen(rights)!,
    who,
    format,
    command,
    typing,
    tab,
    open,
    run,
    write,
    may,
    draft,
    edits,
    startEdits: () => setEdits(true),
    /** What they had last time, until somebody chooses otherwise. */
    pays: order.offer?.paysSuggested
      ? (pays ?? order.offer.paysSuggested)
      : undefined,
    setPays,
    /** What was wrong may be right after this. */
    edit: (change: (now: OrderDraft) => OrderDraft) => {
      if (!draft.behind) command.clear();
      draft.set(change);
    },
    save: saveDraft,
    discard,
    questionDraft: (key: string): QuestionDraft =>
      questionDrafts[questionDraftKey(order.versionNo, key)] ?? {},
    setQuestionDraft: (
      key: string,
      change: (now: QuestionDraft) => QuestionDraft,
    ) => {
      const id = questionDraftKey(order.versionNo, key);
      setQuestionDrafts((now) => ({ ...now, [id]: change(now[id] ?? {}) }));
    },
    clearQuestionDraft: (key: string) => {
      const id = questionDraftKey(order.versionNo, key);
      setQuestionDrafts((now) => {
        if (!(id in now)) return now;
        const { [id]: _, ...rest } = now;
        return rest;
      });
    },
    refusal,
    setRefusal,
    questions,
    openOnes,
    /** Who has a question that this person may not know of. */
    hidden:
      order.status === "CHECK" && openOnes.length === 0
        ? order.open.map(({ step }) => step)
        : [],
    /** Days that wait for an answer, on a running order. */
    sends: order.questions.filter(asksToSend),
    isMine,
    toAsk,
    /** The roles these questions are for, each once. */
    stepsOf: (some: readonly OrderQuestion[]): OrderStep[] => [
      ...new Set(some.map(({ kind }) => QUESTIONS[kind].step)),
    ],
    item: (no: number | undefined) =>
      itemName(lines.find((line) => line.no === no)?.text),
    conflict: draft.behind
      ? {
          keep: may("save")
            ? () => {
                command.clear();
                draft.keepMine();
              }
            : null,
          show: discard,
          by: changedBy,
        }
      : null,
  };
}
export type OrderDesk = ReturnType<typeof useOrderDesk>;
