"use client";

import { MapPin } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { HrGate, HrQueryState, useHrBack } from "./HrShared";
import { shortDate } from "./parts/shortDate";
import { ClockPanel } from "./today/ClockPanel";
import { OwnRequests } from "./today/OwnRequests";
import { TeamStrip } from "./today/TeamStrip";
import type { TodayValue } from "./today/useClock";
import { StaffWaiting, Waiting } from "./today/Waiting";
import { WeekBars } from "./today/WeekBars";
import { clearHrClockRecoveryExcept } from "./useHrWrite";

/** Codes that give somebody work to do for others. */
const WIDER = new Set<string>([
  ...Object.values(HR_CODES).filter((code) => code !== HR_CODES.self),
  PAYROLL_CODES.read,
]);

/**
 * The page everybody opens: the clock, the team for whoever leads one, and
 * what waits for the reader. Somebody with only their own time gets a large
 * clock, this week and their requests instead.
 */
export function HrTodayScreen() {
  const t = useTranslations("Hr.today");
  const locale = useLocale();
  const back = useHrBack();
  const access = useHrAccess();
  const ready = access.status === "READY";
  const identity = ready ? (access.identityKey ?? "anonymous") : undefined;
  useEffect(() => {
    // Loading is not logout: keep recovery until access resolves, including
    // the first authenticated page load and temporary access refreshes.
    if (access.status === "LOADING") return;
    clearHrClockRecoveryExcept(identity);
  }, [access.status, identity]);
  const outcome = useHrQuery(
    hrRefs.today,
    ready &&
      access.timezoneSupported &&
      access.permissions.includes(HR_CODES.self)
      ? {}
      : "skip",
  );
  const today = outcome?.ok ? outcome.value : undefined;
  const date = (today && "today" in today && today.today) || access.today;
  const site =
    today && "employee" in today ? today.employee.site?.name : undefined;
  const wider = access.permissions.some((code) => WIDER.has(code));
  return (
    // Past this width a row is too long to read from its name to its end.
    <div className="max-w-4xl" data-testid="hr-today">
      <PageHeader
        compact
        title={
          date === undefined
            ? t("title")
            : shortDate(date, locale, { weekday: true })
        }
        {...back}
      >
        {site === undefined ? null : (
          <span className="flex items-center gap-1 text-sm leading-6 text-muted">
            <MapPin aria-hidden="true" className="size-4 shrink-0" />
            {site}
          </span>
        )}
      </PageHeader>
      <HrGate code={HR_CODES.self}>
        <HrQueryState outcome={outcome}>
          {() =>
            today === undefined ? null : (
              <TodayView
                key={`${access.identityKey}:${"employee" in today ? today.employee.id : "unlinked"}`}
                today={today}
                wider={wider}
                leads={access.permissions.includes(HR_CODES.review)}
              />
            )
          }
        </HrQueryState>
      </HrGate>
    </div>
  );
}

function TodayView({
  today,
  wider,
  leads,
}: {
  readonly today: TodayValue;
  readonly wider: boolean;
  readonly leads: boolean;
}) {
  const t = useTranslations("Hr.today");
  if (today.state === "TIMEZONE_UNSUPPORTED")
    return (
      <Notice tone="warning" role="alert" title={t("timezoneUnsupported")} />
    );
  return (
    <div className="space-y-6">
      {today.state === "NOT_LINKED" ? (
        // Whoever looks after others needs no record of their own.
        wider ? null : (
          <Notice
            tone="neutral"
            title={t("notLinked")}
            body={t("notLinkedHint")}
            testId="hr-not-linked"
          />
        )
      ) : today.state === "INACTIVE" ? (
        <Notice
          tone="neutral"
          title={t("inactive")}
          body={t("inactiveHint")}
          testId="hr-inactive"
        />
      ) : (
        <ClockPanel
          today={today}
          big={!wider}
          beside={
            wider ? undefined : (
              <div className="max-w-xl space-y-5">
                <WeekBars today={today.today} />
                <StaffWaiting />
                <OwnRequests today={today.today} />
              </div>
            )
          }
        />
      )}
      {leads ? <TeamStrip /> : null}
      {wider ? <Waiting /> : null}
    </div>
  );
}
