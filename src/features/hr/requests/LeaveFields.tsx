"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";

import { CheckboxField } from "@/components/ui/CheckboxControl";
import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/SelectControl";
import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";
import { cn } from "@/lib/utils";

import type { LeaveType } from "../../../../convex/model/hr/policy";
import { inclusiveDayCount } from "../../../../convex/model/hr/calendar";
import { RenewEntitlements } from "../LeaveScreen";
import { FIELD_LINE } from "./look";
import type { Draft } from "./draft";
import {
  CERTIFICATE_DAYS,
  countsPaidDays,
  needsEvent,
  takesCertificate,
} from "./leaveRules";

export type SelfLeave = Extract<
  RefValue<typeof hrRefs.leaveSelf>,
  { readonly ok: true }
>;
export type LeaveCount = Extract<
  RefValue<typeof hrRefs.previewLeave>,
  { readonly ok: true }
>;

/** The days left of one type: for sick leave, those that are paid. */
export function leftOf(leave: SelfLeave, type: LeaveType): number | null {
  const account = leave.accounts.find((found) => found.type === type);
  if (account === undefined) return null;
  return Math.max(
    0,
    countsPaidDays(type) ? account.paidAvailable : account.available,
  );
}

/** Which leave, and what is left of it after these days. */
export function LeaveFields({
  leave,
  draft,
  count,
  stale,
  refusal,
  disabled,
  onChange,
}: {
  readonly leave: SelfLeave;
  readonly draft: Draft;
  /** The working days the server counted; undefined until it answers. */
  readonly count: LeaveCount | undefined;
  readonly stale: boolean;
  readonly refusal: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (patch: Partial<Draft>) => void;
}) {
  const t = useTranslations("Hr.requestForm");
  const types = useTranslations("Hr.leave.types");
  const id = useId();
  const left = leftOf(leave, draft.leaveType);
  const days = count?.days ?? 0;
  const skipped =
    count === undefined
      ? 0
      : inclusiveDayCount(count.from, count.to) - count.dates.length;
  const after = left === null ? 0 : Math.max(0, left - days);
  const paidOnly = countsPaidDays(draft.leaveType);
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
          ]
            .filter((word) => word !== null)
            .join(" · ")}
        </p>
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
      {refusal === "OPENING_BALANCE_REQUIRED" ? (
        <RenewEntitlements
          brief
          employeeId={leave.employeeId}
          asOf={draft.from}
        />
      ) : null}
    </div>
  );
}
