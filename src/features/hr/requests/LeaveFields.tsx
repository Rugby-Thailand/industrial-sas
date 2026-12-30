"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/SelectControl";
import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";
import { cn } from "@/lib/utils";

import type { LeaveType } from "../../../../convex/model/hr/policy";
import { inclusiveDayCount } from "../../../../convex/model/hr/calendar";
import { addDays, formatBusinessDate } from "../format";
import { FIELD_LINE } from "./look";
import type { Draft } from "./draft";
import {
  CERTIFICATE_DAYS,
  countsPaidDays,
  needsEvent,
  takesCertificate,
} from "./leaveRules";
import type { Allowance } from "./useAllowance";

export type SelfLeave = Extract<
  RefValue<typeof hrRefs.leaveSelf>,
  { readonly ok: true }
>;
export type LeaveCount = Extract<
  RefValue<typeof hrRefs.previewLeave>,
  { readonly ok: true }
>;

/** The balance of the leave year of the chosen dates, once it is known. */
function yearOf(
  leave: SelfLeave,
  type: LeaveType,
  day: string,
  count?: LeaveCount,
) {
  if (count?.type === type && count.left) return count.left;
  const now = leave.accounts.find((found) => found.type === type);
  return now === undefined || day > now.periodEnd || day < now.periodStart
    ? undefined
    : now;
}
/**
 * The days left in that year: for sick leave, those that are paid. Null while
 * that is not known, or when the type has no limit.
 */
function leftOf(
  ...[leave, type, day, count]: Parameters<typeof yearOf>
): number | null {
  const year = yearOf(leave, type, day, count);
  if (year === undefined) return null;
  return Math.max(
    0,
    countsPaidDays(type) ? year.paidAvailable : year.available,
  );
}

