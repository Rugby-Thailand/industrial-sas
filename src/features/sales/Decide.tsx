"use client";

import { useTranslations } from "next-intl";
import { useId, useRef } from "react";

import { DescriptionList } from "@/components/ui/DescriptionList";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { shareBps, WHOLE_BPS } from "../../../convex/model/sales/money";
import {
  QUOTATION_LIMITS as LIMITS,
  replacesCost,
} from "../../../convex/model/sales/quotations";
import { CostNote } from "./CostNote";
import { DeskBar, StepButton } from "./DeskBar";
import { bahtText, bpsText, quantityText, satangText } from "./numbers";
import { BarFigure, LOW_FIELD, Named } from "./parts";
import { underByEarly, underByOther } from "./priceDraft";
import {
  chosenQuantity,
  lineSums,
  offeredFor,
  otherQuantities,
} from "./priceLine";
import { useLineFacts } from "./useLineFacts";
import { firstName } from "./salesAccess";
import type { QuotationDetail } from "./salesApi";
import type { Desk } from "./useQuotationDesk";

const signed = (value: number, text: string) => (value < 0 ? `−${text}` : text);

/**
 * All a Price approver needs for a yes or a no, on one screen. Who asks and
 * why is right above it, in the band, and then what the Cost maker said.
 */
