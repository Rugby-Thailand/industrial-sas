"use client";

import { useLocale, useTranslations } from "next-intl";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { SectionCard } from "@/components/ui/SectionCard";
import { HR_CODES } from "@/lib/navigation";

import {
  EmploymentStateBadge,
  type EmploymentState,
} from "./EmploymentStateBadge";
import { formatBusinessDate, formatDateTime } from "./format";

interface LifecycleEvent {
  readonly id: string;
  readonly type:
    "PROBATION_CONFIRMED" | "RESIGNED" | "TERMINATED" | "REINSTATED";
  readonly effectiveDate: string;
  readonly reason?: string;
  readonly recordedAt: number;
  readonly recordedByName: string | null;
}
export interface Lifecycle {
  readonly today: string | null;
  readonly state: EmploymentState;
  readonly version: number;
  readonly employmentStartDate: string;
  readonly latestEffectiveDate?: string;
  readonly firstEffectiveDate?: string;
  readonly probationEndDate?: string;
  readonly probationConfirmedDate?: string;
  readonly separation?: {
    readonly type: "RESIGNATION" | "TERMINATION";
    readonly lastWorkingDate: string;
    /** Only for people who manage employees. */
    readonly reason?: string;
  };
  readonly complete: boolean;
  readonly events: readonly LifecycleEvent[];
}

export type LifecycleKind = "CONFIRM_PROBATION" | "OFFBOARD" | "REINSTATE";
/** Employment dates and history; its actions are for people who manage them. */
export function LifecycleSection({
  lifecycle,
  disabled,
  onAction,
}: {
  readonly lifecycle: Lifecycle;
  readonly disabled: boolean;
  readonly onAction: (kind: LifecycleKind) => void;
}) {
  const t = useTranslations("Hr.employeeProfile");
  const locale = useLocale();
  const timezone = useHrAccess().timezone ?? "Asia/Bangkok";
  const date = (value: string) => formatBusinessDate(value, locale);
  const canManage = useHrCan(HR_CODES.peopleManage);
  const separated = lifecycle.separation !== undefined;
  const facts = [
    {
      id: "start",
      label: t("employmentStart"),
      value: date(lifecycle.employmentStartDate),
    },
    ...(lifecycle.probationEndDate === undefined
      ? []
      : [
          {
            id: "probation",
            label: t("probationEnd"),
            value: date(lifecycle.probationEndDate),
          },
        ]),
    ...(lifecycle.probationConfirmedDate === undefined
      ? []
      : [
          {
            id: "confirmed",
            label: t("confirmedOn"),
            value: date(lifecycle.probationConfirmedDate),
          },
        ]),
    ...(lifecycle.separation === undefined
      ? []
      : [
          {
            id: "last",
            label: t("lastWorkingDay"),
            value: date(lifecycle.separation.lastWorkingDate),
          },
          ...(lifecycle.separation.reason === undefined
            ? []
            : [
                {
                  id: "reason",
                  label: t("exitReason"),
                  value: lifecycle.separation.reason,
                },
              ]),
        ]),
  ];
  return (
    <SectionCard
      title={t("lifecycle")}
      meta={<EmploymentStateBadge state={lifecycle.state} />}
      actions={
        canManage ? (
          <>
            {lifecycle.state === "PROBATION" ? (
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={() => onAction("CONFIRM_PROBATION")}
              >
                {t("action.CONFIRM_PROBATION")}
              </Button>
            ) : null}
            {separated ? (
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={() => onAction("REINSTATE")}
              >
                {t("action.REINSTATE")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={() => onAction("OFFBOARD")}
              >
                {t("action.OFFBOARD")}
              </Button>
            )}
          </>
        ) : undefined
      }
      className="space-y-4"
      data-testid="hr-employee-lifecycle"
    >
      <DescriptionList layout="rows" items={facts} />
      <div className="space-y-2 border-t border-border pt-3">
        <h3 className="text-sm font-semibold text-text">{t("history")}</h3>
        {lifecycle.events.length === 0 ? (
          <p className="text-sm text-muted">{t("noHistory")}</p>
        ) : (
          <ol className="space-y-2 text-sm" data-testid="hr-lifecycle-history">
            {lifecycle.events.map((event) => (
              <li key={event.id} className="text-muted">
                <span className="font-medium text-text">
                  {t(`event.${event.type}`)}
                </span>
                {" · "}
                {t("effective", { date: date(event.effectiveDate) })}
                {event.reason ? (
                  <span className="block break-words text-text">
                    {event.reason}
                  </span>
                ) : null}
                <span className="block text-xs">
                  {t("recorded", {
                    at: formatDateTime(event.recordedAt, locale, timezone),
                    name: event.recordedByName ?? "—",
                  })}
                </span>
              </li>
            ))}
          </ol>
        )}
        {lifecycle.complete ? null : (
          <p className="text-xs text-muted">{t("historyTruncated")}</p>
        )}
      </div>
    </SectionCard>
  );
}
