"use client";

import { Check, Lock, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { IconButton } from "@/components/ui/IconButton";
import { Skeleton } from "@/components/ui/skeleton";
import { usePointInTimeQuery } from "@/hooks/usePointInTimeQuery";
import { hrRefs } from "@/lib/convex/hrApi";
import { cn } from "@/lib/utils";

import { addDays } from "../format";
import { Ring } from "../parts/Ring";
import { dayInPeriod, type PeriodItem } from "./month";
import type { Readiness } from "./readiness";
import {
  usePlaceCount,
  type LargeCounts,
  type PlaceCount,
} from "./usePlaceCount";

/**
 * A workplace in the month: how many people are finished, its name, and what
 * is left in words. With several workplaces the ring is the button that
 * chooses which one the page is about.
 */
export function WorkplaceRing({
  period,
  chosen,
  unreadable,
  counts,
  statusId,
  disabled,
  onChoose,
}: {
  readonly period: PeriodItem;
  /** The count of the workplace the page is about; the others are read once. */
  readonly chosen: PlaceCount | undefined;
  /** The chosen workplace's draft cannot be calculated. */
  readonly unreadable: boolean;
  readonly counts: LargeCounts;
  /** Names the words of the chosen workplace, for the button they explain. */
  readonly statusId: string | undefined;
  readonly disabled: boolean;
  /** Absent when the month has one workplace. */
  readonly onChoose: (() => void) | undefined;
}) {
  const t = useTranslations("Hr.monthEnd");
  const locale = useLocale();
  const once = usePointInTimeQuery(
    hrRefs.periodPreview,
    chosen !== undefined || period.status !== "DRAFT"
      ? "skip"
      : { periodId: period.id, clockFree: true },
  );
  const answer = once.data;
  const preview = answer?.ok && answer.value.ok ? answer.value : undefined;
  const own = usePlaceCount(period, preview, counts);
  const place = chosen ?? own;
  const failed =
    place.failed || once.error !== undefined || (!!answer && !preview);
  // Choosing another workplace reads it afresh; its ring keeps the last count
  // meanwhile, so it does not empty and fill again.
  const [kept, setKept] = useState<Readiness>();
  if (place.count !== undefined && place.count !== kept) setKept(place.count);
  const count = place.count ?? (failed ? undefined : kept);
  const left = count?.left.length ?? 0;
  const words =
    period.status === "CLOSED"
      ? t("closed")
      : period.status === "CLOSING"
        ? t("closing")
        : unreadable || preview?.view.kind === "TIMEZONE_UNSUPPORTED"
          ? t("unreadable")
          : failed
            ? t("failed")
            : count === undefined
              ? null
              : count.total === 0
                ? t("nobody")
                : left > 0
                  ? t("left", { left, total: count.total })
                  : place.future
                    ? t("from", {
                        date: dayInPeriod(addDays(period.endDate, 1), locale),
                      })
                    : t("ready");
  const body = (
    <>
      {period.status === "CLOSED" ? (
        <Ring done={1} total={1} label={null}>
          <Check />
        </Ring>
      ) : count === undefined || period.status === "CLOSING" ? (
        <Ring done={0} total={0} label={null}>
          {period.status === "CLOSING" ? <Lock /> : ""}
        </Ring>
      ) : (
        <Ring done={count.total - left} total={count.total} />
      )}{" "}
      <span className="min-w-0">
        <span
          className={cn(
            "block text-sm leading-6 wrap-anywhere text-text",
            (chosen !== undefined || onChoose === undefined) && "font-semibold",
          )}
        >
          {period.siteName}
        </span>{" "}
        <span
          id={statusId}
          // Counted again, it says what is new.
          aria-live={chosen?.recount ? "polite" : undefined}
          className="block text-[0.8125rem] leading-5 text-muted"
        >
          {words ?? (
            <>
              <span className="sr-only">{t("counting")}</span>
              <Skeleton aria-hidden="true" className="my-0.5 h-4 w-28" />
            </>
          )}
        </span>
      </span>
    </>
  );
  const shape = "flex min-w-0 items-center gap-3 text-left";
  const ring =
    onChoose === undefined ? (
      <div className={shape}>{body}</div>
    ) : (
      <button
        type="button"
        aria-pressed={chosen !== undefined}
        disabled={disabled}
        onClick={onChoose}
        className={cn(
          shape,
          "-m-2 cursor-pointer rounded-xl p-2 focus-ring transition-colors hover:bg-raised disabled:cursor-default",
          chosen !== undefined && "bg-raised",
        )}
      >
        {body}
      </button>
    );
  // One frame with and without the icon, so the ring keeps its focus.
  return (
    <div className="flex min-w-0 items-center gap-3">
      {ring}
      {chosen?.recount === undefined || period.status !== "DRAFT" ? null : (
        <IconButton
          label={t("recount")}
          pending={chosen.recounting}
          keepFocusWhilePending
          disabled={disabled}
          onClick={chosen.recount}
        >
          <RefreshCw aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}
