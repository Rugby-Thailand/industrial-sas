"use client";

import { useTranslations } from "next-intl";

import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQueryParams } from "@/lib/deepLink";
import { HR_CODES, readMeView } from "@/lib/navigation";
import { useHrCan } from "@/components/providers/HrAccessProvider";

import { HrGate, HrQueryState, useHrBack } from "./HrShared";
import { JobDetails } from "./me/JobDetails";
import { LineRow, MeRows } from "./me/MeRows";
import { OwnDocuments } from "./me/OwnDocuments";
import { OwnLetters } from "./me/OwnLetters";

/** Me: my time, my job, holidays, papers, letters and LINE (`/hr/profile`). */
export function HrProfileScreen() {
  const t = useTranslations("Hr.profile");
  const view = readMeView(useQueryParams());
  const back = useHrBack();
  const may = useHrCan(HR_CODES.self);
  // No minute refresh: only `employed` uses the date, and it changes just on
  // the first and last day of employment. A reload or record change renews it.
  const outcome = useHrQuery(hrRefs.profile, may ? {} : "skip", false);
  const profile = outcome?.ok === true ? outcome.value : undefined;
  const name =
    view === null && profile?.linked === true
      ? profile.employee.displayName
      : null;
  return (
    <>
      <PageHeader
        compact
        title={name ?? t(view ?? "title")}
        leading={
          name === null ? undefined : (
            <EntityAvatar name={name} className="mr-2" />
          )
        }
        {...back}
      />
      <HrGate code={HR_CODES.self}>
        {view === "documents" ? (
          <OwnDocuments />
        ) : view === "letters" ? (
          <OwnLetters />
        ) : (
          <HrQueryState outcome={outcome}>
            {() =>
              profile === undefined ? null : !profile.linked ? (
                <Notice
                  tone="neutral"
                  title={t("notLinked")}
                  body={t("notLinkedHint")}
                  testId="hr-profile-unlinked"
                />
              ) : view === "details" ? (
                <JobDetails employee={profile.employee} />
              ) : (
                <div className="space-y-2">
                  {profile.employee.status === "ACTIVE" &&
                  profile.employed ? null : (
                    <Notice
                      tone="warning"
                      title={t("notActive")}
                      body={t("notActiveHint")}
                    />
                  )}
                  <MeRows />
                </div>
              )
            }
          </HrQueryState>
        )}
      </HrGate>
      {view === null ? <LineRow /> : null}
    </>
  );
}
