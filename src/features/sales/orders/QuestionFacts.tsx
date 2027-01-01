"use client";

import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import {
  amountOf,
  paysEach,
  type Choice,
} from "../../../../convex/model/sales/orders";
import { firstDeposit } from "../../../../convex/model/sales/orderSums";
import { bpsText, quantityText, satangText } from "../numbers";
import { LowPriceFacts } from "./ApproverAnswers";
import type { OrderQuestion } from "./orderApi";
import { discountText } from "./useAnswerWords";
import type { OrderDesk } from "./useOrderDesk";

export type ProfitDisplay = {
  readonly text: string;
  readonly bad: boolean;
} | null;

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

/** Button label for each server choice of a question. */
export function useChoiceLabel(desk: OrderDesk, question: OrderQuestion) {
  const t = useTranslations("SalesOrders.question");
  const { order, format } = desk;
  const { kind, price, day, discount, send } = question;
  const agreedBps = order.offer?.terms.depositBps;

  return (choice: Choice): string => {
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
}

/** The facts shown inside a question card, specific to each question kind. */
export function QuestionFacts({
  desk,
  question,
  profitAt,
  hidesDays,
}: {
  readonly desk: OrderDesk;
  readonly question: OrderQuestion;
  readonly profitAt: (eachSatang: number) => ProfitDisplay;
  /** Hide the read-only list of days while the planner edits them inline. */
  readonly hidesDays: boolean;
}) {
  const t = useTranslations("SalesOrders.question");
  const { order, format, item } = desk;
  const { kind, price, day, discount, send, credit } = question;
  const { lines } = order;
  const line = lines.find(({ no }) => no === question.line);
  const priced = order.offer?.lines.find((one) => one.line === question.line);
  const from = price?.from?.number;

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
    case "NEW_ITEM": {
      const profit = profitAt(price?.ourSatang ?? 0);
      return (
        <p className="text-sm text-muted">
          {t("lastPrice", {
            price: satangText(price?.ourSatang ?? 0),
            number: from ?? "",
          })}
          {profit ? `, ${profit.text}` : ""}
        </p>
      );
    }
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
      return hidesDays ? null : (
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
}
