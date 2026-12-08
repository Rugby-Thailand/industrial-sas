"use client";
import { useTranslations } from "next-intl";
import { CursorPagination } from "@/components/system/CursorPagination";
import { Link } from "@/i18n/navigation";
import { hrReviewPath } from "@/lib/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { HrPagedState, useHrPagedQuery } from "./HrPagedList";
import { HrInlineError } from "./HrShared";
export function CorrectionAlerts() {
  const t = useTranslations("Hr.notifications");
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
                    <Link
                      className="inline-flex min-h-touch items-center text-link underline"
                      href={hrReviewPath({
                        employeeId: item.employeeId,
                        date: item.businessDate,
                      })}
                    >
                      {item.employeeName} · {item.businessDate}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          ) : null
        }
      </HrPagedState>
      <CursorPagination {...paging.controls} label={t("reviewCorrections")} />
    </section>
  );
}
