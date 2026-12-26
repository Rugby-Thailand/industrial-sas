"use client";

import { useLocale, useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { plainBaht } from "../parts/AmountBars";
import { shortName } from "../parts/shortName";
import { dayInPeriod } from "../periods/month";
import { shortMonth, type PayRow } from "./payRun";

/** What the check shows below: one person's amounts, or a list. */
export type Choice =
  | { readonly kind: "PERSON"; readonly id: string }
  | { readonly kind: "CHANGED" | "SAME" | "EVERYONE" }
  | { readonly kind: "CAUTION"; readonly code: string };

/** People shown by name; the others are one more choice. */
const MOST = 12;

/** “+2,175”, “−14,875”, or that it is somebody’s first pay here. */
export function useChangeText() {
  const t = useTranslations("Hr.payRun");
  const locale = useLocale();
  return (row: PayRow): { readonly by: string; readonly why: string } => {
    const { netBefore, cause, startedOn, leftOn } = row.change ?? {};
    const difference = netBefore === undefined ? null : row.net - netBefore;
    return {
      by:
        difference === null
          ? t("new")
          : difference === 0
            ? t("sameTotal")
            : `${difference > 0 ? "+" : ""}${plainBaht(difference, locale)}`,
      why:
        startedOn !== undefined
          ? t("started", { date: dayInPeriod(startedOn, locale) })
          : leftOn !== undefined
            ? t("leftOn", { date: dayInPeriod(leftOn, locale) })
            : cause === undefined
              ? t("notBefore")
              : cause.category === "ITEM" || cause.category === "ADJUSTMENT"
                ? cause.label
                : t(
                    cause.category === "SALARY" &&
                      row.salaries.every((one) => one.payType === "DAILY")
                      ? "cause.WAGE"
                      : `cause.${cause.category}`,
                  ),
    };
  };
}

/**
 * Whose pay is not what it was last month, by how much and why; everybody
 * else is one number. A tap shows that person’s amounts below.
 */
export function ChangedPeople({
  rows,
  same,
  since,
  choice,
  onChoose,
}: {
  readonly rows: readonly PayRow[];
  readonly same: number;
  /** The pay month compared with. */
  readonly since: string;
  readonly choice: Choice | null;
  readonly onChoose: (choice: Choice) => void;
}) {
  const t = useTranslations("Hr.payRun");
  const locale = useLocale();
  const text = useChangeText();
  const month = shortMonth(since, locale);
  const shown = rows.slice(0, MOST);
  const rest = rows.length - shown.length;
  return (
    <div
      role="group"
      aria-label={t("changed", { month })}
      className="flex flex-wrap items-start gap-x-5 gap-y-2"
    >
      {rows.length > 0 ? null : (
        <p className="w-full text-sm leading-6 text-text">
          {t("noneChanged", { month })}
        </p>
      )}
      {shown.map((row) => {
        const { by, why } = text(row);
        return (
          <Pick
            key={row.employeeId}
            chosen={choice?.kind === "PERSON" && choice.id === row.employeeId}
            onChoose={() => onChoose({ kind: "PERSON", id: row.employeeId })}
            strong={by}
            testId="hr-pay-changed-person"
          >
            {shortName(row.employeeName)} {why}
          </Pick>
        );
      })}
      {rest === 0 ? null : (
        <Pick
          chosen={choice?.kind === "CHANGED"}
          onChoose={() => onChoose({ kind: "CHANGED" })}
          strong={t("others", { count: rest })}
        >
          {t("othersHint")}
        </Pick>
      )}
      {same === 0 ? null : (
        <Pick
          chosen={choice?.kind === "SAME"}
          onChoose={() => onChoose({ kind: "SAME" })}
          strong={t("people", { count: same })}
          testId="hr-pay-same"
        >
          {t("same", { month })}
        </Pick>
      )}
    </div>
  );
}

function Pick({
  chosen,
  onChoose,
  strong,
  children,
  testId,
}: {
  readonly chosen: boolean;
  readonly onChoose: () => void;
  readonly strong: string;
  readonly children: React.ReactNode;
  readonly testId?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onChoose}
      className={cn(
        "max-w-full cursor-pointer border-b-2 pb-0.5 text-left text-xs leading-5 focus-ring",
        chosen
          ? "border-link text-text"
          : "border-transparent text-muted hover:text-text",
      )}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <span className="block text-[1.0625rem] leading-6 font-semibold text-text tabular-nums">
        {strong}
      </span>
      {children}
    </button>
  );
}
