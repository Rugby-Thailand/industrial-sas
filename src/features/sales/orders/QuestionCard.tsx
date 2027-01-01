"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { cn } from "@/lib/utils";
import { QUESTIONS, type Choice } from "../../../../convex/model/sales/orders";
import { firstDeposit } from "../../../../convex/model/sales/orderSums";
import { AskBox } from "../DeskBar";
import { bpsText, satangText } from "../numbers";
import { LOW } from "../parts";
import {
  AnswerDate,
  AnswerDays,
  AnswerDiscount,
  AnswerMake,
  AnswerPrice,
  type Given,
} from "./AnswerFields";
import { AnswerDeposit } from "./ApproverAnswers";
import { orderWrites, type OrderQuestion } from "./orderApi";
import { lineProfit } from "./orderModel";
import { QuestionFacts, useChoiceLabel } from "./QuestionFacts";
import { useAnswerWords } from "./useAnswerWords";
import { useOrderCommand } from "./useOrderCommand";
import type { OrderDesk, QuestionDraft } from "./useOrderDesk";

/**
 * One question. Who may answer has the choices the server gives them as
 * buttons, one tap each; the others see with whom it is and since when.
 */
export function QuestionCard({
  desk,
  question,
  changes = false,
  onReopen,
  onDone,
}: {
  readonly desk: OrderDesk;
  readonly question: OrderQuestion;
  /** An answer that was given is given again. */
  readonly changes?: boolean;
  /** Opens an answer of another role again instead of replacing it here. */
  readonly onReopen?: () => void;
  readonly onDone?: () => void;
}) {
  const t = useTranslations("SalesOrders.question");
  const app = useTranslations("SalesOrders");
  const { order, format, who, rights, item, toAsk } = desk;
  const { kind, key, choices, state, asked } = question;
  const { step } = QUESTIONS[kind];
  const command = useOrderCommand(
    `${order.orderId}:${key}`,
    order.lines,
    item(question.line),
  );
  const answerIt = useMutation(orderWrites.answer);
  const ask = useMutation(orderWrites.ask);
  const askNewPrice = useMutation(orderWrites.askNewPrice);
  const words = useAnswerWords(format, order.lines);
  const label = useChoiceLabel(desk, question);
  const qDraft = desk.questionDraft(key);
  const updateDraft = (change: (now: QuestionDraft) => QuestionDraft) =>
    desk.setQuestionDraft(key, change);
  const other = qDraft.other ?? false;
  const refuses = qDraft.refuses ?? false;
  const why = qDraft.why ?? "";
  const { orderId, lines } = order;
  const line = lines.find(({ no }) => no === question.line);
  const cost = order.costs?.find((one) => one.line === question.line);

  const done = () => {
    desk.clearQuestionDraft(key);
    onDone?.();
    desk.land();
  };
  const give = (choice: Choice, given: Given = {}) =>
    void command.write(
      { orderId, revision: question.revision },
      choice,
      { key, choice, ...given },
      answerIt,
      done,
    );
  /** "18% profit", for who may see it. */
  const profitAt = (eachSatang: number) => {
    const result = line
      ? lineProfit(line.quantity, eachSatang, cost, order.profit?.limitBps ?? 0)
      : null;
    return result
      ? {
          text: t(result.profitSatang < 0 ? "lossOf" : "profitOf", {
            amount: satangText(Math.abs(result.profitSatang)),
            percent: bpsText(Math.abs(result.bps), 1),
          }),
          bad: result.bad,
        }
      : null;
  };
  const agreedBps = order.offer?.agreedDepositBps;

  const fields = {
    command,
    give: (given: Given) => give("OTHER", given),
    desk,
    question,
    profitAt,
  };
  // Nothing to choose from: the field itself is the question.
  const onlyOther = choices.length === 1 && choices[0] === "OTHER";
  // Another percent than the one filled in is the Price approver's.
  const otherDeposit = choices.includes("DEPOSIT") && rights.has("APPROVE");
  const typed =
    choices.includes("OTHER") && (other || onlyOther || kind === "MAKE") ? (
      kind === "DAY" || kind === "SEND" ? (
        <AnswerDate {...fields} />
      ) : kind === "DAYS" ? (
        <AnswerDays {...fields} />
      ) : kind === "MAKE" ? (
        <AnswerMake {...fields} />
      ) : kind === "DISCOUNT" ? (
        <AnswerDiscount {...fields} />
      ) : (
        <AnswerPrice {...fields} autoFocus={other} />
      )
    ) : null;
  const asksRole =
    state === "NEW" && toAsk.includes(question) && toAsk.length > 1;
  const contactAsks =
    kind === "NEW_ITEM" &&
    state !== "ANSWERED" &&
    desk.may("ask") &&
    !rights.has("PRICE") &&
    question.line !== undefined;
  const name = who(step).name;
  const title = words.title(question, item(question.line));

  return (
    <section
      aria-label={title}
      data-testid={`order-question-${kind}`}
      {...(desk.isMine(question) && { "data-land": true, tabIndex: -1 })}
      className={cn(
        "grid gap-2 rounded-lg border border-border p-3",
        desk.isMine(question) &&
          "border-l-[3px] border-badge-warning/70 border-l-badge-warning",
      )}
    >
      <div>
        <h2 className="text-sm font-semibold wrap-anywhere">{title}</h2>
        {state === "ASKED" && asked ? (
          <p className="text-xs text-muted">
            {rights.has(step)
              ? t("askedBy", { name: asked.by, when: format.when(asked.at) })
              : t("withSince", { name, when: format.when(asked.at) })}
          </p>
        ) : null}
      </div>
      <QuestionFacts
        desk={desk}
        question={question}
        profitAt={profitAt}
        hidesDays={other}
      />
      {typed}
      {refuses ? (
        <AskBox
          id={`why-not-${key}`}
          label={t("whyNot")}
          value={why}
          onChange={(next) => updateDraft((now) => ({ ...now, why: next }))}
          send={label("REFUSE")}
          pending={command.doing("REFUSE")}
          disabled={command.busy}
          cancel={app("cancel")}
          onCancel={() =>
            updateDraft(({ refuses: _, why: _w, ...rest }) => rest)
          }
          onSend={() => give("REFUSE", { words: why })}
        />
      ) : null}
      {refuses ? null : choices.length > 0 ||
        asksRole ||
        contactAsks ||
        changes ? (
        <div className="flex flex-wrap gap-2">
          {choices
            .filter(
              (choice) =>
                choice !== "OTHER" && !(choice === "DEPOSIT" && otherDeposit),
            )
            .map((choice) => (
              <Button
                key={choice}
                type="button"
                variant="outline"
                className={LOW}
                disabled={command.busy}
                pending={command.doing(choice)}
                pendingLabel={app("saving")}
                onClick={() =>
                  choice === "REFUSE"
                    ? updateDraft((now) => ({ ...now, refuses: true }))
                    : give(choice)
                }
              >
                {label(choice)}
              </Button>
            ))}
          {otherDeposit ? (
            <AnswerDeposit
              command={command}
              first={question.answer?.depositBps ?? firstDeposit(agreedBps)}
              least={agreedBps ?? 0}
              value={qDraft.deposit}
              onChange={(deposit) =>
                updateDraft((now) => ({ ...now, deposit }))
              }
              give={(depositBps) => give("DEPOSIT", { depositBps })}
            />
          ) : null}
          {kind === "CREDIT" && rights.has("APPROVE") ? (
            <Button
              type="button"
              variant="ghost"
              className={LOW}
              onClick={() => desk.setLimits(true)}
            >
              {t("creditLimit")}
            </Button>
          ) : null}
          {kind === "DISCOUNT" && choices.includes("OTHER") ? (
            <Button
              type="button"
              variant="outline"
              className={LOW}
              disabled={command.busy}
              onClick={() =>
                give("OTHER", { discount: { kind: "PERCENT", value: 0 } })
              }
            >
              {t("noDiscount")}
            </Button>
          ) : null}
          {choices.includes("OTHER") && !typed ? (
            <Button
              type="button"
              variant="ghost"
              className={LOW}
              disabled={command.busy}
              onClick={() => updateDraft((now) => ({ ...now, other: true }))}
            >
              {label("OTHER")}
            </Button>
          ) : null}
          {asksRole ? (
            <Button
              type="button"
              variant="outline"
              className={LOW}
              disabled={command.busy}
              pending={command.doing("ask")}
              pendingLabel={app("saving")}
              onClick={() =>
                void command.run(
                  "ask",
                  key,
                  (requestId) => ask({ requestId, orderId, keys: [key] }),
                  desk.land,
                )
              }
            >
              {t("ask", { name })}
            </Button>
          ) : null}
          {contactAsks ? (
            <Button
              type="button"
              variant="outline"
              className={LOW}
              disabled={command.busy}
              pending={command.doing("askPrice")}
              pendingLabel={app("saving")}
              onClick={() =>
                void command.run(
                  "askPrice",
                  question.line,
                  (requestId) =>
                    askNewPrice({ requestId, orderId, line: question.line! }),
                  desk.land,
                )
              }
            >
              {t("askPrice", { name: who("PRICE").name })}
            </Button>
          ) : null}
          {changes && onReopen ? (
            <Button
              type="button"
              variant="outline"
              className={LOW}
              disabled={command.busy || desk.command.busy}
              pending={desk.command.doing(`reopen:${key}`)}
              pendingLabel={app("saving")}
              onClick={onReopen}
            >
              {t("askAgain")}
            </Button>
          ) : null}
          {changes ? (
            <Button
              type="button"
              variant="ghost"
              className={LOW}
              disabled={command.busy || desk.command.busy}
              onClick={() => {
                desk.clearQuestionDraft(key);
                onDone?.();
              }}
            >
              {app("cancel")}
            </Button>
          ) : null}
        </div>
      ) : null}
      <ErrorNotice message={command.failure?.message ?? null} />
    </section>
  );
}