/** Which leave, and what is left of it after these days. */
export function LeaveFields({
  leave,
  draft,
  count,
  stale,
  allowance,
  disabled,
  onChange,
}: {
  readonly leave: SelfLeave;
  readonly draft: Draft;
  /** The working days the server counted; undefined until it answers. */
  readonly count: LeaveCount | undefined;
  readonly stale: boolean;
  readonly allowance: Allowance;
  readonly disabled: boolean;
  readonly onChange: (patch: Partial<Draft>) => void;
}) {
  const t = useTranslations("Hr.requestForm");
  const types = useTranslations("Hr.leave.types");
  const locale = useLocale();
  const id = useId();
  const noDay = draft.from === "";
  const day = noDay ? leave.today : draft.from;
  const left = leftOf(leave, draft.leaveType, day, count);
  const uncounted = yearOf(leave, draft.leaveType, day, count)?.uncountedBefore;
  const days = count?.days ?? 0;
  const skipped =
    count === undefined
      ? 0
      : inclusiveDayCount(count.from, count.to) - count.dates.length;
  const after = left === null ? 0 : Math.max(0, left - days);
  const paidOnly = countsPaidDays(draft.leaveType);
  const account = leave.accounts.find(({ type }) => type === draft.leaveType);
  /** This year's days left of a type, where there is a number of them. */
  const detailOf = (type: LeaveType) => {
    const now = leftOf(leave, type, leave.today);
    return now === null
      ? undefined
      : t(countsPaidDays(type) ? "paidLeft" : "left", { days: now });
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <SelectControl
          label={t("leaveType")}
          placeholder={t("leaveType")}
          emptyLabel={t("leaveType")}
          value={draft.leaveType}
          disabled={disabled}
          options={leave.types.map((type) => ({
            value: type,
            label: types(type),
            detail: detailOf(type),
          }))}
          onValueChange={(type) => onChange({ leaveType: type as LeaveType })}
          className={cn(FIELD_LINE, "w-full font-semibold sm:w-72")}
        />
        {needsEvent(draft.leaveType) ? (
          <label
            htmlFor={`${id}-event`}
            className="flex min-w-0 items-center gap-2 text-sm leading-6 text-muted"
          >
            {t("birthDate")}
            <Input
              id={`${id}-event`}
              type="date"
              value={draft.eventDate}
              disabled={disabled}
              className={cn(FIELD_LINE, "w-auto")}
              onChange={(event) => onChange({ eventDate: event.target.value })}
            />
          </label>
        ) : null}
      </div>
      <div className={cn("space-y-1.5", stale && "opacity-60")}>
        {count && !stale && days > 0 ? (
          <div
            aria-hidden="true"
            className="flex flex-wrap items-center gap-1.5 py-1"
          >
            {Array.from(
              { length: Math.min(14, inclusiveDayCount(count.from, count.to)) },
              (_, i) => {
                const date = addDays(count.from, i);
                const charged = count.dates.includes(date);
                return (
                  <span
                    key={date + String(charged)}
                    className={cn(
                      "grid min-w-8 place-items-center rounded-sm border px-1 text-xs leading-6 tabular-nums",
                      charged
                        ? "leave-ticket border-dashed border-link bg-selected text-link"
                        : "border-transparent text-muted line-through",
                    )}
                    style={{ animationDelay: `${i * 14}ms` }}
                  >
                    {date.slice(-2)}
                  </span>
                );
              },
            )}
            {inclusiveDayCount(count.from, count.to) > 14 ? (
              <span className="text-muted">…</span>
            ) : null}
          </div>
        ) : null}
        {left === null || left === 0 ? null : (
          <span
            aria-hidden="true"
            className="flex h-2 overflow-hidden rounded-full bg-data-track forced-colors:border forced-colors:border-[CanvasText]"
          >
            <span
              className="bg-data-1 transition-[width] motion-reduce:transition-none forced-colors:bg-[CanvasText]"
              style={{ width: `${(after / left) * 100}%` }}
            />
            <span
              data-part="asked"
              className="bg-[repeating-linear-gradient(135deg,var(--token-data-1)_0_3px,transparent_3px_6px)]"
              style={{ width: `${(Math.min(days, left) / left) * 100}%` }}
            />
          </span>
        )}
        <p
          role="status"
          className={cn(
            "text-sm leading-6 text-muted",
            left !== null && days > left && !paidOnly && "text-danger",
          )}
        >
          {[
            allowance.kind === "WORKING" && left === null
              ? t("allowance.working")
              : null,
            days > 0 ? t("leaveDays", { days }) : null,
            skipped > 0 && days > 0 ? t("skipped", { days: skipped }) : null,
            left === null
              ? null
              : days === 0 || days > left
                ? t(paidOnly ? "paidLeft" : "left", { days: left })
                : t(paidOnly ? "paidAfter" : "after", {
                    days: after,
                    of: left,
                  }),
            days > 0 && count?.payPercent === 0 ? t("unpaid") : null,
            // Before a day is chosen the line says how this year went so far.
            noDay && account && account.used > 0
              ? t("used", { days: account.used })
              : null,
            noDay && account && account.reserved > 0
              ? t("waiting", { days: account.reserved })
              : null,
          ]
            .filter((word) => word !== null)
            .join(" · ")}
        </p>
        {uncounted ? (
          <p className="text-xs leading-5 text-muted">
            {t("notCounted", {
              date: formatBusinessDate(uncounted, locale, {
                short: true,
              }),
            })}
          </p>
        ) : null}
        {allowance.kind === "LOST" ? (
          <p
            role="alert"
            className="flex flex-wrap items-center gap-x-2 text-sm leading-6 text-text"
          >
            {t("allowance.lost")}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-link"
              onClick={allowance.retry}
            >
              {t("allowance.retry")}
            </Button>
          </p>
        ) : null}
      </div>
      {takesCertificate(draft.leaveType) &&
      days >= CERTIFICATE_DAYS &&
      draft.files.length === 0 ? (
        <CheckboxField
          label={t("certificateLater")}
          checked={draft.certificateLater}
          disabled={disabled}
          onChange={(event) =>
            onChange({ certificateLater: event.target.checked })
          }
        />
      ) : null}
    </div>
  );
}
