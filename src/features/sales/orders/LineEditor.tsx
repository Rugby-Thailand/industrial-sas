"use client";

import { MapPin, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import AnimatedToggle from "@/components/ui/animated-toggle";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  amountOf,
  ORDER_LIMITS as LIMITS,
} from "../../../../convex/model/sales/orders";
import {
  quantityText,
  readQuantity,
  readSatang,
  satangText,
  mostPrice,
} from "../numbers";
import { Chip, LOW_FIELD, Named } from "../parts";
import type { Problem } from "../priceLine";
import type { Typing } from "../useTyping";
import {
  newDay,
  restOf,
  withoutDay,
  type DayDraft,
  type LineDraft,
} from "./orderDraft";
import { amountText } from "./orderModel";
import { itemName } from "./useOrderCommand";

/** One item as they ordered it: how many, their price, and their days. */
export function LineEditor({
  line,
  index,
  typing,
  failedField,
  autoFocus,
  onChange,
  onRemove,
}: {
  readonly line: LineDraft;
  readonly index: number;
  readonly typing: Typing<Problem>;
  /** The field that was refused, such as `lines.0.quantity`. */
  readonly failedField: string | undefined;
  /** It was just added: the number of pieces is next. */
  readonly autoFocus: boolean;
  readonly onChange: (line: LineDraft) => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations("SalesOrders.line");
  const problems = useTranslations("Sales.problems");
  const id = useId();
  const { days } = line;
  const [places, setPlaces] = useState(() =>
    days.some(({ place }) => place !== ""),
  );
  const name = itemName(line.text) || t("item", { number: index + 1 });
  const refused = (field: string) =>
    failedField?.startsWith(`lines.${index}.${field}`) ? true : undefined;
  const setDay = (at: number, change: Partial<DayDraft>) =>
    onChange({
      ...line,
      days: days.map((day, place) =>
        place === at ? { ...day, ...change } : day,
      ),
    });
  /** Words of their own are no longer the place that was chosen. */
  const setPlace = (at: number, place: string) =>
    onChange({
      ...line,
      days: days.map((day, index) => {
        if (index !== at) return day;
        const { siteId: _, ...own } = day;
        return { ...own, place };
      }),
    });
  const rest = restOf(line);
  const unsaid = days.length > 1 ? withoutDay(line) : null;
  const total = line.quantity ? amountOf(line.quantity) : 0;

  return (
    <fieldset
      data-fields=""
      className="grid min-w-0 grid-cols-1 gap-2.5 rounded-lg border border-border p-3"
    >
      <legend className="sr-only">{name}</legend>
      <div className="flex items-start gap-1">
        {line.productId ? (
          <p className="min-w-0 flex-1 py-1.5 text-sm font-semibold wrap-anywhere whitespace-pre-line">
            {line.text}
          </p>
        ) : (
          <Textarea
            aria-label={t("text")}
            placeholder={t("text")}
            rows={1}
            maxLength={LIMITS.text}
            aria-invalid={refused("text")}
            className={cn(LOW_FIELD, "min-w-0 flex-1 font-semibold")}
            value={line.text}
            onChange={(event) =>
              onChange({ ...line, text: event.target.value })
            }
          />
        )}
        <IconButton label={t("remove", { name })} onClick={onRemove}>
          <X aria-hidden="true" />
        </IconButton>
      </div>
      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.2fr)] items-end gap-2">
        <Named id={`${id}-quantity`} label={t("quantity")}>
          <Input
            autoFocus={autoFocus}
            className={cn(LOW_FIELD, "tabular-nums")}
            {...typing.field(
              `${id}-quantity`,
              line.quantity ? quantityText(line.quantity) : "",
              (text) => {
                const read = readQuantity(text);
                if (text.trim() === "") onChange({ ...line, quantity: null });
                else if (read === null) return "NOT_A_NUMBER";
                else onChange({ ...line, quantity: read });
                return null;
              },
              () => () => onChange(line),
            )}
            {...(refused("quantity") ? { "aria-invalid": true } : {})}
          />
        </Named>
        <Named id={`${id}-unit`} label={t("unit")}>
          <Input
            id={`${id}-unit`}
            autoComplete="off"
            maxLength={LIMITS.unit}
            readOnly={line.productId !== undefined}
            aria-invalid={refused("unit")}
            className={LOW_FIELD}
            value={line.unit}
            onChange={(event) =>
              onChange({ ...line, unit: event.target.value })
            }
          />
        </Named>
        <Named id={`${id}-price`} label={t("theirPrice")}>
          <Input
            className={cn(LOW_FIELD, "tabular-nums")}
            {...typing.field(
              `${id}-price`,
              line.theirSatang === null ? "" : satangText(line.theirSatang),
              (text) => {
                if (text.trim() === "") {
                  onChange({ ...line, theirSatang: null });
                  return null;
                }
                const satang = readSatang(text);
                if (satang === null) return "NOT_A_NUMBER";
                if (satang === 0) return "ABOVE_ZERO";
                if (satang > LIMITS.eachSatang)
                  return { code: "TOO_MUCH", most: mostPrice };
                onChange({ ...line, theirSatang: satang });
                return null;
              },
              () => () => onChange(line),
            )}
          />
        </Named>
      </div>
      <div className="grid grid-cols-1 gap-2">
        {days.map((day, at) => {
          const one = days.length === 1;
          const quantity =
            day.quantity === "REST"
              ? rest > 0
                ? amountText(rest)
                : ""
              : day.quantity
                ? quantityText(day.quantity)
                : "";
          return (
            <div key={day.id} className="grid grid-cols-1 gap-1.5">
              <div className="flex items-end gap-2">
                {one ? null : (
                  <Named
                    id={`${id}-day-${at}-quantity`}
                    label={t("dayQuantity")}
                    className="w-20 shrink-0 sm:w-24"
                  >
                    <Input
                      className={cn(LOW_FIELD, "tabular-nums")}
                      {...typing.field(
                        `${id}-day-${at}-quantity`,
                        quantity,
                        (text) => {
                          const read = readQuantity(text);
                          if (text.trim() === "")
                            setDay(at, { quantity: null });
                          else if (read === null) return "NOT_A_NUMBER";
                          else setDay(at, { quantity: read });
                          return null;
                        },
                        () => () => onChange(line),
                      )}
                    />
                  </Named>
                )}
                <Named
                  id={`${id}-day-${at}`}
                  label={t("theirDay")}
                  className="min-w-0 flex-1"
                >
                  <Input
                    id={`${id}-day-${at}`}
                    type="date"
                    className={cn(LOW_FIELD, "max-sm:px-2")}
                    value={day.wantedOn}
                    onChange={(event) =>
                      setDay(at, { wantedOn: event.target.value })
                    }
                  />
                </Named>
                {one ? (
                  <p className="flex min-h-9 flex-1 items-center text-xs text-muted">
                    {day.wantedOn === "" ? t("notSaid") : null}
                  </p>
                ) : (
                  <IconButton
                    label={t("removeDay", { number: at + 1 })}
                    onClick={() => {
                      typing.forget();
                      const left = days.filter((_, place) => place !== at);
                      onChange({
                        ...line,
                        // The one that stays has all of them again.
                        days:
                          left.length === 1
                            ? [{ ...left[0]!, quantity: "REST" }]
                            : left,
                      });
                    }}
                  >
                    <X aria-hidden="true" />
                  </IconButton>
                )}
              </div>
              {places ? (
                <Input
                  aria-label={t("place")}
                  placeholder={t("place")}
                  maxLength={LIMITS.place}
                  className={LOW_FIELD}
                  value={day.place}
                  onChange={(event) => setPlace(at, event.target.value)}
                />
              ) : null}
            </div>
          );
        })}
        {rest < 0 ? (
          <p role="alert" className="text-xs text-danger">
            {t("tooMany", { quantity: amountText(-rest) })}
          </p>
        ) : unsaid ? (
          <p className="text-xs text-muted">
            {t("withoutDay", { quantity: quantityText(unsaid) })}
          </p>
        ) : null}
      </div>
      {typing.problem?.id.startsWith(id) ? (
        <p role="alert" className="text-xs text-danger">
          {problems(typing.problem.code, { most: typing.problem.most })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Chip
          onClick={() =>
            onChange({
              ...line,
              // How many come on it is theirs to say; the first day follows.
              days: [...days, newDay(null)],
            })
          }
          disabled={total === 0 && days.length > 1}
        >
          <Plus aria-hidden="true" />
          {t("anotherDay")}
        </Chip>
        {places ? null : (
          <Chip onClick={() => setPlaces(true)}>
            <MapPin aria-hidden="true" />
            {t("where")}
          </Chip>
        )}
        {line.productId ? null : (
          <span className="ml-auto flex min-h-9 items-center gap-2 text-sm">
            <span aria-hidden="true">{t("weMake")}</span>
            <AnimatedToggle
              label={t("weMake")}
              checked={line.kind === "PRODUCT"}
              onChange={(makes) =>
                onChange({ ...line, kind: makes ? "PRODUCT" : "TEXT" })
              }
            />
          </span>
        )}
      </div>
    </fieldset>
  );
}
