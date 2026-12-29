"use client";

import { useMutation, useQuery } from "@/lib/convex/react";
import { Bell, Check } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { CursorPagination } from "@/components/system/CursorPagination";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Toolbar } from "@/components/ui/Toolbar";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { IconButton } from "@/components/ui/IconButton";
import { hrRefs } from "@/lib/convex/hrApi";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { HR_CODES, mePath, myLetterPath, ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { isIsoDate } from "../../../convex/model/hr/calendar";
import { CorrectionAlerts } from "./CorrectionAlerts";
import { NoticeTime } from "./news/notice";
import { shortDate } from "./parts/shortDate";
import { HrGate, HrInlineError, useHrBack, WriteFeedback } from "./HrShared";
import { useHrWrite } from "./useHrWrite";
import {
  optimisticNotificationRead,
  optimisticNotificationsAllRead,
} from "./optimisticHrReceipts";
import { useHrListCriteria } from "./HrListCriteria";
import { useHrCursorStack } from "./HrPagedList";

interface NotificationRow {
  readonly _id: string;
  readonly title: string;
  readonly createdAt: number;
  readonly unread: boolean;
  readonly event: string;
  readonly eventKey?: string;
  readonly announcementId?: string;
  readonly resourceId?: string;
}
/** Where a notification is about something: the record itself, or its list. */
export function notificationHref(row: NotificationRow): string | undefined {
  const id =
    row.resourceId === undefined ? null : encodeURIComponent(row.resourceId);
  switch (row.event) {
    case "ANNOUNCEMENT_PUBLISHED":
      return row.announcementId
        ? `/hr/announcements?notice=${encodeURIComponent(row.announcementId)}`
        : undefined;
    case "CLOCK_IN_MISSING":
    case "CLOCK_OUT_MISSING":
      // The title is the day. The month opens it, whatever became of it.
      return isIsoDate(row.title)
        ? `${ROUTES.hrTime}?day=${row.title}`
        : ROUTES.hrToday;
    case "REQUEST_WAITING":
      return ROUTES.hrApprovals;
    case "DOCUMENT_EXPIRING":
      return mePath("documents");
  }
  if (id === null || row.resourceId === undefined) return undefined;
  switch (row.event) {
    case "LEAVE_DECIDED":
      return `/hr/leave/${id}`;
    case "REQUEST_UPDATED":
      return row.eventKey?.startsWith("leave:")
        ? `/hr/leave/${id}`
        : `/hr/requests/${id}`;
    case "CORRECTION_DECIDED":
      return `/hr/requests/${id}`;
    case "WARNING_ISSUED":
      return myLetterPath(row.resourceId);
    case "PAYROLL_SENT_BACK":
      return `/hr/payroll?month=${id}`;
    case "PAYSLIP_PUBLISHED":
    case "PAYROLL_SLIP_RELEASED":
      return `/hr/payslips/${id}`;
    default:
      return undefined;
  }
}

/** What happened to a request: its event names it, or a decision's title. */
const resultOf = (row: NotificationRow): string =>
  row.event === "REQUEST_UPDATED"
    ? (row.eventKey?.split(":").at(-1) ?? "")
    : row.title;

export function HrNotificationsScreen() {
  const t = useTranslations("Hr.notifications");
  const access = useHrAccess();
  const review =
    access.status === "READY" && access.permissions.includes(HR_CODES.review);
  const self = access.permissions.includes(HR_CODES.self);
  const back = useHrBack();
  return (
    <>
      <PageHeader
        compact
        title={t("title")}
        helpText={t("summary")}
        {...back}
      />
      {/* Everybody else finds these in Approvals. */}
      {review && !self ? <CorrectionAlerts /> : null}
      {!review || self ? (
        <HrGate code={HR_CODES.self}>
          <NotificationsContent />
        </HrGate>
      ) : null}
    </>
  );
}
function NotificationsContent() {
  const t = useTranslations("Hr.notifications");
  // The filter lives in the URL, so Back, reload and returning from a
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
  return (
    <div className="space-y-section">
      <Toolbar label={t("filters")}>
        <CheckboxField
          label={t("unreadOnly")}
          checked={unreadOnly}
          onChange={(event) =>
            setCriteria({ unread: event.target.checked ? "1" : "" })
          }
        />
      </Toolbar>
      <OutcomeGate outcome={outcome}>
        {({ value }) =>
          value.ok ? (
            <NotificationsPage result={value} />
          ) : (
            <HrInlineError code={value.code} />
          )
        }
      </OutcomeGate>
      {outcome === undefined || (outcome.ok && outcome.value.ok) ? (
        <CursorPagination
          {...nav.controls(
            outcome?.ok && outcome.value.ok ? outcome.value.nextCursor : null,
            outcome === undefined,
          )}
          label={t("title")}
        />
      ) : null}
    </div>
  );
}
function NotificationsPage({
  result,
}: {
  readonly result: {
    readonly items: readonly NotificationRow[];
    readonly nextCursor: string | null;
    readonly unreadCount: number;
    readonly unreadCountComplete: boolean;
  };
}) {
  const t = useTranslations("Hr.notifications");
  const all = useMutation(hrRefs.markAllNotifications).withOptimisticUpdate(
    optimisticNotificationsAllRead,
  );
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
        <RowList flush>
          {result.items.map((row) => (
            <NotificationItem key={row._id} row={row} />
          ))}
        </RowList>
      ) : (
        <EmptyState icon={<Bell />} title={t("empty")} body={t("emptyHint")} />
      )}
    </>
  );
}
function NotificationItem({ row }: { readonly row: NotificationRow }) {
  const t = useTranslations("Hr.notifications");
  const locale = useLocale();
  const mark = useMutation(hrRefs.markNotification).withOptimisticUpdate(
    optimisticNotificationRead,
  );
  const write = useHrWrite(`notification-read:${row._id}`);
  usePendingGuard(write.pending);
  const href = notificationHref(row);
  const named =
    row.event !== "ANNOUNCEMENT_PUBLISHED" && t.has(`event.${row.event}`);
  const result = resultOf(row);
  const about = !named
    ? null
    : t.has(`result.${result}`)
      ? t(`result.${result}`)
      : row.event === "DOCUMENT_EXPIRING"
        ? row.title
        : isIsoDate(row.title)
          ? shortDate(row.title, locale, { weekday: true })
          : null;
  return (
    <ListRow
      leading={
        <span
          role="img"
          aria-label={t(row.unread ? "unread" : "read")}
          className={cn(
            "size-2 shrink-0 rounded-full",
            row.unread && "bg-primary",
          )}
        />
      }
      title={
        <span className={row.unread ? undefined : "font-normal"}>
          {named ? t(`event.${row.event}`) : row.title}
          {about === null ? null : ` · ${about}`}
        </span>
      }
      facts={<NoticeTime at={row.createdAt} />}
      {...(href
        ? {
            href,
            // Opening it is reading it. The page goes away meanwhile, so this
            // one is sent on its own and holds nobody back.
            onOpen: () => {
              if (row.unread)
                void mark({
                  requestId: crypto.randomUUID(),
                  notificationId: row._id,
                }).catch(() => undefined);
            },
          }
        : {})}
      actions={
        row.unread || write.pending ? (
          <IconButton
            label={t("markRead")}
            variant="ghost"
            disabled={write.locked}
            pending={write.pending}
            onClick={() =>
              void write.submit((requestId) =>
                mark({ requestId, notificationId: row._id }),
              )
            }
          >
            <Check aria-hidden="true" />
          </IconButton>
        ) : null
      }
      footer={
        <WriteFeedback
          state={write.state}
          saved={null}
          onRetry={() => void write.retry()}
        />
      }
    />
  );
}
