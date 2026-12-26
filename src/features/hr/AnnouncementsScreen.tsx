"use client";

import { Megaphone, PenLine } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { CursorPagination } from "@/components/system/CursorPagination";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { RowList } from "@/components/ui/ListRow";
import { Notice as Message } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { Link } from "@/i18n/navigation";
import { updateBrowserQuery } from "@/lib/browser/history";
import { useQuery } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQueryParams, useUrlBackedState } from "@/lib/deepLink";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import { useHrCursorStack } from "./HrPagedList";
import { HrGate, HrInlineError, useHrBack } from "./HrShared";
import { NoticeRow } from "./news/NoticeRow";
import { EMPTY_DRAFT, WriteNotice, type NoticeDraft } from "./news/WriteNotice";
import { inReadingOrder, type Notice, type NoticeItem } from "./news/notice";

/**
 * News: one page for everybody. A notice opens in place; whoever looks after
 * the notices also sees Write, drafts, and who has confirmed.
 */
export function HrAnnouncementsScreen() {
  return useHrCan(HR_CODES.announcements) ? <ManagedNews /> : <MyNews />;
}

/** The page of the list the reader is on. Opening a notice keeps it. */
function useNewsPage() {
  const [cursors, , nav] = useHrCursorStack("announcements");
  const cursor = cursors.at(-1);
  return { args: { limit: 20, ...(cursor ? { cursor } : {}) }, nav };
}

function MyNews() {
  const t = useTranslations("Hr.news");
  const back = useHrBack();
  return (
    <>
      <PageHeader title={t("title")} {...back} />
      <HrGate code={HR_CODES.self}>
        <MyNotices />
      </HrGate>
    </>
  );
}

function MyNotices() {
  const t = useTranslations("Hr.news");
  const { args, nav } = useNewsPage();
  const outcome = useQuery(hrRefs.announcements, args);
  return (
    <>
      <OutcomeGate outcome={outcome}>
        {({ value }) =>
          value.ok ? (
            <NoticeList items={value.items} />
          ) : (
            <HrInlineError code={value.code} />
          )
        }
      </OutcomeGate>
      <div className="pt-3 empty:hidden">
        <CursorPagination
          {...nav.controls(
            outcome?.ok && outcome.value.ok ? outcome.value.nextCursor : null,
            outcome === undefined,
          )}
          label={t("title")}
        />
      </div>
    </>
  );
}

function ManagedNews() {
  const t = useTranslations("Hr.news");
  const back = useHrBack();
  const { args, nav } = useNewsPage();
  const outcome = useQuery(hrRefs.manageAnnouncements, args);
  const page = outcome?.ok && outcome.value.ok ? outcome.value : undefined;
  const [draft, setDraft] = useState<NoticeDraft | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const [, openNotice] = useOpenNotice();
  const writing = useWorkflowStep(
    "announcementEdit",
    "hr-announcement-edit",
    draft !== null,
    () => setDraft(null),
  );
  const write = (next: NoticeDraft) => {
    setSent(null);
    setDraft(next);
    writing.enter();
  };
  if (draft)
    return (
      <>
        <PageHeader
          title={t(
            draft.replacesId
              ? "writer.revision"
              : draft._id
                ? "writer.draft"
                : "writer.new",
          )}
          {...back}
        />
        <HrGate code={HR_CODES.announcements}>
          <WriteNotice
            key={draft._id ?? draft.replacesId ?? "new"}
            initial={draft}
            onSaved={writing.back}
            onSent={(id, people) =>
              writing.complete(() => {
                setSent(people);
                nav.first();
                openNotice(id);
              })
            }
          />
        </HrGate>
      </>
    );
  return (
    <>
      <PageHeader title={t("title")} {...back}>
        <Button
          variant="ghost"
          disabled={!page?.policy}
          onClick={() => write(EMPTY_DRAFT)}
        >
          <PenLine aria-hidden="true" />
          {t("write")}
        </Button>
      </PageHeader>
      <HrGate code={HR_CODES.announcements}>
        {page && !page.policy ? <PolicyOff /> : null}
        {sent === null ? null : (
          <p role="status" className="pb-2 text-sm leading-6 text-success">
            {t("sent", { count: sent })}
          </p>
        )}
        <OutcomeGate outcome={outcome}>
          {({ value }) =>
            value.ok ? (
              <NoticeList
                items={value.items}
                onWrite={(notice) => write(draftOf(notice))}
              />
            ) : (
              <HrInlineError code={value.code} />
            )
          }
        </OutcomeGate>
        <div className="pt-3 empty:hidden">
          <CursorPagination
            {...nav.controls(page?.nextCursor ?? null, outcome === undefined)}
            label={t("title")}
          />
        </div>
      </HrGate>
    </>
  );
}

