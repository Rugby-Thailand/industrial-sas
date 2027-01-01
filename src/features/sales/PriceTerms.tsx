"use client";

import { CalendarDays } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Disclosure } from "@/components/ui/Disclosure";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { WHOLE_BPS } from "../../../convex/model/sales/money";
import { QUOTATION_LIMITS as LIMITS } from "../../../convex/model/sales/quotations";
import { FieldProblem } from "./FieldProblem";
import { bpsText, readBps } from "./numbers";
import { LOW_FIELD, Named } from "./parts";
import type { QuotationTerms } from "./salesApi";
import type { Desk } from "./useQuotationDesk";

/** "Pay in 30 days, 30% deposit, deliver 15 Jan" */
export function useTermsText() {
  const t = useTranslations("Sales.terms");
  return (
    { paymentDays, depositBps, deliveryOn }: QuotationTerms,
    day: Desk["format"]["day"],
  ) =>
    [
      paymentDays === 0 ? t("payNow") : t("payIn", { days: paymentDays }),
      ...(depositBps ? [t("depositOf", { percent: bpsText(depositBps) })] : []),
      ...(deliveryOn ? [t("deliver", { day: day(deliveryOn) })] : []),
    ].join(", ");
}

/** When they pay and when it comes: one sentence until it is opened. */
export function PriceTerms({
  desk,
  idBase,
}: {
  readonly desk: Desk;
  readonly idBase: string;
}) {
  const t = useTranslations("Sales.terms");
  const text = useTermsText();
  const { price, typing, command, format } = desk;
  const { terms, note } = price.value;
  const missing = command.failure?.field === "terms.validUntil";
  const [open, setOpen] = useState(false);
  const put = (change: {
    [Key in keyof QuotationTerms]?: QuotationTerms[Key] | undefined;
  }) =>
    price.set((now) => ({
      ...now,
      terms: Object.fromEntries(
        Object.entries({ ...now.terms, ...change }).filter(
          ([, value]) => value !== undefined,
        ),
      ) as unknown as QuotationTerms,
    }));
  const id = (name: string) => `${idBase}-terms-${name}`;
  const share = (
    name: "depositBps" | "earlyBps" | "toleranceBps",
    most: number,
  ) =>
    typing.field(
      id(name),
      terms[name] ? bpsText(terms[name]) : "",
      (typed) => {
        if (typed.trim() === "") {
          put({ [name]: undefined });
          return null;
        }
        const value = readBps(typed);
        if (value === null) return "NOT_A_NUMBER";
        if (value > most)
          return { code: "TOO_MUCH", most: `${bpsText(most)}%` };
        put({ [name]: value || undefined });
        return null;
      },
      price.snapshot,
    );
  const days = (name: "paymentDays" | "earlyDays") =>
    typing.field(
      id(name),
      terms[name] === undefined ? "" : String(terms[name]),
      (typed) => {
        if (typed.trim() === "" && name === "earlyDays") {
          put({ earlyDays: undefined });
          return null;
        }
        if (!/^\d+$/u.test(typed.trim())) return "NOT_A_NUMBER";
        const value = Number(typed);
        if (value > LIMITS.paymentDays)
          return { code: "TOO_MUCH", most: String(LIMITS.paymentDays) };
        put({ [name]: value });
        return null;
      },
      price.snapshot,
    );
  const number = cn(LOW_FIELD, "tabular-nums");
  return (
    <Disclosure
      label={text(terms, format.day)}
      icon={CalendarDays}
      open={open || missing}
      onToggle={setOpen}
    >
      <div data-fields="" className="grid gap-3">
        <div className="grid grid-cols-2 gap-2.5">
          <Named id={id("paymentDays")} label={t("payWithin")}>
            <Input className={number} {...days("paymentDays")} />
            <FieldProblem desk={desk} idBase={id("paymentDays")} />
          </Named>
          <Named id={id("depositBps")} label={t("deposit")}>
            <Input className={number} {...share("depositBps", WHOLE_BPS)} />
            <FieldProblem desk={desk} idBase={id("depositBps")} />
          </Named>
          <Named id={id("deliveryOn")} label={t("delivery")}>
            <Input
              id={id("deliveryOn")}
              type="date"
              className={LOW_FIELD}
              value={terms.deliveryOn ?? ""}
              onChange={(event) =>
                put({ deliveryOn: event.target.value || undefined })
              }
            />
          </Named>
          <Named id={id("validUntil")} label={t("validUntil")}>
            <Input
              id={id("validUntil")}
              type="date"
              className={LOW_FIELD}
              aria-invalid={missing || undefined}
              min={format.today}
              value={terms.validUntil ?? ""}
              onChange={(event) =>
                put({ validUntil: event.target.value || undefined })
              }
            />
          </Named>
          <Named id={id("earlyBps")} label={t("early")}>
            <Input className={number} {...share("earlyBps", WHOLE_BPS)} />
            <FieldProblem desk={desk} idBase={id("earlyBps")} />
          </Named>
          <Named id={id("earlyDays")} label={t("earlyDays")}>
            <Input className={number} {...days("earlyDays")} />
            <FieldProblem desk={desk} idBase={id("earlyDays")} />
          </Named>
          <Named id={id("toleranceBps")} label={t("tolerance")}>
            <Input className={number} {...share("toleranceBps", WHOLE_BPS)} />
            <FieldProblem desk={desk} idBase={id("toleranceBps")} />
          </Named>
        </div>
        <Named id={id("note")} label={t("note")}>
          <Textarea
            id={id("note")}
            rows={1}
            maxLength={LIMITS.text}
            className={LOW_FIELD}
            aria-describedby={id("note-hint")}
            value={note}
            onChange={(event) =>
              price.set((now) => ({ ...now, note: event.target.value }))
            }
          />
          <p id={id("note-hint")} className="mt-1 text-xs text-muted">
            {t("noteHint")}
          </p>
        </Named>
      </div>
    </Disclosure>
  );
}
