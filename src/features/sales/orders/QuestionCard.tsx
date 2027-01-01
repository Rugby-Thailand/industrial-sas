"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { cn } from "@/lib/utils";
import { costOfQuantity, shareBps } from "../../../../convex/model/sales/money";
import {
  amountOf,
  paysEach,
  QUESTIONS,
  type Choice,
} from "../../../../convex/model/sales/orders";
import { firstDeposit } from "../../../../convex/model/sales/orderSums";
import { AskBox } from "../DeskBar";
import { bpsText, quantityText, satangText } from "../numbers";
import { LOW } from "../parts";
import { orderWrites, type OrderQuestion } from "./orderApi";
import {
  AnswerDate,
  AnswerDays,
  AnswerDiscount,
  AnswerMake,
  AnswerPrice,
  type Given,
} from "./AnswerFields";
import { AnswerDeposit, LowPriceFacts } from "./ApproverAnswers";
import { discountText, useAnswerWords } from "./useAnswerWords";
import { useOrderCommand } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/** What two sides say, next to each other. */
function Side({
  label,
  value,
  note,
  bad = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly note?: string | null;
  readonly bad?: boolean;
}) {
  return (
    <div className="min-w-0 flex-1 rounded-md bg-raised px-2.5 py-1.5">
      <div className="text-xs leading-[1.125rem] text-muted">{label}</div>
      <div className="font-semibold wrap-anywhere tabular-nums">{value}</div>
      {note ? (
        <div className={cn("text-xs", bad ? "text-danger" : "text-muted")}>
          {note}
        </div>
      ) : null}
    </div>
  );
}

/**
 * One question. Who may answer has the choices the server gives them as
 * buttons, one tap each; the others see with whom it is and since when.
 */
