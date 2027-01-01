"use client";

import { useMutation } from "convex/react";
import { useMemo, useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import type { Id } from "../../../convex/_generated/dataModel";
import type {
  QuotationAction,
  QuotationStatus,
  Rights,
} from "../../../convex/model/sales/quotations";
import {
  costArgs,
  costDraftOf,
  missingInCost,
  type CostDraft,
} from "./costDraft";
import {
  missingInPrice,
  priceArgs,
  priceDraftOf,
  type PriceDraft,
} from "./priceDraft";
import type { Problem } from "./priceLine";
import { isSaid, nothingSaid, type SaidDraft } from "./saidDraft";
import { requestArgs, requestDraftOf } from "./requestDraft";
import { usePeople } from "./salesAccess";
import { salesWrites, type QuotationDetail } from "./salesApi";
import {
  useFixedFailure,
  useSalesCommand,
  type Saved,
  type SalesAnswer,
} from "./useSalesCommand";
import { useSalesFormat } from "./useSalesFormat";
import { useSavedDraft } from "./useSavedDraft";
import { useTyping } from "./useTyping";

export type Tab = "request" | "cost" | "price" | "paper" | "customer";

/** The tabs somebody has, by what the server gives them. */
export function tabsOf(rights: Rights): readonly Tab[] {
  const price = rights.has("PRICE") || rights.has("APPROVE");
  const cost = price || rights.has("COST");
  const paper = price || rights.has("CONTACT");
  return [
    "request",
    ...(cost ? (["cost"] as const) : []),
    ...(price ? (["price"] as const) : []),
    ...(paper ? (["paper", "customer"] as const) : []),
  ];
}

const WORK: Readonly<Record<QuotationStatus, readonly Tab[]>> = {
  REQUEST: ["request"],
  COSTING: ["cost", "request"],
  QUESTION: ["request"],
  PRICING: ["price", "cost", "request"],
  TO_APPROVE: ["price", "cost", "request"],
  READY: ["paper", "cost"],
  SENT: ["customer", "cost"],
  CHANGE_ASKED: ["customer", "cost"],
  ACCEPTED: ["customer", "cost"],
  ORDERED: ["customer", "cost"],
  LOST: ["customer", "cost"],
  DROPPED: ["request"],
};
/** The tab with the next step, as far as this person has it. */
export function tabFor(status: QuotationStatus, rights: Rights): Tab {
  const tabs = tabsOf(rights);
  return WORK[status].find((tab) => tabs.includes(tab)) ?? "request";
}

/** The step of looking at an older version, which keeps what is typed. */
export const versionScope = (quotationId: string) =>
  `quotation-version:${quotationId}`;

interface Ids {
  readonly requestId: string;
  readonly quotationId: Id<"salesQuotations">;
  readonly expectedRevision: number;
}

/**
 * One quotation at work: the three drafts, one write at a time, and the tab.
 * Each tab saves its own part, and going from the cost to the price or back
 * saves first, because one is worked out from the other.
 */
export function useQuotationDesk(
  quotation: QuotationDetail,
  rights: Rights,
  limitBps: number,
) {
  const who = usePeople();
  const format = useSalesFormat();
  const { today } = format;
  const { quotationId, revision, status } = quotation;
  const command = useSalesCommand(quotationId);
  const typing = useTyping<Problem>();
  const [tab, setTab] = useState<Tab>(() => tabFor(status, rights));
  /** Why the price is low, and the approver's words: kept until they went. */
  const [reason, setReason] = useState("");
  const [reply, setReply] = useState("");
  /** A question to somebody else; `null` while its box is closed. */
  const [costQuestion, setCostQuestion] = useState<string | null>(null);
  const [priceQuestion, setPriceQuestion] = useState<string | null>(null);
  const [typedSaid, setSaid] = useState<SaidDraft | null>(null);
  const said =
    typedSaid?.versionNo === quotation.versionNo
      ? typedSaid
      : nothingSaid(quotation.versionNo);

  const savedRequest = useMemo(
    () => requestDraftOf(quotation.request),
    [quotation],
  );
  const savedCost = useMemo(() => costDraftOf(quotation), [quotation]);
  const savedPrice = useMemo(
    () => priceDraftOf(quotation, { today, limitBps }),
    [quotation, today, limitBps],
  );
  const request = useSavedDraft(savedRequest, revision);
  const cost = useSavedDraft(savedCost, revision);
  const price = useSavedDraft(savedPrice, revision);

  const writes = {
    saveRequest: useMutation(salesWrites.saveRequest),
    askForCost: useMutation(salesWrites.askForCost),
    useEarlierCost: useMutation(salesWrites.useEarlierCost),
    drop: useMutation(salesWrites.drop),
    bringBack: useMutation(salesWrites.bringBack),
    saveCost: useMutation(salesWrites.saveCost),
    askContact: useMutation(salesWrites.askContact),
    takeCostBack: useMutation(salesWrites.takeCostBack),
    savePrice: useMutation(salesWrites.savePrice),
    priceWithoutCost: useMutation(salesWrites.priceWithoutCost),
    askCostMaker: useMutation(salesWrites.askCostMaker),
    takePriceBack: useMutation(salesWrites.takePriceBack),
    newVersion: useMutation(salesWrites.newVersion),
    answerLowPrice: useMutation(salesWrites.answerLowPrice),
    send: useMutation(salesWrites.send),
    takeSendingBack: useMutation(salesWrites.takeSendingBack),
    answer: useMutation(salesWrites.answer),
  };

  const may = (action: QuotationAction) => quotation.actions.includes(action);
  /** One write on this quotation. `content` is what makes it another one. */
  const run = (
    name: string,
    content: unknown,
    expectedRevision: number,
    dispatch: (ids: Ids) => Promise<SalesAnswer>,
    onDone?: (saved: Saved) => void,
  ) =>
    command.run(
      name,
      [expectedRevision, content],
      (requestId) => dispatch({ requestId, quotationId, expectedRevision }),
      onDone,
    );
  const open = (next: Tab) => {
    typing.forget();
    command.clear();
    setTab(next);
  };
  /** After my own step the page shows what comes next for me. */
  const follow = (saved: Saved) => open(tabFor(saved.status, rights));

  async function saveRequest(): Promise<boolean> {
    const sent = request.value;
    if (sent.what.trim() === "") {
      command.fail("WHAT_MISSING", "request.what");
      return false;
    }
    const args = { request: requestArgs(sent) };
    return run(
      "save",
      args,
      request.revision,
      (ids) => writes.saveRequest({ ...ids, ...args }),
      (saved) => request.saved(sent, saved.revision),
    );
  }

  async function saveCost(finish: boolean): Promise<boolean> {
    const sent: CostDraft = cost.value;
    const missing = missingInCost(sent, finish);
    if (missing) {
      command.fail(missing.code, `lines.${missing.line}`);
      return false;
    }
    const args = { ...costArgs(sent), finish };
    return run(
      finish ? "finish" : "save",
      args,
      cost.revision,
      (ids) => writes.saveCost({ ...ids, ...args }),
      (saved) => {
        cost.saved(sent, saved.revision);
        if (finish) follow(saved);
      },
    );
  }

  /** `asks`: it is under the limit, so it goes to a Price approver first. */
  async function savePrice(ready: boolean, asks = false): Promise<boolean> {
    const sent: PriceDraft = price.value;
    if (ready) {
      const missing = missingInPrice(sent, today);
      if (missing) {
        command.fail(
          missing.code,
          "line" in missing ? `lines.${missing.line}` : "terms.validUntil",
        );
        return false;
      }
    }
    const why = reason.trim();
    if (ready && asks && why === "") {
      command.fail("REASON_MISSING", "reason");
      return false;
    }
    const args = {
      ...priceArgs(sent, rights.has("COST")),
      ready,
      ...(ready && asks ? { reason: why } : {}),
    };
    return run(
      ready ? "ready" : "save",
      args,
      price.revision,
      (ids) => writes.savePrice({ ...ids, ...args }),
      (saved) => {
        price.saved(sent, saved.revision);
        if (!ready) return;
        setReason("");
        follow(saved);
      },
    );
  }
  /**
   * Saves what is typed of it, before a step that leaves it with somebody
   * else. The revision to go on from, or `null` when it was not saved.
   */
  async function keepTyped(part: "cost" | "price"): Promise<number | null> {
    const typed = part === "cost" ? cost : price;
    if (!typed.dirty) return quotation.revision;
    const saved = part === "cost" ? saveCost(false) : savePrice(false);
    return (await saved) ? typed.revision + 1 : null;
  }

  /** Yes or no to a low price. A no without words helps nobody. */
  async function decide(yes: boolean): Promise<boolean> {
    const words = reply.trim();
    if (!yes && words === "") {
      command.fail("WORDS_MISSING", "words");
      return false;
    }
    return run(
      yes ? "yes" : "no",
      words,
      revision,
      (ids) =>
        writes.answerLowPrice({ ...ids, yes, ...(words ? { words } : {}) }),
      (saved) => {
        setReply("");
        follow(saved);
      },
    );
  }

  useFixedFailure(command, ({ code }) => {
    switch (code) {
      case "WHAT_MISSING":
        return !request.value.what.trim();
      case "COST_MISSING":
      case "COST_PARTLY":
      case "QUANTITY_MISSING":
      case "EXTRA_NAME_MISSING":
        return (
          missingInCost(cost.value, code === "COST_MISSING")?.code === code
        );
      case "TEXT_MISSING":
      case "UNIT_MISSING":
        return (
          (tab === "cost"
            ? missingInCost(cost.value, false)
            : missingInPrice(price.value, today)
          )?.code === code
        );
      case "PRICE_MISSING":
      case "VALID_UNTIL_NEEDED":
        return missingInPrice(price.value, today)?.code === code;
      case "REASON_MISSING":
        return !reason.trim();
      case "WORDS_MISSING":
        return !reply.trim();
      case "CHANGE_MISSING":
        return !isSaid({ ...said, name: "", poNumber: "" });
      default:
        return undefined;
    }
  });

  const dirty = request.dirty || cost.dirty || price.dirty;
  /** Saves what is typed, as it is. */
  const save = () => {
    if (typing.problem) return Promise.resolve(false);
    if (request.dirty) return saveRequest();
    if (cost.dirty) return saveCost(false);
    if (price.dirty) return savePrice(false);
    return Promise.resolve(true);
  };
  const discard = () => {
    request.discard();
    cost.discard();
    price.discard();
    setReason("");
    setReply("");
    setCostQuestion(null);
    setPriceQuestion(null);
    setSaid(null);
    typing.forget();
    command.clear();
  };
  // Words to somebody go with a step, so saving the numbers would lose them.
  const asked = (text: string | null, action: QuotationAction) =>
    may(action) && Boolean(text?.trim());
  const words =
    reason.trim() !== "" ||
    reply.trim() !== "" ||
    asked(costQuestion, "askContact") ||
    asked(priceQuestion, "askCostMaker") ||
    (may("answer") && isSaid(said));
  useNavigationDraft({
    dirty: dirty || words,
    pending: false,
    discard,
    workflowScope: versionScope(quotationId),
    ...(words ? {} : { save }),
  });

  async function go(next: Tab) {
    if (command.busy || next === tab) return;
    const other =
      (tab === "cost" && cost.dirty && next === "price") ||
      (tab === "price" && price.dirty && next === "cost");
    if (other && !(await save())) return;
    open(next);
  }

  const drafts = [
    { draft: request, mayKeep: may("saveRequest") },
    { draft: cost, mayKeep: may("saveCost") },
    { draft: price, mayKeep: may("savePrice") },
  ];
  const behind = drafts.find(({ draft }) => draft.behind);
  return {
    quotation,
    rights,
    limitBps,
    who,
    format,
    tab,
    go,
    open,
    follow,
    may,
    run,
    writes,
    command,
    typing,
    request,
    cost,
    price,
    dirty,
    save,
    saveRequest,
    saveCost,
    savePrice,
    keepTyped,
    reason,
    setReason,
    reply,
    setReply,
    costQuestion,
    setCostQuestion,
    priceQuestion,
    setPriceQuestion,
    said,
    /** Change what is written down of the customer's answer. */
    say: (change: (now: SaidDraft) => Partial<SaidDraft>) =>
      setSaid((now) => {
        const before =
          now?.versionNo === quotation.versionNo
            ? now
            : nothingSaid(quotation.versionNo);
        return { ...before, ...change(before) };
      }),
    /** It went: nothing of it is typed any more. */
    saidSent: () => setSaid(null),
    decide,
    /** Somebody saved since I started to type. */
    conflict: behind
      ? {
          keep: behind.mayKeep
            ? () => {
                command.clear();
                behind.draft.keepMine();
              }
            : null,
          show: discard,
        }
      : null,
  };
}
export type Desk = ReturnType<typeof useQuotationDesk>;
