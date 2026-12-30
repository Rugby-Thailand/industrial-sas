"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { CountPill } from "@/components/shell/entryCounts";
import { useConnectionStall } from "@/components/system/connectionStall";
import { Notice } from "@/components/ui/Notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { Link } from "@/i18n/navigation";
import { quickMenuTile } from "@/lib/quickMenuCatalog";
import {
  unreadBadgeText,
  type QuickMenuKey,
} from "../../../convex/model/home/quickMenu";

const LOADING_CUE_DELAY_MS = 250;
/** Three beside what waits and on a phone, one row where there is room. */
const GRID = "grid grid-cols-3 gap-y-1 @min-[34rem]:grid-cols-6";
const TILE =
  "flex h-full min-h-22 min-w-0 flex-col items-center gap-2 rounded-md px-1 py-3.5";

/** A visible cue under the tiles once loading outlasts a blink. */
export function QuickMenuLoadingCue() {
  const t = useTranslations("Home");
  const stalled = useConnectionStall() !== null;
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(true), LOADING_CUE_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (stalled || !(delayed || reducedMotion)) return null;
  return (
    <span
      aria-hidden
      data-home-loading-cue=""
      className="flex min-w-0 items-center gap-1.5 text-xs text-muted"
    >
      <Spinner role={undefined} aria-label={undefined} className="size-3.5" />
      <span className="truncate">{t("loading")}</span>
    </span>
  );
}

/** Loading is only spoken: a line that comes and goes would move the page. */
export function UnreadBadgeStatus({
  state,
  onRetry,
}: {
  readonly state: "pending" | "error" | null;
  readonly onRetry: () => void;
}) {
  const t = useTranslations("Home");
  if (state === null) return null;
  if (state === "pending")
    return (
      <p role="status" className="sr-only">
        {t("badgesLoading")}
      </p>
    );
  return (
    <div className="flex items-center justify-between gap-2 text-sm text-muted">
      <p role="status">{t("badgesUnavailable")}</p>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-link hover:bg-accent-surface hover:text-link"
        onClick={onRetry}
      >
        {t("retryBadges")}
      </Button>
    </div>
  );
}

/** The pinned places: an icon and its name, three beside each other. */
export function QuickMenuTiles({
  denied,
  readFailed,
  loading,
  onRetry,
  pinned,
  count,
  label,
}: {
  readonly denied: boolean;
  readonly readFailed: boolean;
  readonly loading: boolean;
  readonly onRetry: () => void;
  readonly pinned: readonly QuickMenuKey[];
  readonly count: (key: QuickMenuKey) => number;
  readonly label: (key: QuickMenuKey) => string;
}) {
  const t = useTranslations("Home");
  if (denied) return <Notice title={t("denied")} />;
  if (readFailed)
    return (
      <Notice
        tone="warning"
        title={t("readError")}
        action={
          <Button type="button" variant="outline" onClick={onRetry}>
            {t("retry")}
          </Button>
        }
      />
    );
  if (loading)
    return (
      <div role="status" className={GRID}>
        <span className="sr-only">{t("loading")}</span>
        {Array.from({ length: 6 }, (_, index) => (
          <div
            key={index}
            aria-hidden
            data-quick-menu-skeleton=""
            className={TILE}
          >
            <Skeleton className="size-6 rounded-md" />
            <Skeleton className="h-4 w-16 rounded-sm" />
          </div>
        ))}
      </div>
    );
  if (pinned.length === 0)
    return (
      <p className="py-5 text-sm leading-relaxed text-muted">{t("empty")}</p>
    );
  return (
    <ul className={GRID}>
      {pinned.map((key) => {
        const { href, Icon } = quickMenuTile(key);
        const title = label(key);
        const unread = count(key);
        const pill = unreadBadgeText(unread);
        return (
          <li key={key} className="min-w-0">
            <Link
              href={href}
              aria-label={
                pill
                  ? [
                      title,
                      pill === "99+"
                        ? t("unreadOverflow")
                        : t("unread", { count: unread }),
                    ].join(", ")
                  : undefined
              }
              data-unread={pill ? "" : undefined}
              className={`${TILE} touch-press relative text-center text-[13px] leading-[1.45] font-medium text-text focus-ring transition-colors hover:bg-raised`}
            >
              <span className="relative">
                <Icon aria-hidden className="size-6 text-link" />
                {pill ? (
                  <CountPill
                    text={pill}
                    className="absolute -top-1.5 left-full -ml-1.5"
                  />
                ) : null}
              </span>
              <span className="max-w-full wrap-anywhere">{title}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
