"use client";

import { useTranslations } from "next-intl";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { StatusIcon } from "@/components/ui/StatusIcon";
import { useQuality, type Ready } from "../dashboardApi";
import {
  WhenReady,
  WidgetCard,
  useFold,
  useNumbers,
  type WidgetProps,
} from "./parts";

/** A share below this needs attention (the mockups' line). */
const GOOD_SHARE_PCT = 90;
/** A share that needs attention; one with nothing to judge does not. */
const low = (row: QualityRow) => row.pct !== null && row.pct < GOOD_SHARE_PCT;

const sharePct = (part: number, total: number) =>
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

type Quality = Ready<"quality">;

/** Each check with its share, count and meaning; pallets only when there are any. */
function useQualityRows(quality: Quality | null): QualityRow[] {
  const t = useTranslations("InventoryDashboard.quality");
  if (quality === null) return [];
  const { jobs, pallets } = quality;
  const rows: QualityRow[] = [];
  if (jobs && jobs.total > 0) {
    const { dates } = jobs;
    const ofJobs = (part: number) => t("ofJobs", { part, total: jobs.total });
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
            ? t("ofAiJobs", { part: jobs.aiAccepted, total: jobs.aiRead })
            : t("noAi"),
        meaning: t("defAi"),
      },
    );
  }
  if (pallets && pallets.total > 0)
    rows.push({
      id: "measured",
      label: t("measured"),
      pct: sharePct(pallets.measured, pallets.total),
      count: t("ofPallets", { part: pallets.measured, total: pallets.total }),
      meaning: t("defMeasured"),
    });
  return rows;
}

/**
 * Data quality now: one meter per check. A share under 90% carries a warning
 * icon and says so to screen readers; counts and meanings sit behind the ⓘ.
 * On a phone it starts folded while every check is good (it reads to know).
 */
export function DataQuality({ ctx, size, definition }: WidgetProps) {
  const t = useTranslations("InventoryDashboard.quality");
  const state = useQuality(ctx);
  const value = state.status === "ready" ? state.value : null;
  const rows = useQualityRows(value);
  // As the card warns: nothing to judge (no AI reads) is no warning.
  const allGood =
    value?.jobs != null &&
    value.pallets != null &&
    rows.length > 0 &&
    !rows.some(low);
  const fold = useFold(true, allGood);
  return (
    <WidgetCard
      ctx={ctx}
      definition={definition}
      size={size}
      fold={fold}
      info={
        <>
          <p>{t("intro")}</p>
          <DescriptionList
            items={rows.map((row) => ({
              id: row.id,
              label: row.label,
              value: (
                <>
                  {row.count}
                  {row.breakdown ? ` · ${row.breakdown}` : null}
                  <span className="block font-normal text-muted">
                    {row.meaning}
                  </span>
                </>
              ),
            }))}
          />
        </>
      }
    >
      <WhenReady state={state}>
        {({ jobs, pallets }) => (
          <>
            {jobs === null ? (
              <p className="text-sm text-muted">{t("tooManyJobs")}</p>
            ) : jobs.total === 0 ? (
              <p className="text-sm text-muted">{t("noJobs")}</p>
            ) : null}
            {rows.length ? (
              <ul>
                {rows.map((row) => (
                  <QualityItem key={row.id} row={row} />
                ))}
              </ul>
            ) : null}
            {pallets === null ? (
              <p className="mt-2 text-sm text-muted">{t("tooManyPallets")}</p>
            ) : null}
          </>
        )}
      </WhenReady>
    </WidgetCard>
  );
}

function QualityItem({ row }: { readonly row: QualityRow }) {
  const t = useTranslations("InventoryDashboard.quality");
  const numbers = useNumbers();
  const warn = low(row);
  return (
    <li
      data-testid={`quality-${row.id}`}
      title={row.count}
      className="grid grid-cols-[18px_1fr_auto] items-center gap-x-2 py-1.5"
    >
      {row.pct === null ? (
        <span />
      ) : (
        <StatusIcon tone={warn ? "warning" : "success"} plain />
      )}
      <span className="min-w-0 text-[13px] text-text">
        {row.label}
        {row.pct === null ? null : (
          <span className="sr-only">
            {" "}
            {warn ? t("needsAttention") : t("good")}
          </span>
        )}
      </span>
      <span className="text-[13px] font-semibold text-text tabular-nums">
        {row.pct === null ? "—" : numbers.pct(row.pct)}
      </span>
      {row.pct === null ? null : (
        // The share is printed beside it; the meter only shows it at a glance.
        <span
          aria-hidden
          className="col-span-2 col-start-2 mt-1 block h-1.5 rounded-[3px] bg-data-track"
        >
          <span
            className="block h-1.5 rounded-[3px] bg-data-1"
            style={{
              width: `${row.pct}%`,
              minWidth: row.pct > 0 ? 3 : 0,
            }}
          />
        </span>
      )}
    </li>
  );
}
