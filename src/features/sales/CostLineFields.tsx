"use client";

import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { QUOTATION_LIMITS as LIMITS } from "../../../convex/model/sales/quotations";
import {
  addQuantity,
  costEachE4,
  removeQuantity,
  type CostLine,
  type ExtraDraft,
} from "./costDraft";
import { FieldProblem } from "./FieldProblem";
import {
  e4Text,
  mostQuantity,
  quantityText,
  readE4,
  readQuantity,
  tooMany,
} from "./numbers";
import { Chip, Lead, LOW, LOW_FIELD } from "./parts";
import type { Desk } from "./useQuotationDesk";

export const mostCost = e4Text(LIMITS.costE4);

/** How many of it, with what one costs at each number. */
export function CostQuantities({
  desk,
  line,
  selected,
  onSelect,
  change,
  idBase,
}: {
  readonly desk: Desk;
  readonly line: CostLine;
  readonly selected: number;
  readonly onSelect: (index: number) => void;
  readonly change: (line: CostLine) => void;
  readonly idBase: string;
}) {
  const t = useTranslations("Sales.cost");
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-2">
        <Lead>{t("quantities")}</Lead>
        {line.quantities.length < LIMITS.quantities ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={LOW}
            onClick={() => {
              change(addQuantity(line));
              onSelect(line.quantities.length);
            }}
          >
            <Plus aria-hidden="true" />
            {t("addQuantity")}
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-px rounded-lg bg-raised">
        {line.quantities.map((quantity, index) => {
          const each = costEachE4(line, index);
          const on = index === selected;
          return (
            <div
              key={index}
              className={cn(
                "relative min-w-0 rounded-lg px-2 py-1.5",
                on && "bg-surface outline-2 outline-link",
              )}
              onPointerDown={() => onSelect(index)}
            >
              <Input
                aria-label={t("quantity", { number: index + 1 })}
                placeholder={t("quantityShort")}
                className="min-h-8 border-transparent bg-transparent px-1 py-0.5 text-sm font-medium text-link tabular-nums hover:border-border-strong dense:min-h-7"
                {...desk.typing.field(
                  `${idBase}-quantity-${index}`,
                  quantity ? quantityText(quantity) : "",
                  (text) => {
                    const read = readQuantity(text);
                    if (read === null)
                      return tooMany(text)
                        ? { code: "TOO_MUCH", most: mostQuantity }
                        : "NOT_A_NUMBER";
                    if (
                      line.quantities.some(
                        (other, place) =>
                          place !== index &&
                          other !== null &&
                          other.units === read.units &&
                          other.scale === read.scale,
                      )
                    )
                      return "QUANTITY_TWICE";
                    change({
                      ...line,
                      quantities: line.quantities.map((other, place) =>
                        place === index ? read : other,
                      ),
                    });
                    return null;
                  },
                  desk.cost.snapshot,
                )}
                onFocusCapture={() => onSelect(index)}
              />
              <span className="flex min-h-6 items-center justify-between gap-1 pl-1 text-sm font-semibold tabular-nums">
                {each === null ? "–" : e4Text(each)}
                {on && line.quantities.length > 1 ? (
                  <button
                    type="button"
                    aria-label={t("removeQuantity", {
                      quantity: quantity ? quantityText(quantity) : "",
                    })}
                    className="relative rounded-sm p-1 text-muted focus-ring after:absolute after:-inset-2 hover:text-text"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => {
                      desk.typing.forget();
                      change(removeQuantity(line, index));
                      onSelect(Math.max(0, index - 1));
                    }}
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
      <FieldProblem desk={desk} idBase={`${idBase}-quantity-`} />
    </div>
  );
}

const newExtra: ExtraDraft = { name: "", amountE4: null, per: "ONCE" };

/** What comes on top of the item, for the whole number or for each. */
export function CostExtras({
  desk,
  line,
  quantity,
  change,
  idBase,
  nameMissing,
}: {
  readonly desk: Desk;
  readonly line: CostLine;
  readonly quantity: number;
  readonly change: (line: CostLine) => void;
  readonly idBase: string;
  readonly nameMissing: boolean;
}) {
  const t = useTranslations("Sales.cost");
  const counted = line.quantities[quantity];
  const put = (index: number, next: Partial<ExtraDraft>) =>
    change({
      ...line,
      extras: line.extras.map((extra, place) =>
        place === index ? { ...extra, ...next } : extra,
      ),
    });
  return (
    <div className="grid gap-2">
      {line.extras.length > 0 ? (
        <Lead>
          {counted
            ? t("costsFor", { quantity: quantityText(counted) })
            : t("costs")}
        </Lead>
      ) : null}
      {line.extras.map((extra, index) => (
        // On a phone the name has a line of its own: an amount is never cut.
        <div
          key={index}
          className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1.5 sm:grid-cols-[minmax(0,1fr)_9rem_auto_auto]"
        >
          <Input
            aria-label={t("extraName")}
            placeholder={t("extraName")}
            autoFocus={extra === newExtra}
            maxLength={LIMITS.short}
            autoComplete="off"
            className={cn(LOW_FIELD, "max-sm:col-span-3")}
            aria-invalid={
              (nameMissing &&
                extra.amountE4 !== null &&
                extra.name.trim() === "") ||
              undefined
            }
            value={extra.name}
            onChange={(event) => put(index, { name: event.target.value })}
          />
          <Input
            aria-label={t("extraAmount")}
            placeholder={t("baht")}
            className={cn(LOW_FIELD, "text-right tabular-nums")}
            {...desk.typing.field(
              `${idBase}-extra-${index}`,
              extra.amountE4 === null ? "" : e4Text(extra.amountE4),
              (text) => {
                if (text.trim() === "") {
                  put(index, { amountE4: null });
                  return null;
                }
                const e4 = readE4(text);
                if (e4 === null) return "NOT_A_NUMBER";
                if (e4 > LIMITS.costE4)
                  return { code: "TOO_MUCH", most: mostCost };
                put(index, { amountE4: e4 });
                return null;
              },
              desk.cost.snapshot,
            )}
          />
          <Chip
            className="min-w-14 rounded-md px-2"
            aria-label={t(extra.per === "ONCE" ? "onceLabel" : "eachLabel")}
            onClick={() =>
              put(index, { per: extra.per === "ONCE" ? "EACH" : "ONCE" })
            }
          >
            {t(extra.per === "ONCE" ? "once" : "eachOne")}
          </Chip>
          <IconButton
            label={t("removeExtra", { name: extra.name })}
            onClick={() => {
              desk.typing.forget();
              change({
                ...line,
                extras: line.extras.filter((_, place) => place !== index),
              });
            }}
          >
            <X aria-hidden="true" />
          </IconButton>
          <div className="col-span-full empty:hidden">
            <FieldProblem desk={desk} idBase={`${idBase}-extra-${index}`} />
          </div>
        </div>
      ))}
      {line.extras.length < LIMITS.extras ? (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(LOW, "-ml-2 text-link")}
            onClick={() =>
              change({ ...line, extras: [...line.extras, newExtra] })
            }
          >
            <Plus aria-hidden="true" />
            {t("addExtra")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
