"use client";

import { useMutation, useQuery } from "convex/react";
import { ArrowLeft, ArrowRight, Megaphone } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import { formatDateTime } from "./format";
import { HrGate, HrInlineError, useHrBack, WriteFeedback } from "./HrShared";
import { HrActionCard } from "./HrActionCard";
import { HrToolbar } from "./HrUi";
import { useHrWrite } from "./useHrWrite";
import { useHrListCriteria } from "./HrListCriteria";
import {
  HrStackFirst,
  useHrCursorStack,
  type HrCursorNav,
} from "./HrPagedList";

export interface AnnouncementRow {
  readonly _id: string;
  readonly title: string;
  readonly body: string;
  readonly status: "DRAFT" | "SCHEDULED" | "PUBLISHED" | "ARCHIVED";
  readonly version: number;
  readonly publishedVersion?: number;
  readonly publishedAt?: number;
  readonly publishAt?: number;
  readonly scheduleError?: string;
  readonly scheduleFailedAt?: number;
  readonly pinned: boolean;
  readonly acknowledgmentRequired: boolean;
  readonly audience: {
    readonly mode: "ORGANIZATION" | "SITES";
    readonly warehouseIds: readonly string[];
  };
  readonly replacesId?: string;
}
export interface AnnouncementReceipt {
  readonly _id: string;
  readonly contentVersion: number;
  readonly readAt?: number;
  readonly acknowledgedAt?: number;
}
interface AnnouncementItem {
  readonly announcement: AnnouncementRow;
  readonly receipt: AnnouncementReceipt;
  readonly authorName: string | null;
}
export function AnnouncementPager({
  nav,
  nextCursor,
  disabled = false,
}: {
  readonly nav: HrCursorNav;
  readonly nextCursor: string | null;
  /** Holds paging while a row's write or count is unresolved. */
  readonly disabled?: boolean;
}) {
  const t = useTranslations("Hr.announcements");
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-2">
        {disabled ? null : <HrStackFirst nav={nav} />}
        <Button
          variant="outline"
          disabled={disabled || !nav.canPrevious}
          onClick={nav.previous}
        >
          <ArrowLeft aria-hidden="true" />
          {t("previous")}
        </Button>
      </div>
      <p className="text-sm text-muted">{t("page", { page: nav.page })}</p>
      <Button
        variant="outline"
        disabled={disabled || !nextCursor}
        onClick={() => {
          if (nextCursor) nav.next(nextCursor);
        }}
      >
        {t("next")}
        <ArrowRight aria-hidden="true" />
      </Button>
    </div>
  );
}
export function AnnouncementState({ row }: { readonly row: AnnouncementRow }) {
  const t = useTranslations("Hr.announcements");
  return (
    <StatusBadge
      tone={row.status === "PUBLISHED" ? "success" : "muted"}
      label={t(`status.${row.status}`)}
    />
  );
}
export function AnnouncementTime({ at }: { readonly at: number | undefined }) {
  const locale = useLocale();
  const access = useHrAccess();
  return at === undefined ? null : (
    <time dateTime={new Date(at).toISOString()}>
      {formatDateTime(at, locale, access.timezone ?? "Asia/Bangkok")}
    </time>
  );
}
export function HrAnnouncementsScreen() {
  const t = useTranslations("Hr.announcements");
  const back = useHrBack();
  const manage = useHrCan(HR_CODES.admin);
  return (
    <>
      <PageHeader title={t("title")} summary={t("summary")} {...back}>
        {manage ? (
          <Button asChild variant="outline">
            <Link href="/hr/announcements/manage">{t("manage")}</Link>
          </Button>
        ) : null}
      </PageHeader>
      <HrGate code={HR_CODES.self}>
        <AnnouncementsFeed />
      </HrGate>
    </>
  );
}
type FeedView = "ALL" | "ACKNOWLEDGMENT_DUE" | "PINNED";
const FEED_VIEWS: Readonly<
  Record<FeedView, { readonly ack: string; readonly pinned: string }>
