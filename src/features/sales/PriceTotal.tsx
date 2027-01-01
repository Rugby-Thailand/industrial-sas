"use client";

import { useTranslations } from "next-intl";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { WHOLE_BPS } from "../../../convex/model/sales/money";
import { FieldProblem } from "./FieldProblem";
import { bahtText, bpsText, readBps, readSatang, satangText } from "./numbers";
import { Lead } from "./parts";
import { priceSums, type PriceDraft } from "./priceDraft";
import { UnitSwitch } from "./UnitSwitch";
import type { Desk } from "./useQuotationDesk";

/** What comes off the whole price, in % or baht. */
export function WholeDiscount({
  desk,
  id,
}: {
  readonly desk: Desk;
  readonly id: string;
}) {
  const t = useTranslations("Sales.price");
  const { price, typing, limitBps } = desk;
  const { discount } = price.value;
  const unit = discount?.kind ?? "PERCENT";
  const sums = priceSums(price.value, limitBps);
  const whole = sums?.money.subtotalSatang ?? 0;
  const off = sums?.money.offSatang ?? 0;
  const put = (next: PriceDraft["discount"]) =>
    price.set((now) => ({ ...now, discount: next }));
  return (
    <div>
      <div className="flex min-h-10 items-center gap-2 rounded-lg border border-border px-2.5 py-1 dense:min-h-9">
        <label htmlFor={id} className="min-w-0 flex-1 text-xs">
          {t("wholeDiscount")}
        </label>
        <Input
          className="min-h-7 w-20 rounded-sm border-0 border-b border-dashed border-border-strong bg-transparent px-0.5 py-0 text-right font-semibold tabular-nums dense:min-h-6"
          {...typing.field(
            id,
            unit === "PERCENT"
              ? bpsText(discount?.value ?? 0)
              : satangText(discount?.value ?? 0),
            (text) => {
              if (text.trim() === "") {
                put(undefined);
                return null;
              }
              const value =
                unit === "PERCENT" ? readBps(text) : readSatang(text);
              if (value === null) return "NOT_A_NUMBER";
              if (
                value > 0 &&
                value >= (unit === "PERCENT" ? WHOLE_BPS : whole)
              )
                return "DISCOUNT_TOO_LARGE";
              put({ kind: unit, value });
              return null;
            },
            price.snapshot,
          )}
        />
        <UnitSwitch
          unit={unit}
          onSwap={() => {
            typing.forget();
            put(
              unit === "PERCENT"
                ? { kind: "AMOUNT", value: off }
                : {
                    kind: "PERCENT",
                    value:
                      whole > 0 ? Math.round((off * WHOLE_BPS) / whole) : 0,
                  },
            );
          }}
        />
      </div>
      <FieldProblem desk={desk} idBase={id} />
    </div>
  );
}

/** What of the price is cost, and what stays. */
export function PriceSplit({
  sums,
}: {
  readonly sums: ReturnType<typeof priceSums>;
}) {
  const t = useTranslations("Sales.price");
  if (sums === null) return null;
  const { netSatang } = sums.money;
  const { costSatang, profitSatang, linesWithoutCost } = sums.profit;
  if (netSatang <= 0 || costSatang <= 0) return null;
  const share = Math.min(100, (costSatang / netSatang) * 100);
  return (
    <div className="grid gap-1.5">
      <Lead>{t("split", { baht: bahtText(netSatang) })}</Lead>
      <div
        aria-hidden="true"
        className="flex h-2.5 gap-0.5 overflow-hidden rounded-sm bg-border"
      >
        <span className="bg-data-neutral" style={{ width: `${share}%` }} />
        <span className="flex-1 bg-data-2" />
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
        <span>
          <Dot className="bg-data-neutral" />
          <span className="text-muted">{t("cost")}</span>{" "}
          <span className="font-semibold tabular-nums">
            {bahtText(costSatang)}
          </span>
        </span>
        <span>
          <Dot className="bg-data-2" />
          <span className="text-muted">{t("stays")}</span>{" "}
          <span
            className={cn(
              "font-semibold tabular-nums",
              profitSatang < 0 ? "text-danger" : "text-success",
            )}
          >
            {profitSatang < 0 ? "−" : ""}
            {bahtText(Math.abs(profitSatang))}
          </span>
        </span>
        {linesWithoutCost > 0 ? (
          <span className="text-muted">
            {t("withoutCost", { count: linesWithoutCost })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

const Dot = ({ className }: { readonly className: string }) => (
  <span
    aria-hidden="true"
    className={cn("mr-1 inline-block size-2.5 rounded-xs", className)}
  />
);
