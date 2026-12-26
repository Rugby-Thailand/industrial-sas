"use client";
import { TextLink } from "@/components/ui/TextLink";
import { useLocale, useTranslations } from "next-intl";
import { CursorPagination } from "@/components/system/CursorPagination";
import { hrReviewPath } from "@/lib/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { HrPagedState, useHrPagedQuery } from "./HrPagedList";
import { HrInlineError } from "./HrShared";
import { formatBusinessDate } from "./format";
export function CorrectionAlerts() {
  const t = useTranslations("Hr.notifications");
  const locale = useLocale();
  const { view, paging } = useHrPagedQuery(
    hrRefs.correctionAlertsPage,
    {},
    "review-correction-alerts",
  );
  return (
    <section aria-label={t("reviewCorrections")} className="space-y-2">
      <HrPagedState
        view={view}
        refused={(code) => <HrInlineError code={code} />}
      >
        {(_value, items) =>
          items.length ? (
            <>
              <h2 className="font-semibold">{t("reviewCorrections")}</h2>
              <ul>
                {items.map((item) => (
                  <li key={item.id}>
                    <TextLink
                      href={hrReviewPath({
                        employeeId: item.employeeId,
                        date: item.businessDate,
                      })}
                    >
                      {item.employeeName} ·{" "}
                      {formatBusinessDate(item.businessDate, locale, {
                        weekday: true,
                        short: true,
                      })}
                    </TextLink>
                  </li>
                ))}
              </ul>
            </>
          ) : null
        }
      </HrPagedState>
      <CursorPagination {...paging} label={t("reviewCorrections")} />
    </section>
  );
}
