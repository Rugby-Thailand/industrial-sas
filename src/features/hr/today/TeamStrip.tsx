"use client";

import { useTranslations } from "next-intl";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Skeleton } from "@/components/ui/skeleton";
import { TextLink } from "@/components/ui/TextLink";
import { useHrQuery } from "@/hooks/useHrQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES } from "@/lib/navigation";

import { GroupNumbers, StatusBar } from "../parts/StatusBar";

/** Where the team is now. A number opens Team today with those people. */
export function TeamStrip() {
  const t = useTranslations("Hr.waiting");
  const everybody = useHrCan(HR_CODES.requests);
  const answer = useHrQuery(hrRefs.teamGroups, {});
  const value = answer?.ok && answer.value.ok ? answer.value : undefined;
  // A lead nobody reports to yet, or a set too large to count: no strip.
  if (answer !== undefined && (value === undefined || value.total === 0))
    return null;
  return (
    <section aria-label={t(everybody ? "everybody" : "team")}>
      <div className="flex items-center justify-between gap-3 pb-1 text-sm leading-6 text-muted">
        <TextLink href={ROUTES.hrTeam} className="min-h-0 text-muted">
          {t(everybody ? "everybody" : "team")}
        </TextLink>
        {value ? (
          <span className="tabular-nums">
            {t("people", { count: value.total })}
          </span>
        ) : null}
      </div>
      {value ? (
        <StatusBar counts={value.groups} />
      ) : (
        <Skeleton aria-hidden="true" className="h-2.5" />
      )}
      <GroupNumbers
        counts={value?.groups ?? null}
        hrefOf={(group) => `${ROUTES.hrTeam}?group=${group}`}
        className="pt-2.5"
      />
    </section>
  );
}
