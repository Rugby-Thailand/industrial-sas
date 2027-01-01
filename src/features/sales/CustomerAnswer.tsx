"use client";

import { useTranslations } from "next-intl";

import { ChangeList } from "@/components/ui/ChangeList";
import type { Decimal } from "../../../convex/model/procurement/money";
import { quantityText, satangText } from "./numbers";
import { chosenQuantity, lineSums } from "./priceLine";
import type { Desk } from "./useQuotationDesk";

/** What the customer said, by whom, and their numbers next to ours. */
export function CustomerAnswer({ desk }: { readonly desk: Desk }) {
  const t = useTranslations("Sales.answer");
  const { quotation, format, limitBps } = desk;
  const { answer, versionNo, customer } = quotation;
  if (!answer || answer.versionNo !== versionNo) return null;
  const { kind, name, by, byLink, at, poNumber, message, wishes = [] } = answer;
  const who = name ?? customer.name;
  const numbers = (
    quantity: Decimal | undefined,
    eachSatang: number | undefined,
  ) =>
    [
      ...(quantity ? [quantityText(quantity)] : []),
      ...(eachSatang === undefined
        ? []
        : [t("each", { price: satangText(eachSatang) })]),
    ].join("\n");
  return (
    <section
      aria-label={t("title")}
      data-testid="sales-answer"
      className="grid gap-2 rounded-lg border border-border px-3 py-2.5 text-sm"
    >
      <div>
        <p className="font-semibold wrap-anywhere">{t(kind, { name: who })}</p>
        <p className="text-muted">
          {byLink
            ? t("byLink", { when: format.when(at) })
            : t("byHand", { when: format.when(at), name: by })}
        </p>
      </div>
      {poNumber ? (
        <p>
          {t("poNumber")}{" "}
          <span className="font-semibold wrap-anywhere">{poNumber}</span>
        </p>
      ) : null}
      {message ? (
        <p className="rounded-lg bg-raised px-3 py-2 wrap-anywhere whitespace-pre-line">
          {message}
        </p>
      ) : null}
      <ChangeList
        label={t("wishes")}
        beforeLabel={t("ours")}
        afterLabel={t("theirs")}
        className="tabular-nums"
        changes={wishes.map(({ position, quantity, eachSatang }) => {
          const line = desk.price.value.lines[position];
          return {
            id: String(position),
            label: line?.text.split("\n")[0] ?? "—",
            // Only what they want to be different.
            before: line
              ? numbers(
                  quantity && chosenQuantity(line),
                  eachSatang === undefined
                    ? undefined
                    : lineSums(line, limitBps).paysSatang,
                )
              : "—",
            after: numbers(quantity, eachSatang),
          };
        })}
      />
    </section>
  );
}