> = {
  ACKNOWLEDGMENT_DUE: { ack: "due", pinned: "" },
  ALL: { ack: "", pinned: "" },
  PINNED: { ack: "", pinned: "1" },
};
const FEED_LABELS = {
  ACKNOWLEDGMENT_DUE: "needsAcknowledgment",
  ALL: "viewAll",
  PINNED: "viewPinned",
} as const;
function AnnouncementsFeed() {
  const t = useTranslations("Hr.announcements");
  // The view lives in the URL (`?ack=due` or the earlier `?pinned=1`), so
  // Back, reload and returning from an announcement restore it with its page.
  const [criteria, setCriteria, entry] = useHrListCriteria(
    { ack: "", pinned: "" },
    "announcements",
  );
  const view: FeedView =
    criteria.ack === "due"
      ? "ACKNOWLEDGMENT_DUE"
      : criteria.pinned === "1"
        ? "PINNED"
        : "ALL";
  const pinnedOnly = view === "PINNED";
  const acknowledgmentDueOnly = view === "ACKNOWLEDGMENT_DUE";
  const [cursors, , nav] = useHrCursorStack("announcements", {
    pinnedOnly,
    acknowledgmentDueOnly,
    entry,
  });
  const cursor = cursors.at(-1);
  const outcome = useQuery(hrRefs.announcements, {
    limit: 20,
    ...(acknowledgmentDueOnly ? { acknowledgmentDueOnly } : { pinnedOnly }),
    ...(cursor ? { cursor } : {}),
  });
  return (
    <div className="space-y-section">
      <HrToolbar label={t("filters")}>
        <div className="flex flex-wrap gap-2">
          {(["ACKNOWLEDGMENT_DUE", "ALL", "PINNED"] as const).map((value) => (
            <Button
              key={value}
              type="button"
              variant={view === value ? "active" : "ghost"}
              aria-pressed={view === value}
              onClick={() => setCriteria(FEED_VIEWS[value])}
            >
              {t(FEED_LABELS[value])}
            </Button>
          ))}
        </div>
      </HrToolbar>
      <OutcomeGate outcome={outcome}>
        {({ value }) =>
          value.ok ? (
            <AnnouncementFeedPage
              result={value}
              nav={nav}
              acknowledgmentDueOnly={acknowledgmentDueOnly}
            />
          ) : (
            <HrInlineError code={value.code} />
          )
        }
      </OutcomeGate>
    </div>
  );
}
function AnnouncementFeedPage({
  result,
  nav,
  acknowledgmentDueOnly,
}: {
  readonly result: {
    readonly items: readonly AnnouncementItem[];
    readonly nextCursor: string | null;
    readonly gate: string | null;
  };
  readonly nav: HrCursorNav;
  readonly acknowledgmentDueOnly: boolean;
}) {
  const t = useTranslations("Hr.announcements");
  return (
    <>
      {result.gate ? <Notice tone="warning" title={t("policyGate")} /> : null}
      {result.items.length ? (
        <ul className="space-y-3">
          {result.items.map(({ announcement, receipt, authorName }) => {
            const due =
              announcement.acknowledgmentRequired &&
              announcement.status === "PUBLISHED" &&
              !receipt.acknowledgedAt;
            return (
              <li key={announcement._id}>
                <HrActionCard
                  icon={Megaphone}
                  label={announcement.title}
                  href={`/hr/announcements/${encodeURIComponent(announcement._id)}`}
                  description={
                    <>
                      {authorName ?? t("unknownAuthor")} ·{" "}
                      <AnnouncementTime at={announcement.publishedAt} />
                      {announcement.pinned ? <> · {t("pinnedTag")}</> : null}
                    </>
                  }
                  value={
                    <StatusBadge
                      tone={
                        due
                          ? "accent"
                          : receipt.acknowledgedAt
                            ? "success"
                            : receipt.readAt
                              ? "muted"
                              : "accent"
                      }
                      label={t(
                        due
                          ? "needsAcknowledgment"
                          : receipt.acknowledgedAt
                            ? "acknowledged"
                            : receipt.readAt
                              ? "read"
                              : "unread",
                      )}
                    />
                  }
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          icon={<Megaphone />}
          title={t(acknowledgmentDueOnly ? "emptyDue" : "empty")}
          body={t(acknowledgmentDueOnly ? "emptyDueHint" : "emptyHint")}
        />
      )}
      <AnnouncementPager nav={nav} nextCursor={result.nextCursor} />
    </>
  );
}
export function HrAnnouncementDetailScreen({
  announcementId,
}: {
  readonly announcementId: string;
}) {
  const t = useTranslations("Hr.announcements");
  return (
    <>
      <PageHeader
        title={t("detailTitle")}
        summary={t("detailSummary")}
        backFallbackHref={ROUTES.hrAnnouncements}
      />
      <HrGate code={HR_CODES.self}>
        <AnnouncementDetail announcementId={announcementId} />
      </HrGate>
    </>
  );
}
function AnnouncementDetail({
  announcementId,
}: {
  readonly announcementId: string;
}) {
  const outcome = useQuery(hrRefs.announcementDetail, { announcementId });
  return (
    <OutcomeGate outcome={outcome}>
      {({ value }) =>
        value.ok ? (
          <AnnouncementDetailView key={announcementId} result={value} />
        ) : (
          <HrInlineError code={value.code} />
        )
      }
    </OutcomeGate>
  );
}
function AnnouncementDetailView({
  result,
}: {
  readonly result: AnnouncementItem;
}) {
  const t = useTranslations("Hr.announcements");
  const write = useHrWrite<{ readAt?: number; acknowledgedAt?: number | null }>(
    `announcement-receipt:${result.announcement._id}`,
  );
  const record = useMutation(hrRefs.recordAnnouncementReceipt);
  usePendingGuard(write.pending);
  const row = result.announcement;
  // The confirmed answer stands in until the live receipt catches up.
  const saved = write.state.kind === "SAVED" ? write.state.value : undefined;
  const acknowledgedAt =
    result.receipt.acknowledgedAt ??
    (typeof saved?.acknowledgedAt === "number"
      ? saved.acknowledgedAt
      : undefined);
  const readAt =
    result.receipt.readAt ??
    (typeof saved?.readAt === "number" ? saved.readAt : undefined);
  const outstanding =
    row.acknowledgmentRequired &&
    row.status === "PUBLISHED" &&
    acknowledgedAt === undefined;
  const [lastAction, setLastAction] = useState<"READ" | "ACKNOWLEDGE" | null>(
    null,
  );
  const receiptRef = useRef<HTMLParagraphElement>(null);
  // The acknowledge button leaves with the action bar; keyboard focus moves to
  // the dated receipt that replaces it instead of falling back to the page.
  useEffect(() => {
    if (acknowledgedAt !== undefined && lastAction === "ACKNOWLEDGE")
      receiptRef.current?.focus();
  }, [acknowledgedAt, lastAction]);
  const act = (action: "READ" | "ACKNOWLEDGE") => {
    setLastAction(action);
    void write.submit((requestId) =>
      record({
        requestId,
        announcementId: row._id,
        contentVersion: result.receipt.contentVersion,
        action,
      }),
    );
  };
  const feedback = (
    <WriteFeedback
      state={write.state}
      saved={null}
      onRetry={() => void write.retry()}
    />
  );
  const markRead = (
    <Button
      variant="outline"
      disabled={write.locked || readAt !== undefined}
      onClick={() => act("READ")}
      pending={write.pending && lastAction === "READ"}
    >
      {t("markRead")}
    </Button>
  );
  return (
    <Panel className="space-y-section">
      <div className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-xl font-semibold wrap-anywhere text-text">
            {row.title}
          </h2>
          <div className="flex flex-wrap gap-2">
            {row.acknowledgmentRequired ? (
              <StatusBadge
                tone={acknowledgedAt !== undefined ? "success" : "accent"}
                label={t(
                  acknowledgedAt !== undefined
                    ? "acknowledged"
                    : outstanding
                      ? "needsAcknowledgment"
                      : "notAcknowledged",
                )}
              />
            ) : null}
            <AnnouncementState row={row} />
          </div>
        </div>
        <p className="text-sm text-muted">
          <AnnouncementTime at={row.publishedAt} /> ·{" "}
          {readAt !== undefined ? t("read") : t("unread")}
        </p>
      </div>
      <DescriptionList
        items={[
          {
            id: "author",
            label: t("author"),
            value: result.authorName ?? t("unknownAuthor"),
          },
          {
            id: "published",
            label: t("publishedAt"),
            value: <AnnouncementTime at={row.publishedAt} />,
          },
          {
            id: "version",
            label: t("contentVersion"),
            value: result.receipt.contentVersion,
          },
          {
            id: "read",
            label: t("read"),
            value:
              readAt !== undefined ? (
                <AnnouncementTime at={readAt} />
              ) : (
                t("unread")
              ),
          },
        ]}
      />
      <p className="max-w-prose wrap-anywhere whitespace-pre-wrap text-text">
        {row.body}
      </p>
      {outstanding ? (
        <StickyActionBar
          role="region"
          aria-label={t("needsAcknowledgment")}
          data-testid="announcement-ack-bar"
          className="space-y-3"
        >
          <p className="text-sm text-muted">{t("ackHint")}</p>
          {feedback}
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={write.locked}
              onClick={() => act("ACKNOWLEDGE")}
              pending={write.pending && lastAction === "ACKNOWLEDGE"}
            >
              {t("acknowledge")}
            </Button>
            {markRead}
          </div>
        </StickyActionBar>
      ) : (
        <div className="space-y-3">
          {row.acknowledgmentRequired && acknowledgedAt !== undefined ? (
            <p
              ref={receiptRef}
              tabIndex={-1}
              role="status"
              data-testid="announcement-ack-receipt"
              className="text-sm font-semibold text-success"
            >
              {t("acknowledgedReceipt")}{" "}
              <AnnouncementTime at={acknowledgedAt} />
            </p>
          ) : null}
          {feedback}
          <div className="flex flex-wrap gap-3">{markRead}</div>
        </div>
      )}
    </Panel>
  );
}
