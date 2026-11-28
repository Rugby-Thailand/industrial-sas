"use client";

import { useMutation, useQuery } from "convex/react";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { FilterRadios } from "@/components/system/FilterRadios";
import { HR_CODES, ROUTES, hrReviewPath } from "@/lib/navigation";
import { AnnouncementPager, AnnouncementTime } from "./AnnouncementsScreen";
import { HrGate, HrInlineError, useHrBack, WriteFeedback } from "./HrShared";
import { HrToolbar } from "./HrUi";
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
/** Reviewer work: the row's title is the employee it is about. */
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
  // The filters live in the URL, so Back, reload and returning from a
  // linked record restore them together with their page.
  const [criteria, setCriteria, entry] = useHrListCriteria(
    { unread: "", view: "" },
    "notifications",
  );
  const unreadOnly = criteria.unread === "1";
  const reviewing = canReview && criteria.view === "review";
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
            setCriteria({ view: value === "review" ? "review" : "" })
          }
          wrap
        />
      ) : null}
      {reviewing ? (
        <ReviewNotices
          unreadOnly={unreadOnly}
          entry={entry}
          toggle={(next) => setCriteria({ unread: next ? "1" : "" })}
        />
      ) : (
        <OwnNotifications
          unreadOnly={unreadOnly}
          entry={entry}
          toggle={(next) => setCriteria({ unread: next ? "1" : "" })}
        />
      )}
    </div>
  );
}

/** All beside Unread, as one explicit choice (UX-102). */
function UnreadFilter({
  unreadOnly,
  toggle,
}: {
  readonly unreadOnly: boolean;
  readonly toggle: (unreadOnly: boolean) => void;
}) {
  const t = useTranslations("Hr.notifications");
  const id = useId();
  return (
    <FilterRadios
      id={`${id}-unread`}
      label={t("filterLabel")}
      value={unreadOnly ? "unread" : "all"}
      options={[
        { value: "all", label: t("filterAll") },
        { value: "unread", label: t("unread") },
      ]}
      onChange={(value) => toggle(value === "unread")}
      wrap
    />
  );
}

function OwnNotifications({
  unreadOnly,
  entry,
  toggle,
}: {
  readonly unreadOnly: boolean;
  readonly entry: string | null;
  readonly toggle: (unreadOnly: boolean) => void;
}) {
  const t = useTranslations("Hr.notifications");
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
  return (
    <>
      <HrToolbar label={t("filters")}>
        <UnreadFilter unreadOnly={unreadOnly} toggle={toggle} />
      </HrToolbar>
      <OutcomeGate outcome={outcome}>
        {({ value }) =>
          value.ok ? (
            <NotificationsPage result={value} nav={nav} />
          ) : (
            <HrInlineError code={value.code} />
          )
        }
      </OutcomeGate>
    </>
  );
}

/**
 * Requests waiting for this reviewer (UX-032). The server lists only
 * notices the reviewer may still act on and names employees from their
 * current record; marking read is checked the same way.
 */
