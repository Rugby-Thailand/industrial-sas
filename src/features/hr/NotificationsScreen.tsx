"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useId, useRef, type RefObject } from "react";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { FilterRadios } from "@/components/system/FilterRadios";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES, hrReviewPath } from "@/lib/navigation";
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
  readonly subjectEmployeeId?: string;
  readonly businessDate?: string;
  readonly resolvedAt?: number;
}
const REVIEW_EVENTS: ReadonlySet<string> = new Set([
  "LEAVE_SUBMITTED",
  "CORRECTION_SUBMITTED",
]);
export function notificationHref(row: NotificationRow): string | undefined {
  if (row.event === "LEAVE_SUBMITTED" && row.resourceId)
    return `${ROUTES.hrLeaveReview}/${encodeURIComponent(row.resourceId)}`;
  if (
    row.event === "CORRECTION_SUBMITTED" &&
    row.subjectEmployeeId &&
    row.businessDate
  )
    return hrReviewPath({
      employeeId: row.subjectEmployeeId,
      date: row.businessDate,
      focus: "decision",
    });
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
  const access = useHrAccess();
  const canReview =
    access.status === "READY" && access.permissions.includes(HR_CODES.review);
  // Back, reload and returning from a record restore the view and its page.
  const [criteria, setCriteria, entry] = useHrListCriteria(
    { unread: "", view: "" },
    "notifications",
  );
  const unreadOnly = criteria.unread === "1";
  // A reviewer without an employee record has no own notices: their
  // default view is To review, and Mine says so calmly instead of erroring.
  const linked = access.employee !== undefined;
  const defaultView = canReview && !linked ? "review" : "mine";
  const reviewing =
    canReview &&
    (criteria.view === "review" ||
      (criteria.view === "" && defaultView === "review"));
  const [cursors, , nav] = useHrCursorStack(
    reviewing ? "review-notices" : "notifications",
    {
      unreadOnly,
      entry,
    },
  );
  const cursor = cursors.at(-1);
  const outcome = useQuery(
    reviewing ? hrRefs.reviewNotices : hrRefs.notifications,
    !reviewing && !linked && canReview
      ? "skip"
      : {
          limit: 20,
          unreadOnly,
          ...(cursor ? { cursor } : {}),
        },
  );
  const viewRef = useRef<HTMLButtonElement>(null);
  return (
    <div className="space-y-section">
      {canReview ? (
        <FilterRadios
          id="hr-notifications-view"
          label={t("view")}
          value={reviewing ? "review" : "mine"}
          options={[
            { value: "mine", label: t("viewMine") },
            { value: "review", label: t("viewReview") },
          ]}
          onChange={(value) =>
            setCriteria({ view: value === defaultView ? "" : value })
          }
          wrap
        />
      ) : null}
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
      {!reviewing && !linked && canReview ? (
        <EmptyState
          icon={<Bell />}
          title={t("mineUnlinked")}
          body={t("mineUnlinkedHint")}
        />
      ) : (
        <OutcomeGate outcome={outcome}>
          {({ value }) =>
            value.ok ? (
              <NotificationsPage
                key={reviewing ? "review" : "mine"}
                review={reviewing}
                result={value}
                nav={nav}
                fallbackFocus={viewRef}
              />
            ) : (
              <HrInlineError code={value.code} />
            )
          }
        </OutcomeGate>
      )}
    </div>
  );
}
function NotificationsPage({
  result,
  nav,
  fallbackFocus,
  review,
}: {
  readonly result: {
    readonly items: readonly NotificationRow[];
    readonly nextCursor: string | null;
    readonly hiddenOnPage?: number;
    readonly unreadCount: number;
    readonly unreadCountComplete: boolean;
  };
  readonly nav: HrCursorNav;
  readonly review: boolean;
  readonly fallbackFocus: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("Hr.notifications");
  const tp = useTranslations("Hr.pager");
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
              ? review
                ? "reviewUnreadCount"
                : "unreadCount"
              : review
                ? "reviewUnreadCountIncomplete"
                : "unreadCountIncomplete",
            {
              count: result.unreadCount,
            },
          )}
        </p>
        {review ? null : (
          <Button
            variant="outline"
            size="sm"
            disabled={write.locked || result.unreadCount === 0}
            pending={write.pending}
            onClick={() => void write.submit((requestId) => all({ requestId }))}
          >
            {t("markAll")}
          </Button>
        )}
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
                review={review}
                onMark={() => {
                  marked.current = index;
                }}
              />
            </li>
          ))}
        </ul>
      ) : (result.hiddenOnPage ?? 0) > 0 && result.nextCursor !== null ? (
        <Notice
          tone="neutral"
          title={t("pageHidden")}
          testId="hr-notifications-page-hidden"
        />
      ) : nav.page > 1 ? (
        // A later page with nothing left to show: earlier pages may still.
        <Notice
          tone="neutral"
          title={t("lastPageHidden")}
          testId="hr-notifications-last-page-hidden"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                // This notice, and its button, leave with the page.
                fallbackFocus.current?.focus();
                nav.first();
              }}
            >
              {tp("first")}
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={<Bell />}
          title={t(review ? "reviewEmpty" : "empty")}
          body={t(review ? "reviewEmptyHint" : "emptyHint")}
        />
      )}
      <AnnouncementPager nav={nav} nextCursor={result.nextCursor} />
    </>
  );
}
function NotificationItem({
  row,
  onMark,
  review,
}: {
  readonly row: NotificationRow;
  readonly onMark: () => void;
  readonly review: boolean;
}) {
  const t = useTranslations("Hr.notifications");
  const mark = useMutation(hrRefs.markNotification);
  const markReview = useMutation(hrRefs.markReviewNotice);
  // Reviewer notices are a separate command: recovery checks its operation.
  const write = useHrWrite(
    `${review ? "review-notice-read" : "notification-read"}:${row._id}`,
  );
  usePendingGuard(write.pending);
  const titleId = useId();
  const subjectId = useId();
  const markId = useId();
  // Reviewer notices share a generic title: each control names the employee.
  const subject = REVIEW_EVENTS.has(row.event);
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
      // The title link covers the whole card, padding included; Mark read and
      // any write feedback below the line sit above it.
      className="relative space-y-2 px-3 py-1.5 [&>*+*]:relative"
      data-testid="hr-notification"
    >
      <div className="flex min-h-touch items-center gap-2">
        <span
          aria-hidden
          className={`size-2 shrink-0 rounded-full ${row.unread ? "bg-accent" : ""}`}
        />
        <div className="min-w-0 flex-1 text-sm leading-5">
          <h2 className="inline">
            {href ? (
              <Link
                id={titleId}
                href={href}
                aria-labelledby={
                  subject ? `${titleId} ${subjectId}` : undefined
                }
                data-notification-title
                className="rounded-sm font-semibold wrap-anywhere text-link underline-offset-4 focus-ring after:absolute after:inset-0 hover:underline"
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
          </h2>
          {row.unread ? (
            <span className="sr-only">{` · ${t("unread")}`}</span>
          ) : null}
          {/* Phones put the time on its own line rather than splitting the
              title; wider screens keep one dense line. */}
          <span className="block text-xs whitespace-nowrap text-muted sm:inline">
            <span className="hidden sm:inline">{" · "}</span>
            <AnnouncementTime at={row.createdAt} />
            {row.resolvedAt === undefined ? "" : ` · ${t("resolved")}`}
          </span>
          {subject ? (
            <p id={subjectId} className="wrap-anywhere text-text">
              {row.title}
            </p>
          ) : null}
        </div>
        {row.unread ? (
          <Button
            variant="ghost"
            size="sm"
            // Above the row's link, and still catching a tap while busy.
            className="relative disabled:pointer-events-auto"
            id={markId}
            {...(subject
              ? { "aria-labelledby": `${markId} ${titleId} ${subjectId}` }
              : { "aria-describedby": titleId })}
            disabled={write.locked}
            pending={write.pending}
            onClick={() => {
              armed.current = true;
              onMark();
              void write.submit((requestId) =>
                review
                  ? markReview({ requestId, noticeId: row._id })
                  : mark({ requestId, notificationId: row._id }),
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
