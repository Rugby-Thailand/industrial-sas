"use client";

import type { FunctionReturnType } from "convex/server";
import { EntityAvatar } from "@/components/ui/EntityAvatar";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { CountBadge } from "@/components/ui/CountBadge";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { TextLink } from "@/components/ui/TextLink";
import { useBusinessDate, useBusinessDateText } from "@/hooks/useBusinessClock";
import { useQuery } from "@/lib/convex/react";
import { customerPath, ROUTES } from "@/lib/navigation";
import { api } from "../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import { DUE_GROUPS } from "../../../convex/model/customers/due";

type DueOutcome =
  FunctionReturnType<typeof api.customers.due.listDueCustomers> | undefined;

/** Customers with jobs due by the organisation's own date; no access, no list. */
export function useDueCustomers({
  enabled = true,
  summaryOnly = false,
}: {
  readonly enabled?: boolean;
  readonly summaryOnly?: boolean;
} = {}) {
  const { navigationPermissions, organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const available = navigationPermissions.includes(
    NAVIGATION_PERMISSION.storageLayouts,
  );
  const outcome = useQuery(
    api.customers.due.listDueCustomers,
    enabled && available && today
      ? { today, ...(summaryOnly ? { summaryOnly: true } : {}) }
      : "skip",
  );
  return {
    /** Who may see it is known before the list is. */
    available: available && !(outcome?.ok && outcome.value === null),
    outcome,
  };
}

/** How many customers have something due, once known. */
export function DueCount({ outcome }: { readonly outcome: DueOutcome }) {
  const list = outcome?.ok ? outcome.value : null;
  if (!list) return null;
  const count = list.dueCustomerCount ?? list.customers.length;
  return <CountBadge count={count} more={!list.complete} />;
}

/** Leaf badge for the inactive Due tab so updates never re-render the list. */
export function DueSummaryBadge() {
  const { outcome } = useDueCustomers({ summaryOnly: true });
  return <DueCount outcome={outcome} />;
}

/** Each customer once, under what is most urgent for them, earliest date first. */
export function CustomerDueList({ outcome }: { readonly outcome: DueOutcome }) {
  const t = useTranslations("Customers.due");
  const id = useId();
  const shortDate = useBusinessDateText({ day: "numeric", month: "short" });
  if (outcome === undefined)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
      />
    );
  const list = outcome.value;
  if (!list) return null;
  const { customers, soonDays, undated, unlinked, complete } = list;
  const groupTitle = {
    LATE: t("late"),
    TODAY: t("today"),
    SOON: soonDays === null ? t("soon") : t("soonDays", { days: soonDays }),
  };
  return (
    <div className="space-y-4" data-testid="customer-due-list">
      {customers.length === 0 ? (
        <EmptyState
          compact
          title={t("empty")}
          body={
            soonDays === null
              ? t("emptyBody")
              : t("emptyBodyDays", { days: soonDays })
          }
        />
      ) : (
        DUE_GROUPS.map((group) => {
          const rows = customers.filter((customer) => customer.group === group);
          if (rows.length === 0) return null;
          return (
            <section
              key={group}
              aria-labelledby={`${id}-${group}`}
              className="space-y-2"
            >
              <SectionHeader
                id={`${id}-${group}`}
                title={groupTitle[group]}
                meta={
                  <CountBadge
                    count={rows.length}
                    tone={group === "LATE" ? "danger" : "neutral"}
                  />
                }
              />
              <RowList>
                {rows.map((customer) => (
                  <ListRow
                    key={customer.customerId}
                    href={customerPath(customer.customerId)}
                    title={customer.name}
                    leading={
                      <EntityAvatar
                        shape="company"
                        name={customer.name}
                        seed={customer.code}
                      />
                    }
                    facts={[
                      customer.code,
                      customer.late && t("lateJobs", { count: customer.late }),
                      customer.today &&
                        t("todayJobs", { count: customer.today }),
                      customer.soon && t("soonJobs", { count: customer.soon }),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    value={shortDate(customer.earliestOn)}
                  />
                ))}
              </RowList>
            </section>
          );
        })
      )}
      {complete ? null : <p className="text-sm text-muted">{t("partial")}</p>}
      {unlinked ? (
        <p className="text-sm text-muted">
          {t("unlinked", { count: unlinked })}{" "}
          <TextLink href={ROUTES.customerReview}>{t("review")}</TextLink>
        </p>
      ) : null}
      {undated.jobs ? (
        <p className="text-sm text-muted">
          {t(undated.complete ? "undated" : "undatedPartial", {
            count: undated.jobs,
          })}
        </p>
      ) : null}
    </div>
  );
}
