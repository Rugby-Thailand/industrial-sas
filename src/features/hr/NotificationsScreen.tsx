"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useId, useRef, type RefObject } from "react";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";
import { AnnouncementPager, AnnouncementTime } from "./AnnouncementsScreen";
import { HrGate, HrInlineError, useHrBack, WriteFeedback } from "./HrShared";
import { useHrWrite } from "./useHrWrite";
import { useHrListCriteria } from "./HrListCriteria";
import { useHrCursorStack, type HrCursorNav } from "./HrPagedList";

interface NotificationRow {
  readonly _id: string;
  readonly title: string;
  readonly createdAt: number;
  readonly unread: boolean;
  readonly event: string;
  readonly announcementId?: string;
  readonly resourceId?: string;
}
export function notificationHref(row: NotificationRow): string | undefined {
  if (row.event === "ANNOUNCEMENT_PUBLISHED" && row.announcementId)
    return `/hr/announcements/${encodeURIComponent(row.announcementId)}`;
  if (row.event === "LEAVE_DECIDED" && row.resourceId)
    return `/hr/leave/${encodeURIComponent(row.resourceId)}`;
  if (row.event === "CORRECTION_DECIDED" && row.resourceId)
    return `/hr/requests/${encodeURIComponent(row.resourceId)}`;
  if (row.event === "PAYSLIP_PUBLISHED" && row.resourceId)
    return `/hr/payslips/${encodeURIComponent(row.resourceId)}`;
  return undefined;
}
/** Focus left with a removed or disabled control (browsers differ here). */
function focusLost(): boolean {
  const active = document.activeElement;
  return (
    !active ||
    active === document.body ||
    !active.isConnected ||
    (active instanceof HTMLButtonElement && active.disabled)
  );
}
export function HrNotificationsScreen() {
  const t = useTranslations("Hr.notifications");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back} />
      <HrGate code={HR_CODES.self}>
        <NotificationsContent />
      </HrGate>
    </>
  );
}
function NotificationsContent() {
  const t = useTranslations("Hr.notifications");
  // The view lives in the URL, so Back, reload and returning from a
  // linked record restore it together with its page.
  const [criteria, setCriteria, entry] = useHrListCriteria(
    { unread: "" },
    "notifications",
  );
  const unreadOnly = criteria.unread === "1";
  const [cursors, , nav] = useHrCursorStack("notifications", {
    unreadOnly,
    entry,
  });
  const cursor = cursors.at(-1);
  const outcome = useQuery(hrRefs.notifications, {
    limit: 20,
    unreadOnly,
    ...(cursor ? { cursor } : {}),
  });
  const viewRef = useRef<HTMLButtonElement>(null);
  return (
    <div className="space-y-section">
      <div
        role="group"
        aria-label={t("filters")}
        className="inline-flex rounded-lg border border-border bg-surface p-1"
      >
        {(["", "1"] as const).map((value) => {
          const pressed = criteria.unread === value;
          return (
            <Button
              key={value || "all"}
              ref={value === "1" ? viewRef : undefined}
              size="sm"
              variant={pressed ? "active" : "ghost"}
              aria-pressed={pressed}
              onClick={() => {
                if (!pressed) setCriteria({ unread: value });
              }}
            >
              {t(value ? "unreadView" : "allView")}
            </Button>
          );
        })}
      </div>
      <OutcomeGate outcome={outcome}>
        {({ value }) =>
          value.ok ? (
            <NotificationsPage
              result={value}
              nav={nav}
              fallbackFocus={viewRef}
            />
          ) : (
            <HrInlineError code={value.code} />
          )
        }
      </OutcomeGate>
    </div>
  );
}
function NotificationsPage({
  result,
  nav,
  fallbackFocus,
}: {
  readonly result: {
    readonly items: readonly NotificationRow[];
    readonly nextCursor: string | null;
    readonly unreadCount: number;
    readonly unreadCountComplete: boolean;
  };
  readonly nav: HrCursorNav;
  readonly fallbackFocus: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("Hr.notifications");
  const all = useMutation(hrRefs.markAllNotifications);
  const write = useHrWrite<{ written: true; moreUnread: boolean }>(
    "notifications-mark-all",
  );
  usePendingGuard(write.pending);
  const listRef = useRef<HTMLUListElement>(null);
  // Marking a row read removes its action (or the whole row in the Unread
  // view). Keep keyboard focus at the same position instead of the page body.
  const marked = useRef<number | null>(null);
  useEffect(() => {
    const index = marked.current;
    if (index === null) return;
    if (!focusLost()) {
      if (!listRef.current?.contains(document.activeElement))
        marked.current = null;
      return;
    }
    marked.current = null;
    const rows = listRef.current?.querySelectorAll<HTMLElement>(
      "[data-notification-title]",
    );
    const target = rows?.length
      ? rows[Math.min(index, rows.length - 1)]
      : fallbackFocus.current;
    target?.focus();
  }, [result.items, fallbackFocus]);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text" role="status">
          {t(
            result.unreadCountComplete
              ? "unreadCount"
              : "unreadCountIncomplete",
            {
              count: result.unreadCount,
            },
          )}
        </p>
        <Button
          variant="outline"
          size="sm"
          disabled={write.locked || result.unreadCount === 0}
          pending={write.pending}
          onClick={() => void write.submit((requestId) => all({ requestId }))}
        >
          {t("markAll")}
        </Button>
      </div>
      <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
      {write.state.kind === "SAVED" && write.state.value.moreUnread ? (
        <Notice
          tone="warning"
          title={t("moreUnread")}
          body={t("moreUnreadHint")}
        />
      ) : null}
      {result.items.length ? (
        <ul
          ref={listRef}
          className="divide-y divide-border rounded-xl border border-border bg-surface"
          data-testid="hr-notification-list"
        >
          {result.items.map((row, index) => (
            <li key={row._id}>
              <NotificationItem
                row={row}
                onMark={() => {
                  marked.current = index;
                }}
              />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState icon={<Bell />} title={t("empty")} body={t("emptyHint")} />
      )}
      <AnnouncementPager nav={nav} nextCursor={result.nextCursor} />
    </>
  );
}
function NotificationItem({
  row,
  onMark,
}: {
  readonly row: NotificationRow;
  readonly onMark: () => void;
}) {
  const t = useTranslations("Hr.notifications");
  const mark = useMutation(hrRefs.markNotification);
  const write = useHrWrite(`notification-read:${row._id}`);
  usePendingGuard(write.pending);
  const titleId = useId();
  const rowRef = useRef<HTMLDivElement>(null);
  const armed = useRef(false);
  const settled = write.state.kind !== "PENDING";
  // A settled read (or its failure) keeps focus inside this row: retry first,
  // then the remaining action, then the title.
  useEffect(() => {
    if (!settled || !armed.current) return;
    if (!focusLost()) return;
    armed.current = false;
    const element = rowRef.current;
    const target = [
      "[data-testid^='hr-write'] button:not(:disabled)",
      "button:not(:disabled)",
      "[data-notification-title]",
    ]
      .map((selector) => element?.querySelector<HTMLElement>(selector))
      .find(Boolean);
    target?.focus();
  }, [settled, row.unread]);
  const href = notificationHref(row);
  const title =
    row.event !== "ANNOUNCEMENT_PUBLISHED" && t.has(`event.${row.event}`)
      ? t(`event.${row.event}`)
      : row.title;
  // The title opens the record; marking read is a separate, quieter action.
  return (
    <div
      ref={rowRef}
      className="space-y-2 px-3 py-1.5"
      data-testid="hr-notification"
    >
      <div className="flex min-h-touch items-center gap-2">
        <span
          aria-hidden
          className={`size-2 shrink-0 rounded-full ${row.unread ? "bg-accent" : ""}`}
        />
        <p className="min-w-0 flex-1 text-sm leading-5">
          {href ? (
            <Link
              id={titleId}
              href={href}
              data-notification-title
              className="rounded-sm font-semibold wrap-anywhere text-link underline-offset-4 focus-ring hover:underline"
            >
              {title}
            </Link>
          ) : (
            <span
              id={titleId}
              tabIndex={-1}
              data-notification-title
              className="font-semibold wrap-anywhere text-text"
            >
              {title}
            </span>
          )}
          {row.unread ? (
            <span className="sr-only">{` · ${t("unread")}`}</span>
          ) : null}
          <span className="text-xs whitespace-nowrap text-muted">
            {" · "}
            <AnnouncementTime at={row.createdAt} />
          </span>
        </p>
        {row.unread ? (
          <Button
            variant="ghost"
            size="sm"
            aria-describedby={titleId}
            disabled={write.locked}
            pending={write.pending}
            onClick={() => {
              armed.current = true;
              onMark();
              void write.submit((requestId) =>
                mark({ requestId, notificationId: row._id }),
              );
            }}
          >
            {t("markRead")}
          </Button>
        ) : null}
      </div>
      {write.state.kind === "SAVED" ? null : (
        <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
      )}
    </div>
  );
}
