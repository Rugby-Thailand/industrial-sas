"use client";

import { useHrQuery } from "@/hooks/useHrQuery";
import { useLocale, useTranslations } from "next-intl";

import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { hrRefs } from "@/lib/convex/hrApi";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { ASSISTANT_ENABLED, ASSISTANT_ROOT } from "./assistantRoutes";
import { HR_CODES } from "@/lib/navigation";

import { formatBusinessDate, weekdayName } from "./format";
import { Facts, HrGate, HrQueryState, PlanText, useHrBack } from "./HrShared";
import { HrInitials } from "./HrUi";

export function HrProfileScreen() {
  const t = useTranslations("Hr.profile");
  const back = useHrBack();
  const assistant = useTranslations("Hr.assistant");
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back}>
        {ASSISTANT_ENABLED ? (
          <Button asChild variant="outline">
            <Link href={ASSISTANT_ROOT.line}>{assistant("actions.line")}</Link>
          </Button>
        ) : null}
      </PageHeader>
      <HrGate code={HR_CODES.self}>
        <ProfileContent />
      </HrGate>
    </>
  );
}

function ProfileContent() {
  const t = useTranslations("Hr.profile");
  const locale = useLocale();
  const outcome = useHrQuery(hrRefs.profile, {});
  return (
    <HrQueryState outcome={outcome}>
      {() => {
        if (!outcome?.ok) return null;
        const profile = outcome.value;
        if (!profile.linked)
          return (
            <Notice
              tone="neutral"
              title={t("notLinked")}
              body={t("notLinkedHint")}
              testId="hr-profile-unlinked"
            />
          );
        const employee = profile.employee;
        const schedule = employee.schedule;
        const active = employee.status === "ACTIVE" && profile.employed;
        return (
          <div className="max-w-3xl space-y-6">
            {active ? null : (
              <Notice
                tone="warning"
                title={t("notActive")}
                body={t("notActiveHint")}
              />
            )}
            <Panel
              aria-labelledby="hr-profile-heading"
              className="space-y-5 p-4 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <HrInitials name={employee.displayName} size="lg" />
                  {/* The code and the full site follow in the facts below. */}
                  <h2
                    id="hr-profile-heading"
                    className="min-w-0 text-xl leading-7 font-semibold break-words text-text"
                  >
                    {employee.displayName}
                  </h2>
                </div>
                <StatusBadge
                  tone={active ? "success" : "muted"}
                  label={t(active ? "active" : "inactive")}
                />
              </div>
              <Facts
                items={[
                  { label: t("code"), value: employee.code },
                  {
                    label: t("site"),
                    value: employee.site
                      ? `${employee.site.code} · ${employee.site.name}`
                      : "—",
                  },
                  {
                    label: t("supervisor"),
                    value: employee.supervisorName ?? t("noSupervisor"),
                  },
                  {
                    label: t("employment"),
                    value: employee.employmentEndDate
                      ? t("employmentRange", {
                          from: formatBusinessDate(
                            employee.employmentStartDate,
                            locale,
                          ),
                          to: formatBusinessDate(
                            employee.employmentEndDate,
                            locale,
                          ),
                        })
                      : t("employmentFrom", {
                          from: formatBusinessDate(
                            employee.employmentStartDate,
                            locale,
                          ),
                        }),
                  },
                  { label: t("timezone"), value: profile.timezone },
                ]}
              />
            </Panel>
            <Panel aria-labelledby="hr-profile-schedule">
              <h2
                id="hr-profile-schedule"
                className="mb-3 text-lg leading-7 font-semibold text-text"
              >
                {t("schedule")}
              </h2>
              {schedule === undefined ? (
                <p className="text-sm text-muted">{t("noSchedule")}</p>
              ) : (
                <Facts
                  items={[
                    {
                      label: t("workDays"),
                      value: (
                        <span className="flex flex-wrap gap-1.5">
                          {[1, 2, 3, 4, 5, 6, 7].map((day) => {
                            const on = schedule.workDays.includes(day);
                            return (
                              <span
                                key={day}
                                className={`inline-flex min-w-10 justify-center rounded-md border px-2 py-1 text-xs font-semibold ${
                                  on
                                    ? "border-link/40 bg-accent-surface text-link"
                                    : "border-dashed border-border text-muted"
                                }`}
                              >
                                {weekdayName(day, locale)}
                                <span className="sr-only">
                                  {on ? "" : ` (${t("dayOff")})`}
                                </span>
                              </span>
                            );
                          })}
                        </span>
                      ),
                    },
                    {
                      label: t("shift"),
                      value: (
                        <PlanText plan={{ kind: "SCHEDULED", ...schedule }} />
                      ),
                    },
                  ]}
                />
              )}
              <p className="mt-4 text-xs text-muted">{t("readOnly")}</p>
            </Panel>
          </div>
        );
      }}
    </HrQueryState>
  );
}
