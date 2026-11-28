"use client";

import { useHrQuery } from "@/hooks/useHrQuery";
import { useLocale, useTranslations } from "next-intl";

import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";

import { formatBusinessDate, workDayRuns } from "./format";
import { Facts, HrGate, HrQueryState, PlanText, useHrBack } from "./HrShared";
import { HrInitials } from "./HrUi";

export function HrProfileScreen() {
  const t = useTranslations("Hr.profile");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back} />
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
        const workDays = schedule ? workDayRuns(schedule.workDays, locale) : "";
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
              <p className="text-sm text-muted">{t("readOnly")}</p>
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
                <p
                  className="text-base leading-6 text-text"
                  data-testid="hr-profile-shift"
                >
                  {workDays === "" ? (
                    t("noWorkDays")
                  ) : (
                    <>
                      {workDays ?? t("everyDay")}
                      {" · "}
                      <PlanText plan={{ kind: "SCHEDULED", ...schedule }} />
                    </>
                  )}
                </p>
              )}
            </Panel>
          </div>
        );
      }}
    </HrQueryState>
  );
}
