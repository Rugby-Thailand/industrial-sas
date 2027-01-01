"use client";

import { ArrowLeftRight, ChevronDown, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useId,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { QUOTATION_LIMITS as LIMITS } from "../../../convex/model/sales/quotations";
import { FieldProblem } from "./CostTab";
import {
  bahtText,
  bpsText,
  e4Text,
  mostPrice,
  mostQuantity,
  quantityText,
  readBps,
  readE4,
  readQuantity,
  readSatang,
  readSigned,
  satangText,
  tooMany,
} from "./numbers";
import { Chip, LOW_FIELD, Named } from "./parts";
import {
  chosenQuantity,
  discountUnit,
  discountValue,
  lineSums,
  setDiscount,
  setMargin,
  setMarkup,
  setOwnCost,
  setPays,
  setPrice,
  setProfit,
  setQuantity,
  swapDiscount,
  type PriceLine,
  type Problem,
  type Typed,
} from "./priceLine";
import type { Desk } from "./useQuotationDesk";
import type { Found } from "./useTyping";

const signed = (satang: number) =>
  satang < 0 ? `−${bahtText(-satang)}` : bahtText(satang);

/** "12,000 × 4.20, 5% off" and what is left of it. */
export function useLineFacts(limitBps: number, earlyBps: number | undefined) {
  const t = useTranslations("Sales.price");
  return (line: PriceLine) => {
    const quantity = chosenQuantity(line);
    const sums = lineSums(line, limitBps, earlyBps);
    const share = discountValue(line, limitBps);
    const off =
      sums.offSatang === 0
        ? null
        : line.discount?.kind === "AMOUNT"
          ? t("offBaht", { baht: bahtText(sums.offSatang) })
          : t("offShare", { percent: bpsText(share, 1) });
    return {
      sums,
      math: [
        quantity.eachSatang === null
          ? `${quantityText(quantity)} ${line.unit}`
          : `${quantityText(quantity)} × ${satangText(quantity.eachSatang)}`,
        ...(off ? [off] : []),
      ].join(", "),
      net: quantity.eachSatang === null ? "–" : bahtText(sums.netSatang),
      profit:
        sums.costSatang === null
          ? { text: t("noCost"), tone: "text-muted" }
          : sums.profitSatang < 0
            ? {
                text: t("loses", { baht: bahtText(-sums.profitSatang) }),
                tone: "text-danger",
              }
            : {
                text: t("profit", { baht: bahtText(sums.profitSatang) }),
                tone: sums.under ? "text-warning" : "text-success",
              },
    };
  };
}

/** A number to type over, with a dotted line under it. */
function Figure({ className, ...props }: ComponentProps<typeof Input>) {
  return (
    <Input
      {...props}
      className={cn(
        "min-h-7 w-full min-w-0 rounded-sm border-0 border-b border-dashed border-border-strong bg-transparent px-0.5 py-0 text-right text-base font-semibold tabular-nums disabled:border-transparent disabled:bg-transparent dense:min-h-6 dense:text-sm",
        className,
      )}
    />
  );
}
function Row({
  id,
  label,
  roomy = false,
  children,
}: {
  readonly id: string;
  readonly label: string;
  /** The number has something beside it. */
  readonly roomy?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-h-10 min-w-0 items-center gap-2 bg-surface px-2.5 py-1 dense:min-h-9">
      <label htmlFor={id} className="min-w-0 flex-1 text-xs leading-4">
        {label}
      </label>
      <span
        className={cn(
          "flex shrink-0 items-center gap-1 text-xs text-muted",
          roomy ? "w-[5.25rem]" : "w-[4.25rem]",
        )}
      >
        {children}
      </span>
    </div>
  );
}

/** One line of the paper: closed it is a sum, open every number is a field. */
export function PriceLineEditor({
  desk,
  line,
  index,
  open,
  onToggle,
  change,
  onAsk,
  askRef,
  onRemove,
}: {
  readonly desk: Desk;
  readonly line: PriceLine;
  readonly index: number;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly change: (line: PriceLine) => void;
  /** Missing when nobody else makes the cost. */
  readonly onAsk: (() => void) | null;
  /** For the button of `onAsk`, so focus can come back to it. */
  readonly askRef: Ref<HTMLButtonElement>;
  readonly onRemove: (() => void) | null;
}) {
  const t = useTranslations("Sales.price");
  const id = useId();
  const { limitBps, typing, command, quotation, who } = desk;
  const { earlyBps } = desk.price.value.terms;
  const facts = useLineFacts(limitBps, earlyBps)(line);
  const { sums } = facts;
  const [writes, setWrites] = useState(false);
  const own = line.addedBy === "PRICE";
  const quantity = chosenQuantity(line);
  const costKnown = sums.costSatang !== null;
  const wrong =
    command.failure?.field === `lines.${index}` ? command.failure.code : null;
  const type =
    (
      read: (text: string) => number | null,
      put: (line: PriceLine, value: number) => Typed<PriceLine>,
      /** What is typed is not the price itself, which follows from it. */
      follows = false,
    ) =>
    (text: string): Found<Problem> => {
      const value = read(text);
      if (value === null) return "NOT_A_NUMBER";
      const next = put(line, value);
      if (!next.ok)
        return next.problem === "TOO_MUCH"
          ? {
              code: follows ? "PRICE_TOO_HIGH" : "TOO_MUCH",
              most: mostPrice,
            }
          : next.problem;
      change(next.value);
      return null;
    };
  const field = (
    name: string,
    shown: string,
    onType: (text: string) => Found<Problem>,
  ) => typing.field(`${id}-${name}`, shown, onType, desk.price.snapshot);
  const each = quantity.eachSatang;
  const unit = discountUnit(line.discount);
  const hoped = index === 0 ? quotation.request.hopedSatang : undefined;
  const ownCost = line.cost?.eachE4[line.chosen] ?? null;
  const cost = who("COST");
  const title = line.text.trim().split("\n")[0] || t("newLine");

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        className="flex min-h-touch w-full items-center gap-2 px-2.5 py-2 text-left text-sm focus-ring hover:bg-raised"
        onClick={onToggle}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{title}</span>
          <span className="block text-xs text-muted tabular-nums">
            {facts.math}
          </span>
        </span>
        <span className="shrink-0 text-right tabular-nums">
          <span className="block font-semibold">{facts.net}</span>
          <span className={cn("block text-xs", facts.profit.tone)}>
            {facts.profit.text}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 text-link transition-transform motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>
      {open ? (
        <div
          id={`${id}-panel`}
          data-fields=""
          className="grid gap-2.5 px-2.5 pb-3"
        >
          {own || writes ? (
            <Named id={`${id}-text`} label={t("text")}>
              <Textarea
                id={`${id}-text`}
                rows={1}
                autoFocus={writes || line.text === ""}
                maxLength={LIMITS.text}
                className={LOW_FIELD}
                aria-invalid={wrong === "TEXT_MISSING" || undefined}
                value={line.text}
                onChange={(event) =>
                  change({ ...line, text: event.target.value })
                }
              />
            </Named>
          ) : null}
          {line.quantities.length > 1 ? (
            <Quantities line={line} change={change} desk={desk} />
          ) : null}
          {own ? (
            <div className="grid grid-cols-2 gap-2.5">
              <Named id={`${id}-quantity`} label={t("quantity")}>
                <Input
                  className={cn(LOW_FIELD, "tabular-nums")}
                  {...field("quantity", quantityText(quantity), (text) => {
                    const read = readQuantity(text);
                    if (read === null)
                      return tooMany(text)
                        ? { code: "TOO_MUCH", most: mostQuantity }
                        : "NOT_A_NUMBER";
                    const next = setQuantity(line, line.chosen, read);
                    if (!next.ok) return next.problem;
                    change(next.value);
                    return null;
                  })}
                />
              </Named>
              <Named id={`${id}-unit`} label={t("unit")}>
                <Input
                  id={`${id}-unit`}
                  autoComplete="off"
                  maxLength={LIMITS.unit}
                  className={LOW_FIELD}
                  aria-invalid={wrong === "UNIT_MISSING" || undefined}
                  value={line.unit}
                  onChange={(event) =>
                    change({ ...line, unit: event.target.value })
                  }
                />
              </Named>
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border">
            <div className="min-w-0 bg-accent-surface px-2.5 py-2 text-link">
              <label
                htmlFor={`${id}-pays`}
                className="block text-xs font-semibold"
              >
                {t("pays")}
              </label>
              <Figure
                className="text-left text-2xl tracking-tight text-link dense:min-h-8 dense:text-2xl"
                placeholder="0.00"
                {...field(
                  "pays",
                  each === null ? "" : satangText(sums.paysSatang),
                  type(readSatang, setPays),
                )}
                {...(wrong === "PRICE_MISSING" ? { "aria-invalid": true } : {})}
              />
            </div>
            <div
              className={cn(
                "min-w-0 px-2.5 py-2",
                !costKnown
                  ? "bg-surface text-muted"
                  : sums.profitSatang < 0
                    ? "bg-danger-surface text-danger"
                    : sums.under
                      ? "bg-warning-surface text-warning"
                      : "bg-success-surface text-success",
              )}
            >
              <label
                htmlFor={`${id}-profit`}
                className="block text-xs font-semibold"
              >
                {t("yourProfit")}
              </label>
              <Figure
                className="text-left text-2xl tracking-tight text-inherit dense:min-h-8 dense:text-2xl"
                disabled={!costKnown}
                {...field(
                  "profit",
                  costKnown ? signed(sums.profitSatang) : "–",
                  type(readSigned, setProfit, true),
                )}
              />
            </div>
            <Row id={`${id}-price`} label={t("price")}>
              <Figure
                {...field(
                  "price",
                  each === null ? "" : satangText(each),
                  type(readSatang, setPrice),
                )}
              />
            </Row>
            <Row id={`${id}-margin`} label={t("margin")}>
              <Figure
                disabled={!costKnown}
                {...field(
                  "margin",
                  sums.marginBps === null || !costKnown
                    ? "–"
                    : bpsText(sums.marginBps, 1),
                  type(readSigned, setMargin, true),
                )}
              />
              %
            </Row>
            <Row id={`${id}-discount`} label={t("discount")} roomy>
              <Figure
                disabled={each === null}
                {...field(
                  "discount",
                  unit === "PERCENT"
                    ? bpsText(
                        discountValue(line, limitBps),
                        line.discount?.kind === "EACH" ? 1 : 2,
                      )
                    : satangText(discountValue(line, limitBps)),
                  type(
                    unit === "PERCENT" ? readBps : readSatang,
                    (now, value) => setDiscount(now, unit, value),
                  ),
                )}
              />
              <UnitSwitch
                unit={unit}
                onSwap={() => {
                  typing.forget();
                  change(swapDiscount(line, limitBps));
                }}
              />
            </Row>
            <Row id={`${id}-markup`} label={t("markup")}>
              <Figure
                disabled={!costKnown}
                {...field(
                  "markup",
                  sums.markupBps === null ? "–" : bpsText(sums.markupBps, 1),
                  type(readSigned, setMarkup, true),
                )}
              />
              %
            </Row>
            {own ? (
              <div className="col-span-2">
                <Row id={`${id}-cost`} label={t("ownCost")}>
                  <Figure
                    {...field(
                      "cost",
                      ownCost === null ? "" : e4Text(ownCost),
                      (text) => {
                        if (text.trim() === "") {
                          change(setOwnCost(line, null));
                          return null;
                        }
                        const e4 = readE4(text);
                        if (e4 === null) return "NOT_A_NUMBER";
                        if (e4 > LIMITS.costE4)
                          return {
                            code: "TOO_MUCH",
                            most: e4Text(LIMITS.costE4),
                          };
                        change(setOwnCost(line, e4));
                        return null;
                      },
                    )}
                  />
                </Row>
              </div>
            ) : null}
            <Hint
              line={line}
              limitBps={limitBps}
              earlyBps={earlyBps}
              hoped={hoped}
              onPays={(satang) => {
                const next = setPays(line, satang);
                if (!next.ok) return;
                typing.forget();
                change(next.value);
              }}
            />
          </div>
          <FieldProblem desk={desk} idBase={id} />
          <div className="flex flex-wrap gap-2">
            {own ? null : (
              <Chip
                aria-pressed={writes}
                onClick={() => setWrites((on) => !on)}
              >
                <Pencil aria-hidden="true" />
                {t("textChip")}
              </Chip>
            )}
            {onAsk ? (
              <Chip ref={askRef} onClick={onAsk}>
                {cost.one ? t("ask", { name: cost.name }) : t("askCost")}
              </Chip>
            ) : null}
            {onRemove ? (
              <Chip className="text-danger" onClick={onRemove}>
                {t("remove")}
              </Chip>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** % or baht. The amount stays the same. */
export function UnitSwitch({
  unit,
  onSwap,
}: {
  readonly unit: "PERCENT" | "AMOUNT";
  readonly onSwap: () => void;
}) {
  const t = useTranslations("Sales.price");
  return (
    <button
      type="button"
      aria-label={t(unit === "PERCENT" ? "toBaht" : "toPercent")}
      className="relative inline-flex min-h-7 shrink-0 items-center gap-0.5 rounded-sm bg-accent-surface px-1 text-xs font-semibold text-link focus-ring after:absolute after:-inset-2 dense:min-h-6"
      onClick={onSwap}
    >
      {unit === "PERCENT" ? "%" : "฿"}
      <ArrowLeftRight aria-hidden="true" className="size-3" />
    </button>
  );
}

function Hint({
  line,
  limitBps,
  earlyBps,
  hoped,
  onPays,
}: {
  readonly line: PriceLine;
  readonly limitBps: number;
  readonly earlyBps: number | undefined;
  readonly hoped: number | undefined;
  readonly onPays: (satang: number) => void;
}) {
  const t = useTranslations("Sales.price");
  const sums = lineSums(line, limitBps, earlyBps);
  const { lowestSatang } = sums;
  const words =
    sums.costSatang === null
      ? line.addedBy === "PRICE"
        ? t("typeCost")
        : t("noCostYet")
      : sums.profitSatang < 0
        ? t("youLose", { baht: bahtText(-sums.profitSatang) })
        : sums.under
          ? t("under", { percent: bpsText(limitBps) })
          : null;
  if (!words && hoped === undefined && lowestSatang === null) return null;
  return (
    <div className="col-span-2 flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1.5 bg-surface px-2.5 py-1.5 text-xs">
      {words ? (
        <span
          className={sums.costSatang === null ? "text-muted" : "text-danger"}
        >
          {words}
        </span>
      ) : null}
      {hoped === undefined ? null : (
        <span className="flex items-center gap-1.5">
          {t("theyHope")}
          <Chip
            className="min-h-7 px-2.5 text-link dense:min-h-6"
            onClick={() => onPays(hoped)}
          >
            {satangText(hoped)}
          </Chip>
        </span>
      )}
      {lowestSatang === null || lowestSatang <= 0 ? null : (
        <span className="flex items-center gap-1.5">
          {t("lowest")}
          <Chip
            className="min-h-7 px-2.5 text-link dense:min-h-6"
            onClick={() => onPays(lowestSatang)}
          >
            {satangText(lowestSatang)}
          </Chip>
        </span>
      )}
    </div>
  );
}

function Quantities({
  line,
  change,
  desk,
}: {
  readonly line: PriceLine;
  readonly change: (line: PriceLine) => void;
  readonly desk: Desk;
}) {
  const t = useTranslations("Sales.price");
  return (
    <div
      role="group"
      aria-label={t("quantities")}
      className="grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-px rounded-lg bg-raised"
    >
      {line.quantities.map((quantity, index) => {
        const sums = lineSums(line, desk.limitBps, undefined, index);
        const on = index === line.chosen;
        return (
          <button
            key={index}
            type="button"
            aria-pressed={on}
            className={cn(
              "min-w-0 rounded-lg px-2 py-1.5 text-left tabular-nums focus-ring",
              on ? "bg-surface outline-2 outline-link" : "hover:bg-selected",
            )}
            onClick={() => {
              desk.typing.forget();
              change({ ...line, chosen: index });
            }}
          >
            <span
              className={cn(
                "block text-xs",
                on ? "font-semibold text-link" : "text-muted",
              )}
            >
              {quantityText(quantity)}
            </span>
            <span className="block text-sm font-semibold">
              {quantity.eachSatang === null ? "–" : satangText(sums.paysSatang)}
            </span>
            <span className="block text-xs text-muted">
              {sums.costSatang === null
                ? t("noCost")
                : t("profit", { baht: signed(sums.profitSatang) })}
            </span>
          </button>
        );
      })}
    </div>
  );
}
