"use client";

import { Plus, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/SelectControl";
import { cn } from "@/lib/utils";

import { MAX_EXPENSE_LINES } from "../../../../convex/model/hr/claims";
import { baht } from "../parts/money";
import { addMonths, shortMonth } from "../parts/months";
import { AttachButton, FileList } from "./Files";
import { FIELD_LINE } from "./look";
import {
  deductionsOf,
  firstMonths,
  newLine,
  totalOf,
  type AdvanceRules,
  type Category,
  type ExpenseLine,
  type MoneyDraft,
} from "./money";
import { Words } from "./Words";

interface FieldProps {
  readonly draft: MoneyDraft;
  readonly disabled: boolean;
  readonly onChange: (patch: Partial<MoneyDraft>) => void;
}
/** Files on their way for one place in the form. */
export interface LineUploads {
  readonly busy: boolean;
  /** The line the last upload was for. */
  readonly at: string | null;
  readonly error: string | null;
  /** How many more files the whole request takes. */
  readonly left: number;
  readonly add: (line: ExpenseLine, files: readonly File[]) => void;
}

/** The one number that matters, large enough to check at a glance. */
function Amount({
  label,
  value,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  return (
    <span className="flex max-w-44 min-w-0 flex-1 basis-32 items-center gap-1.5 text-2xl leading-10 font-semibold text-text">
      <span aria-hidden="true">฿</span>
      <Input
        aria-label={label}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0"
        value={value}
        maxLength={12}
        disabled={disabled}
        className={cn(
          FIELD_LINE,
          "h-11 w-full min-w-0 text-2xl leading-10 font-semibold tabular-nums",
        )}
        onChange={(event) =>
          onChange(event.target.value.replace(/[^\d.,]/gu, ""))
        }
      />
    </span>
  );
}

const FEW = 5;
/** The files left are worth a line only when they are running out. */
const FILES_FEW = 5;
function CategoryChoice({
  categories,
  value,
  disabled,
  onChange,
}: {
  readonly categories: readonly Category[];
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  const t = useTranslations("Hr.requestForm.money");
  const locale = useLocale();
  const options = categories.map((category) => ({
    value: category._id as string,
    label: locale === "th" ? category.name : (category.nameEn ?? category.name),
  }));
  const only = options.length === 1 ? options[0]! : null;
  const cap = categories.find(({ _id }) => _id === value)?.maxPerLineSatang;
  return (
    <div className="flex flex-wrap items-center gap-x-4">
      {only !== null && only.value === value ? (
        <p className="py-1.5 text-sm leading-6 text-text">{only.label}</p>
      ) : options.length > FEW ? (
        <SelectControl
          label={t("category")}
          placeholder={t("category")}
          emptyLabel={t("category")}
          value={value}
          disabled={disabled}
          options={options}
          onValueChange={onChange}
          className={cn(FIELD_LINE, "w-full sm:w-72")}
        />
      ) : (
        <Words
          label={t("category")}
          value={value}
          disabled={disabled}
          options={options}
          onChange={onChange}
        />
      )}
      {cap === undefined ? null : (
        <p className="text-xs leading-5 text-muted">
          {t("most", { amount: baht(cap) })}
        </p>
      )}
    </div>
  );
}

/** What was paid: an amount, its receipt and what kind of cost it is. */
export function ExpenseFields({
  draft,
  categories,
  today,
  uploads,
  errorText,
  disabled,
  onChange,
}: FieldProps & {
  readonly categories: readonly Category[];
  readonly today: string;
  readonly uploads: LineUploads;
  readonly errorText: (code: string) => string;
}) {
  const t = useTranslations("Hr.requestForm.money");
  const locale = useLocale();
  const { lines } = draft;
  const several = lines.length > 1;
  const month = today.slice(0, 7);
  const months = [
    ...new Set([
      month,
      addMonths(month, 1),
      ...(draft.payMonth === null ? [] : [draft.payMonth]),
    ]),
  ];
  const changeLine = (key: string, patch: Partial<ExpenseLine>) =>
    onChange({
      lines: lines.map((line) =>
        line.key === key ? { ...line, ...patch } : line,
      ),
    });
  const day = (
    <Input
      type="date"
      aria-label={t("date")}
      value={draft.date}
      max={today}
      required
      disabled={disabled}
      className={cn(FIELD_LINE, "w-auto min-w-0")}
      onChange={(event) => onChange({ date: event.target.value })}
    />
  );
  const more =
    lines.length < MAX_EXPENSE_LINES ? (
      <Button
        type="button"
        variant="ghost"
        className="-ml-3 text-link"
        disabled={disabled}
        onClick={() =>
          onChange({
            lines: [
              ...lines,
              newLine(categories.length === 1 ? categories[0]!._id : ""),
            ],
          })
        }
      >
        <Plus aria-hidden="true" />
        {t("addLine")}
      </Button>
    ) : null;
  return (
    <div className="space-y-3">
      <ul
        className={cn(
          several && "divide-y divide-border border-b border-border",
        )}
      >
        {lines.map((line, index) => (
          <li
            key={line.key}
            aria-label={several ? t("line", { number: index + 1 }) : undefined}
            className={cn("space-y-1", several && "py-2 first:pt-0")}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Amount
                label={
                  several ? t("lineAmount", { number: index + 1 }) : t("amount")
                }
                value={line.amount}
                disabled={disabled}
                onChange={(amount) => changeLine(line.key, { amount })}
              />
              {several ? null : day}
              {several ? (
                <IconButton
                  label={t("removeLine", { number: index + 1 })}
                  disabled={disabled}
                  className="ml-auto"
                  onClick={() =>
                    onChange({
                      lines: lines.filter(({ key }) => key !== line.key),
                    })
                  }
                >
                  <X aria-hidden="true" />
                </IconButton>
              ) : null}
            </div>
            <CategoryChoice
              categories={categories}
              value={line.category}
              disabled={disabled}
              onChange={(category) => changeLine(line.key, { category })}
            />
            <div className="flex flex-wrap items-center gap-x-4">
              <AttachButton
                text={t("receipt")}
                busy={uploads.busy && uploads.at === line.key}
                disabled={disabled || uploads.busy || uploads.left <= 0}
                onFiles={(files) => uploads.add(line, files)}
              />
              {several ? null : more}
              <FileList
                files={line.files}
                disabled={disabled}
                onChange={(files) => changeLine(line.key, { files })}
              />
            </div>
            {uploads.error !== null && uploads.at === line.key ? (
              <p role="alert" className="text-sm leading-6 text-danger">
                {errorText(uploads.error)}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {uploads.left > FILES_FEW ? null : (
        <p role="status" className="text-sm leading-6 text-muted">
          {t("filesLeft", { count: Math.max(0, uploads.left) })}
        </p>
      )}
      {several ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          {more}
          <p className="text-sm leading-6 text-muted">
            {t("total")}{" "}
            <b className="text-lg font-semibold text-text tabular-nums">
              {baht(totalOf(draft))}
            </b>
          </p>
          {day}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4">
        <span aria-hidden="true" className="text-sm leading-6 text-muted">
          {t("refund")}
        </span>
        <Words
          label={t("refund")}
          value={draft.payMonth ?? "SEPARATE"}
          disabled={disabled}
          options={[
            ...months.map((value) => ({
              value,
              label: t("withPay", { month: shortMonth(value, locale) }),
            })),
            { value: "SEPARATE", label: t("separately") },
          ]}
          onChange={(value) =>
            onChange({ payMonth: value === "SEPARATE" ? null : value })
          }
        />
      </div>
    </div>
  );
}

/** Bars drawn while the slider is still short of its end. */
const BARS = 12;

/** How much, and what comes off each month's pay as bars. */
export function AdvanceFields({
  draft,
  rules,
  today,
  disabled,
  onChange,
}: FieldProps & {
  readonly rules: AdvanceRules;
  readonly today: string;
}) {
  const t = useTranslations("Hr.requestForm.money");
  const locale = useLocale();
  const parts = deductionsOf(draft);
  const count = draft.installments;
  const most = Math.max(rules.maxInstallments, count);
  const months = firstMonths(today, rules.maxMonthsAhead);
  const last = addMonths(draft.firstMonth, count - 1);
  const even = parts[0] === parts.at(-1);
  const caps = [
    ...(rules.maxAmountSatang === undefined
      ? []
      : [t("most", { amount: baht(rules.maxAmountSatang) })]),
    ...(rules.maxSalaryBasisPoints === undefined
      ? []
      : [t("mostShare", { share: rules.maxSalaryBasisPoints / 100 })]),
    ...(rules.maxDailyWageDays === undefined
      ? []
      : [t("mostDays", { count: rules.maxDailyWageDays })]),
    ...(rules.minWorkedDays === 0
      ? []
      : [t("workedDays", { count: rules.minWorkedDays })]),
  ];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Amount
          label={t("amount")}
          value={draft.amount}
          disabled={disabled}
          onChange={(amount) => onChange({ amount })}
        />
        {caps.length === 0 ? null : (
          <p className="text-xs leading-5 text-muted">{caps.join(" · ")}</p>
        )}
      </div>
      <div className="space-y-1">
        <div aria-hidden="true" className="flex h-7 items-end gap-1">
          {Array.from({ length: Math.max(count, Math.min(most, BARS)) }).map(
            (_, index) => (
              <span
                key={index}
                className={cn(
                  "min-w-0 flex-1 rounded-t-[3px] transition-[height] duration-200 motion-reduce:transition-none",
                  index < count
                    ? "h-full bg-data-1 forced-colors:bg-[CanvasText]"
                    : "h-1 bg-data-track forced-colors:bg-[GrayText]",
                )}
              />
            ),
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <p role="status" className="text-sm leading-6 text-text tabular-nums">
            {[
              parts.length === 0
                ? t("months", { count })
                : count === 1
                  ? t("deductOnce", { amount: baht(parts[0]!) })
                  : t(even ? "deduct" : "deductAbout", {
                      amount: baht(
                        even
                          ? parts[0]!
                          : Math.round(parts[0]! / 100) * 100 || parts[0]!,
                      ),
                      count,
                    }),
              count === 1
                ? shortMonth(draft.firstMonth, locale)
                : `${shortMonth(draft.firstMonth, locale)} – ${shortMonth(last, locale)}`,
            ].join(" · ")}
          </p>
          {most > 1 ? (
            <input
              type="range"
              min={1}
              max={most}
              step={1}
              value={count}
              disabled={disabled}
              aria-label={t("installments")}
              aria-valuetext={t("months", { count })}
              className="h-9 min-w-40 flex-1 cursor-pointer touch-pan-y accent-link focus-ring disabled:cursor-not-allowed"
              onChange={(event) =>
                onChange({ installments: Number(event.target.value) })
              }
            />
          ) : null}
        </div>
      </div>
      {months.length === 1 ? null : (
        <div className="flex flex-wrap items-center gap-x-4">
          <span aria-hidden="true" className="text-sm leading-6 text-muted">
            {t("firstMonth")}
          </span>
          {months.length > FEW ? (
            <SelectControl
              label={t("firstMonth")}
              placeholder={t("firstMonth")}
              emptyLabel={t("firstMonth")}
              value={draft.firstMonth}
              disabled={disabled}
              options={months.map((value) => ({
                value,
                label: shortMonth(value, locale),
              }))}
              onValueChange={(firstMonth) => onChange({ firstMonth })}
              className={cn(FIELD_LINE, "w-32")}
            />
          ) : (
            <Words
              label={t("firstMonth")}
              value={draft.firstMonth}
              disabled={disabled}
              options={months.map((value) => ({
                value,
                label: shortMonth(value, locale),
              }))}
              onChange={(firstMonth) => onChange({ firstMonth })}
            />
          )}
        </div>
      )}
    </div>
  );
}
