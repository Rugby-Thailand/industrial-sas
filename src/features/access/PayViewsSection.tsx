"use client";

import { Eye } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { CursorPagination } from "@/components/system/CursorPagination";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import { useKeptResult } from "@/hooks/useKeptResult";
import { DEFAULT_TIME_ZONE } from "@/i18n/routing";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useQuery } from "@/lib/convex/react";
import { formatDateTime } from "@/lib/dateFormat";

/**
 * Who opened whose pay, newest first. It names people and the kind of figure,
 * never an amount. Where HR is not in use nobody has looked, and it stays away.
 */
export function PayViewsSection() {
  const t = useTranslations("Access.payViews");
  const locale = useLocale();
  const paging = useCursorPagination({
    scope: "access-pay-views",
    criteria: 1,
  });
  const outcome = useQuery(
    payrollRefs.payViews,
    paging.cursor === null ? {} : { cursor: paging.cursor },
  );
  const live =
    outcome?.ok === true && outcome.value.ok ? outcome.value : undefined;
  const { data: page } = useKeptResult(
    live,
    outcome === undefined || live ? "pay-views" : null,
    paging.cursor ?? "",
  );
  if (page === undefined || (page.items.length === 0 && paging.page === 1))
    return null;
  return (
    <section className="space-y-2" data-testid="access-pay-views">
      <SectionHeader title={t("heading")} />
      <RowList flush aria-label={t("heading")}>
        {page.items.map((item) => (
          <ListRow
            key={item.id}
            leading={
              <Eye aria-hidden="true" className="size-4 shrink-0 text-muted" />
            }
            title={t("row", {
              viewer: item.viewer ?? t("unknown"),
              employee: item.employeeName || item.employeeCode,
            })}
            facts={`${t(`kind.${item.kind}`)} · ${formatDateTime(item.at, locale, DEFAULT_TIME_ZONE)}`}
          />
        ))}
      </RowList>
      <CursorPagination
        page={paging.page}
        onPrevious={paging.previous}
        onNext={() => {
          if (live && live.nextCursor !== null) paging.next(live.nextCursor);
        }}
        canPrevious={paging.canPrevious}
        canNext={Boolean(live && live.nextCursor !== null)}
        loading={live === undefined}
      />
    </section>
  );
}
