"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState } from "@/components/ui/EmptyState";
import { Label } from "@/components/ui/label";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { SelectControl } from "@/components/ui/SelectControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Toolbar } from "@/components/ui/Toolbar";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, hrPeriodPath } from "@/lib/navigation";

import { useHrListCriteria } from "../HrListCriteria";
import { HrPagedState, useHrPagedQuery } from "../HrPagedList";
import { HrInlineError } from "../HrShared";
import { HrSiteSelect } from "../HrSiteSelect";
import { periodName } from "./month";

const LIST_DEFAULTS = { site: "", status: "" } as const;
const STATUS = {
  DRAFT: "draft",
  CLOSING: "closing",
  CLOSED: "closed",
} as const;

const statusOf = (value: string) =>
  value === "DRAFT" || value === "CLOSING" || value === "CLOSED"
    ? value
    : undefined;

/** Every period of every workplace, newest first, closed workplaces included. */
export function AllPeriods() {
  const t = useTranslations("Hr.periods");
  const locale = useLocale();
  const id = useId();
  const { today } = useHrAccess();
  // Without closing, every period in the list is a closed one.
  const canClose = useHrCan(HR_CODES.close);
  const [criteria, setCriteria, entry] = useHrListCriteria(
    LIST_DEFAULTS,
    "periods",
  );
  const status = canClose ? statusOf(criteria.status) : undefined;
  const { view, paging } = useHrPagedQuery(
    hrRefs.periodsPage,
    {
      ...(criteria.site === "" ? {} : { warehouseId: criteria.site }),
      ...(status === undefined ? {} : { status }),
    },
    "periods",
    entry,
  );
  const filtered = criteria.site !== "" || status !== undefined;
  const clear = (
    <Button
      type="button"
      variant="ghost"
      onClick={() => setCriteria(LIST_DEFAULTS)}
    >
      {t("clearFilters")}
    </Button>
  );
  return (
    <section aria-label={t("tableLabel")} className="space-y-3">
      <Disclosure
        plain
        label={t("filters")}
        defaultOpen={filtered}
        contentClassName="pb-2"
      >
        <Toolbar label={t("filters")}>
          <div className="grid w-full gap-2 sm:w-56">
            <Label htmlFor={`${id}-site`}>{t("site")}</Label>
            <HrSiteSelect
              id={`${id}-site`}
              surface="periods-filter"
              filter
              value={criteria.site}
              onChange={(site) => setCriteria({ site })}
              placeholder={t("allSites")}
              emptyLabel={t("allSites")}
              allLabel={t("allSites")}
              includeInactive
            />
          </div>
          {canClose ? (
            <div className="grid w-full gap-2 sm:w-44">
              <Label htmlFor={`${id}-status`}>{t("status")}</Label>
              <SelectControl
                id={`${id}-status`}
                value={criteria.status}
                onValueChange={(next) => setCriteria({ status: next })}
                placeholder={t("allStatuses")}
                emptyLabel={t("allStatuses")}
                options={[
                  { value: "", label: t("allStatuses") },
                  { value: "DRAFT", label: t("draft") },
                  { value: "CLOSING", label: t("closing") },
                  { value: "CLOSED", label: t("closed") },
                ]}
              />
            </div>
          ) : null}
          {filtered ? clear : null}
        </Toolbar>
      </Disclosure>
      <HrPagedState
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {(value, items) => (
          <div className="space-y-2">
            {value.sitesComplete ? null : (
              <Notice
                tone="warning"
                role="alert"
                title={t("sitesIncomplete")}
                testId="hr-periods-incomplete"
              />
            )}
            {items.length === 0 ? (
              filtered ? (
                <EmptyState
                  title={t("noMatches")}
                  body={t("noMatchesHint")}
                  action={clear}
                />
              ) : (
                <EmptyState title={t("empty")} />
              )
            ) : (
              <RowList flush>
                {items.map((period) => (
                  <ListRow
                    key={period.id}
                    href={hrPeriodPath(period.id)}
                    title={periodName(period, locale, today)}
                    facts={
                      period.siteActive
                        ? period.siteName
                        : `${period.siteName} · ${t("siteInactive")}`
                    }
                    status={
                      <StatusBadge
                        tone={
                          period.status === "CLOSED" ? "success" : "pending"
                        }
                        label={t(STATUS[statusOf(period.status) ?? "DRAFT"])}
                      />
                    }
                  />
                ))}
              </RowList>
            )}
          </div>
        )}
      </HrPagedState>
      <CursorPagination {...paging} label={t("pagination")} />
    </section>
  );
}