function ReviewNotices({
  unreadOnly,
  entry,
  toggle,
}: {
  readonly unreadOnly: boolean;
  readonly entry: string | null;
  readonly toggle: (unreadOnly: boolean) => void;
}) {
  const t = useTranslations("Hr.notifications");
  const [cursors, , nav] = useHrCursorStack("review-notices", {
    unreadOnly,
    entry,
  });
  const cursor = cursors.at(-1);
  const outcome = useQuery(hrRefs.reviewNotices, {
    limit: 20,
    unreadOnly,
    ...(cursor ? { cursor } : {}),
  });
  return (
    <>
      <HrToolbar label={t("filters")}>
        <UnreadFilter unreadOnly={unreadOnly} toggle={toggle} />
      </HrToolbar>
      <OutcomeGate outcome={outcome}>
        {({ value }) =>
          value.ok ? (
            <>
              <p className="text-sm text-text">
                {t(
                  value.unreadCountComplete
                    ? "reviewUnreadCount"
                    : "reviewUnreadCountIncomplete",
                  { count: value.unreadCount },
                )}
              </p>
              {value.items.length ? (
                <ul className="divide-y divide-border rounded-xl border border-border bg-surface px-3">
                  {value.items.map((row) => (
                    <li key={row._id}>
                      <NotificationItem row={row} review />
                    </li>
                  ))}
                </ul>
              ) : (value.hiddenOnPage ?? 0) > 0 && value.nextCursor !== null ? (
                // Rows of this page are no longer the reviewer's to see; more
                // pages may still hold some.
                <Notice
                  tone="neutral"
                  title={t("pageHidden")}
                  testId="hr-notifications-page-hidden"
                />
              ) : (
                <EmptyState
                  icon={<Bell />}
                  title={t("reviewEmpty")}
                  body={t("reviewEmptyHint")}
                />
              )}
              <AnnouncementPager nav={nav} nextCursor={value.nextCursor} />
            </>
          ) : null
        }
      </OutcomeGate>
    </>
  );
}
function NotificationsPage({
  result,
  nav,
}: {
  readonly result: {
    readonly items: readonly NotificationRow[];
    readonly nextCursor: string | null;
    readonly hiddenOnPage?: number;
    readonly unreadCount: number;
    readonly unreadCountComplete: boolean;
  };
  readonly nav: HrCursorNav;
}) {
  const t = useTranslations("Hr.notifications");
  const all = useMutation(hrRefs.markAllNotifications);
  const write = useHrWrite<{ written: true; moreUnread: boolean }>(
    "notifications-mark-all",
  );
  usePendingGuard(write.pending);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text">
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
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface px-3">
          {result.items.map((row) => (
            <li key={row._id}>
              <NotificationItem row={row} />
            </li>
          ))}
        </ul>
      ) : (result.hiddenOnPage ?? 0) > 0 && result.nextCursor !== null ? (
        <Notice
          tone="neutral"
          title={t("pageHidden")}
          testId="hr-notifications-page-hidden"
        />
      ) : (
        <EmptyState icon={<Bell />} title={t("empty")} body={t("emptyHint")} />
      )}
      <AnnouncementPager nav={nav} nextCursor={result.nextCursor} />
    </>
  );
}
function NotificationItem({
  row,
  review = false,
}: {
  readonly row: NotificationRow;
  /** A reviewer notice, marked read through its own checked command. */
  readonly review?: boolean;
}) {
  const t = useTranslations("Hr.notifications");
  const mark = useMutation(hrRefs.markNotification);
  const markReview = useMutation(hrRefs.markReviewNotice);
  const write = useHrWrite(`notification-read:${row._id}`);
  usePendingGuard(write.pending);
  const href = notificationHref(row);
  const titleId = useId();
  const title =
    row.event !== "ANNOUNCEMENT_PUBLISHED" && t.has(`event.${row.event}`)
      ? t(`event.${row.event}`)
      : row.title;
  // A compact row (UX-102): the title opens the record, the time sits
  // inline, an unread marker leads, and marking read is a separate quiet
  // action named by the same title, so keyboard users can do either.
  return (
    <div className="flex items-start gap-3 py-3" data-testid="hr-notification">
      <span
        aria-hidden="true"
        className={`mt-2 size-2.5 shrink-0 rounded-full ${
          row.unread ? "bg-link" : "bg-transparent"
        }`}
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <h2 id={titleId} className="font-semibold wrap-anywhere text-text">
          {href ? (
            <Link
              href={href}
              className="rounded-sm underline-offset-4 focus-ring hover:underline"
            >
              {title}
            </Link>
          ) : (
            title
          )}
          {row.unread ? (
            <span className="sr-only"> · {t("unread")}</span>
          ) : null}
        </h2>
        {REVIEW_EVENTS.has(row.event) ? (
          <p className="text-sm wrap-anywhere text-text">{row.title}</p>
        ) : null}
        <p className="text-xs text-muted">
          <AnnouncementTime at={row.createdAt} />
          {REVIEW_EVENTS.has(row.event) && row.resolvedAt !== undefined
            ? ` · ${t("resolved")}`
            : row.unread
              ? ""
              : ` · ${t("read")}`}
        </p>
        <WriteFeedback state={write.state} onRetry={() => void write.retry()} />
      </div>
      {row.unread ? (
        <Button
          variant="ghost"
          size="sm"
          aria-describedby={titleId}
          disabled={write.locked}
          pending={write.pending}
          onClick={() =>
            void write.submit((requestId) =>
              review
                ? markReview({ requestId, noticeId: row._id })
                : mark({ requestId, notificationId: row._id }),
            )
          }
        >
          {t("markRead")}
        </Button>
      ) : null}
    </div>
  );
}
