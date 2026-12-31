"use client";

import { CircleCheck, CircleX, MessageCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { formatBusinessDate } from "@/lib/dateFormat";
import { cn } from "@/lib/utils";
import {
  bpsText,
  chosenOf,
  dayOf,
  lineOffSatang,
  quantityText,
  satangText,
} from "./paper";
import type { OpenedPage } from "./server";

/** What the paper comes to, in a few lines. */
export function Summary({ paper }: Pick<OpenedPage, "paper">) {
  const t = useTranslations("QuotationPage");
  const locale = useLocale();
  const { lines, money, terms, discount } = paper;
  return (
    <>
      <p>
        <span className="block text-sm text-muted">{t("total")}</span>
        <span className="text-3xl font-semibold tracking-tight tabular-nums">
          {satangText(money.totalSatang)}
        </span>{" "}
        {t("baht")}
      </p>
      <dl className="grid gap-2.5 border-t border-border pt-3 text-sm">
        {lines.map((line, index) => {
          const { eachSatang, ...quantity } = chosenOf(line);
          const off = lineOffSatang(line);
          return (
            <Fact
              key={index}
              name={line.text.split("\n")[0]!}
              more={t(off > 0 ? "lineLess" : "line", {
                quantity: quantityText(quantity),
                unit: line.unit,
                price: satangText(eachSatang ?? 0),
                off: satangText(off),
              })}
              value={satangText(line.netSatang)}
            />
          );
        })}
        {money.offSatang > 0 ? (
          <Fact
            name={`${t("discount")}${discount?.kind === "PERCENT" ? ` ${bpsText(discount.value)}%` : ""}`}
            value={`−${satangText(money.offSatang)}`}
          />
        ) : null}
        {terms.depositBps ? (
          <Fact
            name={`${t("deposit")} ${bpsText(terms.depositBps)}%`}
            value={satangText(money.depositSatang)}
          />
        ) : null}
        {terms.validUntil ? (
          <Fact
            name={t("holds")}
            value={formatBusinessDate(terms.validUntil, locale)}
          />
        ) : null}
      </dl>
    </>
  );
}

function Fact({
  name,
  more,
  value,
}: {
  readonly name: string;
  readonly more?: string;
  readonly value: string;
}) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="min-w-0 wrap-anywhere">
        {name}
        {more ? <span className="block text-xs text-muted">{more}</span> : null}
      </dt>
      <dd className="shrink-0 font-medium tabular-nums">{value}</dd>
    </div>
  );
}

const TONES = {
  YES: [CircleCheck, "text-success"],
  CHANGE: [MessageCircle, "text-link"],
  NO: [CircleX, "text-text"],
} as const;

/** What they said about this version, also after the page is opened again. */
export function Said({
  page: { paper, state },
}: {
  readonly page: OpenedPage;
}) {
  const t = useTranslations("QuotationPage");
  const locale = useLocale();
  const { answer, can, ended } = state;
  if (!answer)
    return can.length ? null : (
      <p className="rounded-lg bg-accent-surface px-3 py-2.5 text-sm text-link">
        {t("working")}
      </p>
    );
  const { kind, name, poNumber, message, wishes = [], at } = answer;
  const [Icon, tone] = TONES[kind];
  const nothingSaid = !message && !wishes.length;
  return (
    <div className="grid gap-1 rounded-lg bg-raised px-3 py-2.5 text-sm">
      <p className={cn("flex items-center gap-2 font-semibold", tone)}>
        <Icon aria-hidden="true" className="size-5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">
          {kind === "YES" && name
            ? t("said.yesBy", { name })
            : kind === "CHANGE" && ended && nothingSaid
              ? t("said.newPrice")
              : t(`said.${kind}`)}
        </span>
      </p>
      <p className="text-muted">
        {[
          formatBusinessDate(dayOf(at), locale),
          poNumber && t("said.po", { number: poNumber }),
        ]
          .filter(Boolean)
          .join(", ")}
      </p>
      {wishes.map(({ position, quantity, eachSatang }) => {
        const words = {
          item: paper.lines[position]?.text.split("\n")[0] ?? "",
          quantity: quantity ? quantityText(quantity) : "",
          price: eachSatang === undefined ? "" : satangText(eachSatang),
        };
        return (
          <p key={position} className="wrap-anywhere">
            {t(
              quantity && eachSatang !== undefined
                ? "said.both"
                : quantity
                  ? "said.quantity"
                  : "said.each",
              words,
            )}
          </p>
        );
      })}
      {message ? (
        <p className="wrap-anywhere whitespace-pre-line">“{message}”</p>
      ) : null}
      {kind === "CHANGE" ? <p>{t("said.answerHere")}</p> : null}
      {kind === "NO" ? <p>{t("said.noAfter")}</p> : null}
    </div>
  );
}
