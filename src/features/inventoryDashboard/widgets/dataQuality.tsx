"use client";

import { useTranslations } from "next-intl";
import { useQuality } from "../dashboardApi";
import {
  StatusIcon,
  WhenReady,
  WidgetCard,
  useNumbers,
  type WidgetProps,
} from "./parts";

/** A share below this needs attention (the mockups' line). */
export const GOOD_SHARE_PCT = 90;

export const sharePct = (part: number, total: number) =>
  total > 0 ? Math.round((part / total) * 1000) / 10 : null;

interface QualityRow {
  readonly id: string;
  readonly label: string;
  /** Null when nothing is there to judge. */
  readonly pct: number | null;
  /** "48 of 50 jobs", or why there is no share. */
  readonly count: string;
  readonly breakdown?: string | undefined;
  readonly meaning: string;
}

/**
 * Data quality now: each row a share with its count and what it means. A
 * share under 90% carries a warning icon and says so to screen readers.
 */
export function DataQuality({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.quality");
  const state = useQuality(ctx);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      title={t("title")}
      note={t("intro")}
    >
      <WhenReady state={state}>
        {({ jobs, pallets }) => {
          const rows: QualityRow[] = [];
          if (jobs && jobs.total > 0) {
            const { dates } = jobs;
            const ofJobs = (part: number) =>
              t("ofJobs", { part, total: jobs.total });
            rows.push(
              {
                id: "dates",
                label: t("dates"),
                pct: sharePct(dates.readable, jobs.total),
                count: ofJobs(dates.readable),
                breakdown: t("datesBreakdown", dates),
                meaning: t("defDates"),
              },
              {
                id: "located",
                label: t("located"),
                pct: sharePct(jobs.located, jobs.total),
                count: ofJobs(jobs.located),
                meaning: t("defLocated"),
              },
              {
                id: "ai",
                label: t("ai"),
                pct: sharePct(jobs.aiAccepted, jobs.aiRead),
                count:
                  jobs.aiRead > 0
                    ? t("ofAiJobs", {
                        part: jobs.aiAccepted,
                        total: jobs.aiRead,
                      })
                    : t("noAi"),
                meaning: t("defAi"),
              },
            );
          }
          // Shown only when the warehouse has pallets.
          if (pallets && pallets.total > 0)
            rows.push({
              id: "measured",
              label: t("measured"),
              pct: sharePct(pallets.measured, pallets.total),
              count: t("ofPallets", {
                part: pallets.measured,
                total: pallets.total,
              }),
              meaning: t("defMeasured"),
            });
          return (
            <>
              {jobs === null ? (
                <p className="text-sm text-muted">{t("tooManyJobs")}</p>
              ) : jobs.total === 0 ? (
                <p className="text-sm text-muted">{t("noJobs")}</p>
              ) : null}
              {rows.length ? (
                <ul className="space-y-3">
                  {rows.map((row) => (
                    <QualityItem key={row.id} row={row} />
                  ))}
                </ul>
              ) : null}
              {pallets === null ? (
                <p className="mt-2 text-sm text-muted">{t("tooManyPallets")}</p>
              ) : null}
            </>
          );
        }}
      </WhenReady>
    </WidgetCard>
  );
}

function QualityItem({ row }: { readonly row: QualityRow }) {
  const t = useTranslations("InventoryDashboard.quality");
  const numbers = useNumbers();
  const low = row.pct !== null && row.pct < GOOD_SHARE_PCT;
  return (
    <li data-testid={`quality-${row.id}`}>
      <div className="flex items-center gap-2">
        {row.pct === null ? null : (
          <StatusIcon tone={low ? "warning" : "ok"} small />
        )}
        <span className="min-w-0 flex-1 text-sm font-medium text-text">
          {row.label}
          {row.pct === null ? null : (
            <span className="sr-only">
              {" "}
              {low ? t("needsAttention") : t("good")}
            </span>
          )}
        </span>
        <span className="text-sm font-semibold text-text tabular-nums">
          {row.pct === null ? "—" : numbers.pct(row.pct)}
        </span>
      </div>
      {row.pct === null ? null : (
        // The share is printed beside it; the bar only shows it at a glance.
        <span aria-hidden className="mt-1 block h-2 rounded-r-[4px] bg-raised">
          <span
            className="block h-2 rounded-r-[4px] bg-chart-3"
            style={{
              width: `${row.pct}%`,
              minWidth: row.pct > 0 ? 3 : 0,
            }}
          />
        </span>
      )}
      <p className="mt-1 text-xs text-muted">
        {row.count}
        {row.breakdown ? ` · ${row.breakdown}` : null}
      </p>
      <p className="text-xs text-muted">{row.meaning}</p>
    </li>
  );
}
