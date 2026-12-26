"use client";

import {
  Archive,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  Megaphone,
  PencilLine,
  Pin,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { Button } from "@/components/ui/button";
import { usePointInTimeQuery } from "@/hooks/usePointInTimeQuery";
import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { WriteFeedback } from "../HrShared";
import { optimisticAnnouncementReceipt } from "../optimisticHrReceipts";
import { useHrWrite } from "../useHrWrite";
import { NoticeMenu, ScheduleFailure, useNoticeActions } from "./NoticeActions";
import { NoticeProgress } from "./NoticeProgress";
import { useNoticeTime, type Notice, type NoticeItem } from "./notice";

function iconOf(notice: Notice): readonly [LucideIcon, string] {
  if (notice.scheduleError) return [TriangleAlert, "text-warning"];
  if (notice.status === "DRAFT") return [PencilLine, "text-muted"];
  if (notice.status === "SCHEDULED") return [Clock, "text-muted"];
  if (notice.status === "ARCHIVED") return [Archive, "text-muted"];
  return notice.pinned ? [Pin, "text-link"] : [Megaphone, "text-muted"];
}

/** One notice: a big button that opens its text in place. A draft opens Write. */
export function NoticeRow({
  item,
  open,
  startWithNames,
  onToggle,
  onWrite,
}: {
  readonly item: NoticeItem;
  readonly open: boolean;
  /** Today's link asks for the names of those who have not confirmed. */
  readonly startWithNames: boolean;
  readonly onToggle: () => void;
  readonly onWrite: (notice: Notice) => void;
}) {
  const { announcement: notice, receipt, manageable = false } = item;
  const t = useTranslations("Hr.news");
  const time = useNoticeTime();
  const panelId = useId();
  const actions = useNoticeActions(notice);
  const draft = notice.status === "DRAFT";
  const [Icon, ink] = iconOf(notice);
  const unread =
    receipt !== null && !receipt.readAt && notice.status === "PUBLISHED";
  const facts = [
    notice.publishedAt === undefined ? null : time.day(notice.publishedAt),
    draft
      ? t("state.draft")
      : notice.status === "ARCHIVED"
        ? t("state.archived")
        : notice.scheduleError
          ? t("state.failed")
          : notice.status === "SCHEDULED" && notice.publishAt !== undefined
            ? t("state.scheduled", { at: time.dayAndTime(notice.publishAt) })
            : null,
  ].filter(Boolean);
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <li className="min-w-0">
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={draft ? () => onWrite(notice) : onToggle}
          {...(draft
            ? {}
            : { "aria-expanded": open, "aria-controls": panelId })}
          className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md px-1 py-2 text-left transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <Icon aria-hidden="true" className={cn("size-5 shrink-0", ink)} />
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block text-sm leading-6 wrap-anywhere text-text",
                unread && "font-semibold",
              )}
            >
              {notice.title}
              {notice.pinned && notice.status === "PUBLISHED" ? (
                <span className="sr-only"> · {t("pinned")}</span>
              ) : null}
            </span>
            {facts.length ? (
              <span className="block text-xs leading-5 text-muted">
                {facts.join(" · ")}
              </span>
            ) : null}
          </span>
          {unread ? (
            <span
              role="img"
              aria-label={t("unread")}
              className="size-2 shrink-0 rounded-full bg-primary"
            />
          ) : null}
          <Arrow aria-hidden="true" className="size-4 shrink-0 text-muted" />
        </button>
        {manageable ? (
          <NoticeMenu notice={notice} actions={actions} onWrite={onWrite} />
        ) : null}
      </div>
      {manageable ? (
        <div className="px-1 not-empty:pb-3 empty:hidden">
          {actions.feedback}
        </div>
      ) : null}
      {open && !draft ? (
        <div id={panelId} className="px-1 pb-4">
          <NoticeText
            item={item}
            startWithNames={startWithNames}
            onToDraft={actions.unschedule}
            locked={actions.locked}
          />
        </div>
      ) : null}
    </li>
  );
}