/** A draft continues where it stopped; a sent notice becomes a new draft. */
const draftOf = (notice: Notice): NoticeDraft =>
  notice.status === "DRAFT"
    ? notice
    : {
        ...EMPTY_DRAFT,
        title: notice.title,
        body: notice.body,
        audience: notice.audience,
        pinned: notice.pinned,
        acknowledgmentRequired: notice.acknowledgmentRequired,
        replacesId: notice._id,
      };

/** Nothing can be sent before the notice rules are switched on. */
function PolicyOff() {
  const t = useTranslations("Hr.news.policy");
  const canOpen = useHrCan(HR_CODES.rules);
  return (
    <Message
      tone="warning"
      className="mb-3"
      title={t("off")}
      {...(canOpen
        ? {
            action: (
              <Button asChild variant="ghost">
                <Link href={`${ROUTES.hrSettings}?policy=ANNOUNCEMENTS`}>
                  {t("open")}
                </Link>
              </Button>
            ),
          }
        : { body: t("ask") })}
    />
  );
}

/**
 * The open notice, kept in the address so a link, reload or Back from
 * another page shows it again. It replaces the entry: an open row is not a
 * step of its own, so Back leaves the page.
 */
function useOpenNotice() {
  const params = useQueryParams();
  const [open, setOpen] = useUrlBackedState(
    params.toString(),
    params.get("notice"),
  );
  const change = (id: string | null) => {
    setOpen(id);
    updateBrowserQuery(
      (query) => {
        query.delete("waiting");
        if (id) query.set("notice", id);
        else query.delete("notice");
      },
      { mode: "replace" },
    );
  };
  return [open, change, params.get("waiting") === "1"] as const;
}

const noWriting = () => undefined;

function NoticeList({
  items,
  onWrite = noWriting,
}: {
  readonly items: readonly NoticeItem[];
  readonly onWrite?: (notice: Notice) => void;
}) {
  const t = useTranslations("Hr.news");
  const [open, setOpen, waiting] = useOpenNotice();
  const listed = items.some((item) => item.announcement._id === open);
  const row = (item: NoticeItem) => {
    const id = item.announcement._id;
    return (
      <NoticeRow
        key={id}
        item={item}
        open={open === id}
        startWithNames={waiting && open === id}
        onToggle={() => setOpen(open === id ? null : id)}
        onWrite={onWrite}
      />
    );
  };
  if (!items.length && !open)
    return <EmptyState icon={<Megaphone />} title={t("empty")} />;
  return (
    <RowList flush>
      {open && !listed ? <LinkedNotice id={open} row={row} /> : null}
      {inReadingOrder(items).map(row)}
    </RowList>
  );
}

/** A link to a notice that is not on this page of the list shows it on top. */
function LinkedNotice({
  id,
  row,
}: {
  readonly id: string;
  readonly row: (item: NoticeItem) => React.ReactNode;
}) {
  const outcome = useQuery(
    hrRefs.announcementDetail,
    useHrCan(HR_CODES.self) ? { announcementId: id } : "skip",
  );
  if (!outcome?.ok) return null;
  return outcome.value.ok ? (
    row(outcome.value)
  ) : (
    <li className="py-2">
      <HrInlineError code={outcome.value.code} />
    </li>
  );
}