export function Decide({
  desk,
  profit,
}: {
  readonly desk: Desk;
  readonly profit: NonNullable<QuotationDetail["profit"]>;
}) {
  const t = useTranslations("Sales.decide");
  const price = useTranslations("Sales.price");
  const id = useId();
  const words = useRef<HTMLTextAreaElement>(null);
  const { quotation, command, reply, setReply } = desk;
  // What it was held against, which is not always what counts for the reader.
  const { limitBps } = profit;
  const { offer, request, lowPrice } = quotation;
  const draft = desk.price.value;
  const { lines } = draft;
  const { earlyBps, earlyDays } = draft.terms;
  const facts = useLineFacts(limitBps, earlyBps);
  const asker = firstName(lowPrice?.by ?? "");
  const { profitSatang, marginBps, costSatang, baseSatang } = profit;
  const loses = profitSatang < 0;
  // Only the discount for paying early takes it under: say what is left then.
  const early = underByEarly(draft, limitBps);
  const earlyBase = Math.round(baseSatang * (1 - (earlyBps ?? 0) / WHOLE_BPS));
  const earlyShare = early ? shareBps(earlyBase - costSatang, earlyBase) : null;
  return (
    <>
      <div className="grid gap-4">
        <CostNote quotation={quotation} />
        {replacesCost(profit.costLineTaken, lines) ? (
          <p className="text-sm text-warning">{price("replaced")}</p>
        ) : null}
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border">
          <div className="min-w-0 bg-accent-surface px-2.5 py-2 text-link">
            <p className="text-xs font-semibold">{t("beforeTax")}</p>
            <p className="text-2xl font-semibold tracking-tight tabular-nums">
              {bahtText(offer?.money.netSatang ?? baseSatang)}
            </p>
          </div>
          <div
            className={cn(
              "min-w-0 px-2.5 py-2",
              loses
                ? "bg-danger-surface text-danger"
                : "bg-warning-surface text-warning",
            )}
          >
            <p className="text-xs font-semibold">
              {t(loses ? "weLose" : "weKeep")}
            </p>
            <p className="text-2xl font-semibold tracking-tight tabular-nums">
              {bahtText(Math.abs(profitSatang))}
            </p>
          </div>
        </div>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {lines.map((line, index) => {
            const { math, net } = facts(line);
            const { lowestSatang, paysSatang } = lineSums(
              line,
              limitBps,
              earlyBps,
            );
            // The paper offers these too, and they leave less than the limit.
            const low = otherQuantities(line).flatMap((place) => {
              const other = offeredFor(line, place);
              const sums = lineSums(other, limitBps, earlyBps);
              return sums.under ? [{ place, other, sums }] : [];
            });
            return (
              <li
                key={line.lineId ?? index}
                className="flex items-start gap-3 px-2.5 py-2 text-sm"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold wrap-anywhere">
                    {line.text.split("\n")[0]}
                  </span>
                  <span className="block text-xs text-muted tabular-nums">
                    {paysSatang === null
                      ? math
                      : `${quantityText(chosenQuantity(line))} × ${satangText(paysSatang)}`}
                    {lowestSatang === null
                      ? null
                      : `, ${t("lowest", { price: satangText(lowestSatang) })}`}
                  </span>
                  {low.map(({ place, other, sums }) => (
                    <span
                      key={place}
                      className="block text-xs text-warning tabular-nums"
                    >
                      {t("alsoFor", {
                        amount: `${quantityText(chosenQuantity(other))} × ${satangText(sums.paysSatang)}`,
                      })}
                      {sums.lowestSatang === null
                        ? null
                        : `, ${t("lowest", { price: satangText(sums.lowestSatang) })}`}
                    </span>
                  ))}
                </span>
                <span className="shrink-0 font-semibold tabular-nums">
                  {net}
                </span>
              </li>
            );
          })}
        </ul>
        <DescriptionList
          layout="lines"
          className="tabular-nums [&_dd]:font-semibold [&_dl>div]:min-h-9 [&_dl>div]:py-1.5"
          items={[
            {
              label: t("share"),
              value: (
                <span className={cn(loses && "text-danger")}>
                  {marginBps === null
                    ? t("limit", { limit: bpsText(limitBps) })
                    : t("shareAndLimit", {
                        share: signed(
                          marginBps,
                          bpsText(Math.abs(marginBps), 1),
                        ),
                        limit: bpsText(limitBps),
                      })}
                </span>
              ),
            },
            ...(earlyShare === null
              ? []
              : [
                  {
                    label: t("ifEarly"),
                    value: `${signed(earlyShare, bpsText(Math.abs(earlyShare), 1))}%`,
                  },
                ]),
            { label: price("cost"), value: bahtText(costSatang) },
            ...(earlyBps
              ? [
                  {
                    label: t("early"),
                    value: !earlyDays
                      ? `${bpsText(earlyBps)}%`
                      : t("earlyIn", {
                          percent: bpsText(earlyBps),
                          days: earlyDays,
                        }),
                  },
                ]
              : []),
            ...(request.hopedSatang === undefined
              ? []
              : [{ label: t("hope"), value: satangText(request.hopedSatang) }]),
          ]}
        />
        {early ? (
          <p className="text-sm text-warning">{price("withEarly")}</p>
        ) : null}
        {underByOther(draft, limitBps) ? (
          <p className="text-sm text-warning">{price("withOther")}</p>
        ) : null}
        {profit.linesWithoutCost > 0 ? (
          <p className="text-xs text-muted">
            {price("withoutCost", { count: profit.linesWithoutCost })}
          </p>
        ) : null}
        <Named id={`${id}-words`} label={t("words", { name: asker })}>
          <Textarea
            ref={words}
            id={`${id}-words`}
            rows={1}
            maxLength={LIMITS.text}
            className={LOW_FIELD}
            aria-invalid={command.failure?.field === "words" || undefined}
            value={reply}
            onChange={(event) => setReply(event.target.value)}
          />
        </Named>
      </div>
      <DeskBar
        desk={desk}
        figure={
          offer ? (
            <BarFigure
              value={satangText(offer.money.totalSatang)}
              label={price("withTax")}
            />
          ) : undefined
        }
      >
        <StepButton
          desk={desk}
          name="no"
          onClick={() => {
            if (reply.trim() === "") words.current?.focus();
            void desk.decide(false);
          }}
        >
          {t("no")}
        </StepButton>
        <StepButton
          desk={desk}
          name="yes"
          main
          onClick={() => void desk.decide(true)}
        >
          {t("yes")}
        </StepButton>
      </DeskBar>
    </>
  );
}