export function QuestionCard({
  desk,
  question,
  changes = false,
  onDone,
}: {
  readonly desk: OrderDesk;
  readonly question: OrderQuestion;
  /** An answer that was given is given again. */
  readonly changes?: boolean;
  readonly onDone?: () => void;
}) {
  const t = useTranslations("SalesOrders.question");
  const app = useTranslations("SalesOrders");
  const { order, format, who, rights, item, toAsk } = desk;
  const {
    kind,
    key,
    choices,
    price,
    day,
    discount,
    send,
    credit,
    state,
    asked,
  } = question;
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
  const [other, setOther] = useState(false);
  const [refuses, setRefuses] = useState(false);
  const [why, setWhy] = useState("");
  const { orderId, lines } = order;
  const line = lines.find(({ no }) => no === question.line);
  const priced = order.offer?.lines.find((one) => one.line === question.line);
  const cost = order.costs?.find((one) => one.line === question.line);

  const done = () => {
    onDone?.();
    desk.land();
  };
  const give = (choice: Choice, given: Given = {}) =>
    void command.run(
      choice,
      [question.revision, choice, given],
      (requestId) =>
        answerIt({
          requestId,
          orderId,
          key,
          expectedRevision: question.revision,
          choice,
          ...given,
        }),
      done,
    );
  /** "18% profit", for who may see it. */
  const profitAt = (eachSatang: number) => {
    const costs = line && cost ? costOfQuantity(line.quantity, cost) : null;
    if (!line || costs === null) return null;
    const pays = Math.round(
      (eachSatang * line.quantity.units) / 10 ** line.quantity.scale,
    );
    const bps = shareBps(pays - costs, pays);
    return bps === null
      ? null
      : {
          text: t("profitOf", {
            amount: satangText(pays - costs),
            percent: bpsText(bps, 1),
          }),
          bad: bps < (order.profit?.limitBps ?? 0),
        };
  };
  const side = (label: string, eachSatang: number) => {
    const profit = profitAt(eachSatang);
    return (
      <Side
        label={label}
        value={satangText(eachSatang)}
        note={profit?.text ?? null}
        bad={profit?.bad ?? false}
      />
    );
  };
  const from = price?.from?.number;
  const agreedBps = order.offer?.terms.depositBps;

  const facts: ReactNode = (() => {
    switch (kind) {
      case "PRICE_DIFFERS":
      case "PRICE_NEEDED": {
        const { theirSatang, ourSatang, madeFor } = price ?? {};
        // What one cost with the number our price was made for; 0 is a price.
        const was =
          priced?.known && madeFor
            ? paysEach(priced.known, amountOf(madeFor))
            : ourSatang;
        return (
          <>
            {theirSatang === undefined && ourSatang === undefined ? (
              <p className="text-sm text-muted">
                {line
                  ? t("noPriceYet", {
                      quantity: `${quantityText(line.quantity)} ${line.unit}`,
                    })
                  : null}
              </p>
            ) : (
              <div className="flex gap-2">
                {theirSatang === undefined
                  ? null
                  : side(t("theyWrote"), theirSatang)}
                {ourSatang === undefined
                  ? null
                  : side(from ?? t("weQuoted"), ourSatang)}
              </div>
            )}
            {madeFor && was !== undefined && line ? (
              <p className="text-xs text-muted">
                {t("madeFor", {
                  quantity: `${quantityText(madeFor)} ${line.unit}`,
                  price: satangText(was),
                  now: `${quantityText(line.quantity)} ${line.unit}`,
                })}
              </p>
            ) : null}
          </>
        );
      }
      case "NEW_ITEM":
        return (
          <p className="text-sm text-muted">
            {t("lastPrice", {
              price: satangText(price?.ourSatang ?? 0),
              number: from ?? "",
            })}
            {(() => {
              const profit = profitAt(price?.ourSatang ?? 0);
              return profit ? `, ${profit.text}` : "";
            })()}
          </p>
        );
      case "DISCOUNT":
        return (
          <p className="text-sm text-muted">
            {t("discountWas", {
              discount: discount ? discountText(discount) : "",
            })}
          </p>
        );
      case "DAY":
        return (
          <>
            <div className="flex gap-2">
              <Side
                label={t("theyWrote")}
                value={day ? format.weekday(day.theirs) : ""}
              />
              <Side
                label={t(desk.changing ? "weAgreed" : "weQuoted")}
                value={day ? format.weekday(day.ours) : ""}
              />
            </div>
            <p className="text-xs text-muted">
              {lines
                .flatMap((one) =>
                  one.deliveries
                    .filter(({ wantedOn }) => wantedOn === day?.theirs)
                    .map(({ quantity }) =>
                      t("pieces", {
                        quantity: `${quantityText(quantity)} ${one.unit}`,
                        item: item(one.no),
                      }),
                    ),
                )
                .join(", ")}
            </p>
          </>
        );
      case "SEND":
        return send ? (
          <div className="text-sm">
            <p>
              {t("sendOn", {
                quantity: `${quantityText(send.quantity)} ${line?.unit ?? ""}`,
                day: format.weekday(send.on),
              })}
            </p>
            {send.place ? <p className="text-muted">{send.place}</p> : null}
          </div>
        ) : null;
      case "DAYS":
        return other ? null : (
          <ul className="grid gap-0.5 text-sm">
            {lines.flatMap((one) =>
              one.deliveries
                .filter(({ on }) => on !== undefined)
                .map(({ no, quantity, on }) => (
                  <li key={no} className="flex justify-between gap-3">
                    <span className="min-w-0 wrap-anywhere">
                      {t("pieces", {
                        quantity: `${quantityText(quantity)} ${one.unit}`,
                        item: item(one.no),
                      })}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums">
                      {format.weekday(on!)}
                    </span>
                  </li>
                )),
            )}
          </ul>
        );
      case "LOW_PRICE":
        return <LowPriceFacts desk={desk} question={question} />;
      case "CREDIT":
        return credit ? (
          <p className="text-sm text-muted">
            {t(credit.overSatang > 0 ? "owes" : "owesMany", {
              owed: satangText(credit.owedSatang),
              total: satangText(credit.owedSatang + credit.totalSatang),
              limit: satangText(credit.limitSatang),
              over: satangText(credit.overSatang),
            })}
          </p>
        ) : null;
      case "MAKE":
        return (
          <p className="text-sm text-muted">
            {line ? `${quantityText(line.quantity)} ${line.unit}` : null}
          </p>
        );
    }
  })();

  const label = (choice: Choice): string => {
    switch (choice) {
      case "NO_JOB":
        return t("nothingToMake");
      case "ALLOW":
        return t(kind === "CREDIT" ? "allowCredit" : "allowPrice");
      case "REFUSE":
        return t("refusePrice");
      case "DEPOSIT":
        // Once answered, the agreed percent is not sent apart from the answer.
        return question.answer
          ? t("depositFirst")
          : t("askDeposit", { percent: bpsText(firstDeposit(agreedBps)) });
      case "TAKE":
        return kind === "DAY"
          ? t("yesDay", { day: day ? format.weekday(day.theirs) : "" })
          : kind === "SEND"
            ? t("yesDay", { day: send ? format.weekday(send.on) : "" })
            : t("take", { price: satangText(price?.theirSatang ?? 0) });
      case "KEEP":
        switch (kind) {
          case "DAY":
            return t("keep", { value: day ? format.weekday(day.ours) : "" });
          case "DAYS":
            return t("yesAll");
          case "DISCOUNT":
            return t("keep", {
              value: discount ? discountText(discount) : "",
            });
          case "PRICE_DIFFERS":
            return t("keep", { value: satangText(price?.ourSatang ?? 0) });
          default:
            return t("use", { price: satangText(price?.ourSatang ?? 0) });
        }
      case "OTHER":
        return kind === "DAY" || kind === "SEND"
          ? t("otherDay")
          : kind === "DAYS"
            ? t("changeDay")
            : kind === "DISCOUNT"
              ? t("otherDiscount")
              : t("otherPrice");
    }
  };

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

  return (
    <section
      aria-label={words.title(question, item(question.line))}
      data-testid={`order-question-${kind}`}
      {...(desk.isMine(question) && { "data-land": true, tabIndex: -1 })}
      className={cn(
        "grid gap-2 rounded-lg border border-border p-3",
        desk.isMine(question) &&
          "border-l-[3px] border-badge-warning/70 border-l-badge-warning",
      )}
    >
      <div>
        <h2 className="text-sm font-semibold wrap-anywhere">
          {words.title(question, item(question.line))}
        </h2>
        {state === "ASKED" && asked ? (
          <p className="text-xs text-muted">
            {rights.has(step)
              ? t("askedBy", { name: asked.by, when: format.when(asked.at) })
              : t("withSince", { name, when: format.when(asked.at) })}
          </p>
        ) : null}
      </div>
      {facts}
      {typed}
      {refuses ? (
        <AskBox
          id={`why-not-${key}`}
          label={t("whyNot")}
          value={why}
          onChange={setWhy}
          send={label("REFUSE")}
          pending={command.doing("REFUSE")}
          disabled={command.busy}
          cancel={app("cancel")}
          onCancel={() => setRefuses(false)}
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
                  choice === "REFUSE" ? setRefuses(true) : give(choice)
                }
              >
                {label(choice)}
              </Button>
            ))}
          {otherDeposit ? (
            <AnswerDeposit
              command={command}
              first={question.answer?.depositBps ?? firstDeposit(agreedBps)}
              least={question.answer ? 0 : (agreedBps ?? 0)}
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
              onClick={() => setOther(true)}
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
          {changes ? (
            <Button
              type="button"
              variant="ghost"
              className={LOW}
              disabled={command.busy}
              onClick={onDone}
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