function NoticeText({
  item: { announcement: notice, receipt, authorName, manageable = false },
  startWithNames,
  onToDraft,
  locked,
}: {
  readonly item: NoticeItem;
  readonly startWithNames: boolean;
  readonly onToDraft: () => void;
  readonly locked: boolean;
}) {
  const t = useTranslations("Hr.news");
  const mine = useHrCan(HR_CODES.self) && receipt !== null;
  const sent = notice.publishedVersion !== undefined;
  const progress = usePointInTimeQuery(
    hrRefs.announcementProgress,
    manageable && sent ? { announcementId: notice._id } : "skip",
  );
  const answer = progress.data;
  const count =
    answer?.ok && answer.value.ok && answer.value.notice
      ? answer.value
      : undefined;
  useRecordReading(notice, mine && !receipt.readAt ? receipt : null);
  return (
    <div className="space-y-3">
      {notice.scheduleError ? (
        <ScheduleFailure
          code={notice.scheduleError}
          onToDraft={onToDraft}
          disabled={locked}
        />
      ) : null}
      <p className="max-w-prose text-[0.9375rem] leading-7 wrap-anywhere whitespace-pre-wrap text-text">
        {notice.body}
      </p>
      {sent ? (
        <p className="text-xs leading-5 text-muted">
          {authorName ?? t("unknownAuthor")}
        </p>
      ) : null}
      {mine && notice.acknowledgmentRequired ? (
        <Confirm
          notice={notice}
          contentVersion={receipt.contentVersion}
          confirmed={receipt.acknowledgedAt !== undefined}
          onConfirmed={progress.refresh}
        />
      ) : null}
      {manageable && sent ? (
        <NoticeProgress
          count={count}
          failed={progress.error !== undefined || (!!answer && !count)}
          onRetry={progress.refresh}
          startOpen={startWithNames}
        />
      ) : null}
    </div>
  );
}

/** Opening a notice records that it was read, once. Nobody has to press for it. */
function useRecordReading(
  notice: Notice,
  unread: { readonly contentVersion: number } | null,
) {
  const record = useMutation(
    hrRefs.recordAnnouncementReceipt,
  ).withOptimisticUpdate(optimisticAnnouncementReceipt);
  const sent = useRef<string | null>(null);
  const key = unread ? `${notice._id}:${unread.contentVersion}` : null;
  useEffect(() => {
    if (key === null || unread === null || sent.current === key) return;
    sent.current = key;
    // The server keeps the first reading, so a lost answer is sent again on
    // the next opening and needs no words here.
    record({
      requestId: crypto.randomUUID(),
      announcementId: notice._id,
      contentVersion: unread.contentVersion,
      action: "READ",
    }).catch(() => {
      sent.current = null;
    });
  }, [key, notice._id, record, unread]);
}

function Confirm({
  notice,
  contentVersion,
  confirmed,
  onConfirmed,
}: {
  readonly notice: Notice;
  readonly contentVersion: number;
  readonly confirmed: boolean;
  readonly onConfirmed: () => void;
}) {
  const t = useTranslations("Hr.news");
  const write = useHrWrite(`announcement-receipt:${notice._id}`);
  const record = useMutation(
    hrRefs.recordAnnouncementReceipt,
  ).withOptimisticUpdate(optimisticAnnouncementReceipt);
  usePendingGuard(write.pending);
  const send = () =>
    void write
      .submit((requestId) =>
        record({
          requestId,
          announcementId: notice._id,
          contentVersion,
          action: "ACKNOWLEDGE",
        }),
      )
      .then((result) => {
        if (result.kind === "SAVED") onConfirmed();
      });
  const settled = write.state.kind === "SAVED" || write.pending;
  if (confirmed)
    return (
      <p
        role="status"
        className="flex items-center gap-2 text-sm leading-6 text-success"
      >
        <CheckCheck aria-hidden="true" className="size-4 shrink-0" />
        {t("confirmed")}
      </p>
    );
  if (notice.status !== "PUBLISHED") return null;
  return (
    <div className="space-y-2">
      <Button onClick={send} pending={write.pending} disabled={write.locked}>
        <Check aria-hidden="true" />
        {t("confirm")}
      </Button>
      {settled ? null : (
        <WriteFeedback
          state={write.state}
          onRetry={() =>
            void write.retry().then((result) => {
              if (result.kind === "SAVED") onConfirmed();
            })
          }
        />
      )}
    </div>
  );
}
