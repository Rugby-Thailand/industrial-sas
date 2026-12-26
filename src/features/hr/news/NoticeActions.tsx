"use client";

import {
  Archive,
  Clock,
  EllipsisVertical,
  FilePen,
  Pin,
  PinOff,
  RotateCcw,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, type ReactNode } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { usePendingGuard } from "@/components/providers/draftGuard";
import { ActionMenu, type MenuAction } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Notice as Message } from "@/components/ui/Notice";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import { useMutation } from "@/lib/convex/react";
import { hrRefs } from "@/lib/convex/hrApi";
import { useHrError, WriteFeedback } from "../HrShared";
import { useHrWrite } from "../useHrWrite";
import { RecipientsSheet } from "./RecipientsSheet";
import type { Notice } from "./notice";

export interface NoticeActionState {
  readonly pin: () => void;
  readonly unschedule: () => void;
  readonly locked: boolean;
  /** A change that failed or has no answer yet, with its safe retry. */
  readonly feedback: ReactNode;
}

/** The changes that need no question, because the same menu takes them back. */
export function useNoticeActions(notice: Notice): NoticeActionState {
  const pin = useMutation(hrRefs.setAnnouncementPinned);
  const cancel = useMutation(hrRefs.cancelAnnouncementSchedule);
  const pinning = useHrWrite(`announcement-admin:${notice._id}`);
  const unplanning = useHrWrite(`announcement-cancel-schedule:${notice._id}`);
  usePendingGuard(pinning.pending || unplanning.pending);
  const target = {
    announcementId: notice._id,
    expectedVersion: notice.version,
  };
  const shown = [pinning, unplanning].find(
    ({ state }) => state.kind !== "IDLE" && state.kind !== "SAVED",
  );
  return {
    pin: () =>
      void pinning.submit(
        (requestId) => pin({ requestId, ...target, pinned: !notice.pinned }),
        undefined,
        "hr.announcements.setPinned",
      ),
    unschedule: () =>
      void unplanning.submit((requestId) => cancel({ requestId, ...target })),
    locked: pinning.locked || unplanning.locked,
    feedback: shown ? (
      <WriteFeedback state={shown.state} onRetry={() => void shown.retry()} />
    ) : null,
  };
}

type Panel = "schedule" | "archive" | "recipients";

/** Everything that is not reading: a short list behind one quiet button. */
export function NoticeMenu({
  notice,
  actions,
  onWrite,
}: {
  readonly notice: Notice;
  readonly actions: NoticeActionState;
  readonly onWrite: (notice: Notice) => void;
}) {
  const t = useTranslations("Hr.news");
  const [open, setOpen] = useState<Panel | null>(null);
  // A panel mounts when it is first asked for and stays, so closing it can
  // finish. A page has many notices and most are never managed.
  const [used, setUsed] = useState<readonly Panel[]>([]);
  const show = (panel: Panel) => {
    setUsed((known) => (known.includes(panel) ? known : [...known, panel]));
    setOpen(panel);
  };
  const close = () => setOpen(null);
  const revise: MenuAction = {
    id: "revise",
    label: t("menu.revise"),
    icon: FilePen,
    onSelect: () => onWrite(notice),
  };
  const recipients: MenuAction = {
    id: "recipients",
    label: t("menu.recipients"),
    icon: Users,
    onSelect: () => show("recipients"),
  };
  const items: Record<Notice["status"], readonly MenuAction[]> = {
    DRAFT: [
      {
        id: "schedule",
        label: t("menu.schedule"),
        icon: Clock,
        onSelect: () => show("schedule"),
      },
    ],
    SCHEDULED: [
      {
        id: "unschedule",
        label: t("menu.unschedule"),
        icon: RotateCcw,
        onSelect: actions.unschedule,
      },
    ],
    PUBLISHED: [
      {
        id: "pin",
        label: t(notice.pinned ? "menu.unpin" : "menu.pin"),
        icon: notice.pinned ? PinOff : Pin,
        onSelect: actions.pin,
      },
      recipients,
      revise,
      {
        id: "archive",
        label: t("menu.archive"),
        icon: Archive,
        onSelect: () => show("archive"),
      },
    ],
    ARCHIVED: [recipients, revise],
  };
  return (
    <>
      <ActionMenu actions={items[notice.status]}>
        <IconButton
          label={t("menu.label", { title: notice.title })}
          disabled={actions.locked}
        >
          <EllipsisVertical aria-hidden="true" />
        </IconButton>
      </ActionMenu>
      {used.includes("schedule") ? (
        <ScheduleDialog
          notice={notice}
          open={open === "schedule"}
          onClose={close}
        />
      ) : null}
      {used.includes("archive") ? (
        <ArchiveDialog
          notice={notice}
          open={open === "archive"}
          onClose={close}
        />
      ) : null}
      {used.includes("recipients") ? (
        <RecipientsSheet
          announcementId={notice._id}
          open={open === "recipients"}
          onOpenChange={close}
        />
      ) : null}
    </>
  );
}

interface QuestionProps {
  readonly notice: Notice;
  readonly open: boolean;
  readonly onClose: () => void;
}

/** One write asked for in a dialog, which stays until the server answers. */
function useQuestionWrite(
  intent: string,
  operation: string,
  onClose: () => void,
) {
  const write = useHrWrite(intent);
  const dialog = useRef<DialogCompletionHandle>(null);
  usePendingGuard(write.pending);
  const finish = useFinishSaved(undefined, write.pending, () =>
    dialog.current?.complete(onClose),
  );
  const settle = (answer: Promise<{ readonly kind: string }>) =>
    void answer.then(({ kind }) => {
      if (kind === "SAVED") finish();
    });
  const { kind } = write.state;
  return {
    dialog,
    pending: write.pending,
    locked: write.locked,
    send: (command: (requestId: string) => Promise<unknown>) =>
      settle(write.submit(command, undefined, operation)),
    feedback:
      kind === "IDLE" || kind === "SAVED" || kind === "PENDING" ? null : (
        <WriteFeedback
          state={write.state}
          onRetry={() => settle(write.retry())}
        />
      ),
  };
}

function ArchiveDialog({ notice, open, onClose }: QuestionProps) {
  const t = useTranslations("Hr.news.archive");
  const archive = useMutation(hrRefs.archiveAnnouncement);
  const question = useQuestionWrite(
    `announcement-archive:${notice._id}`,
    "hr.announcements.archive",
    onClose,
  );
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onClose}
      completionRef={question.dialog}
      title={t("title")}
      description={t("body")}
      cancelLabel={t("cancel")}
      confirmLabel={t("submit")}
      pendingLabel={t("pending")}
      pending={question.pending}
      confirmDisabled={question.locked}
      onConfirm={() =>
        question.send((requestId) =>
          archive({
            requestId,
            announcementId: notice._id,
            expectedVersion: notice.version,
          }),
        )
      }
    >
      {question.feedback}
    </ConfirmDialog>
  );
}

function ScheduleDialog({ notice, open, onClose }: QuestionProps) {
  const t = useTranslations("Hr.news.schedule");
  const { today } = useHrAccess();
  const id = useId();
  const [date, setDate] = useState("");
  const [time, setTime] = useState("09:00");
  const schedule = useMutation(hrRefs.scheduleAnnouncement);
  const question = useQuestionWrite(
    `announcement-schedule:${notice._id}`,
    "hr.announcements.schedule",
    onClose,
  );
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onClose}
      completionRef={question.dialog}
      title={t("title")}
      description={t("hint")}
      cancelLabel={t("cancel")}
      confirmLabel={t("submit")}
      pendingLabel={t("pending")}
      pending={question.pending}
      confirmDisabled={!date || !time || question.locked}
      onConfirm={() =>
        question.send((requestId) =>
          schedule({
            requestId,
            announcementId: notice._id,
            expectedVersion: notice.version,
            publishDate: date,
            publishTime: time,
          }),
        )
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <FormField id={`${id}-date`} label={t("date")}>
          {(field) => (
            <Input
              id={field.id}
              type="date"
              value={date}
              min={today}
              disabled={question.locked}
              onChange={(event) => setDate(event.target.value)}
            />
          )}
        </FormField>
        <FormField id={`${id}-time`} label={t("time")}>
          {(field) => (
            <Input
              id={field.id}
              type="time"
              value={time}
              disabled={question.locked}
              onChange={(event) => setTime(event.target.value)}
            />
          )}
        </FormField>
      </div>
      {question.feedback}
    </ConfirmDialog>
  );
}

/** A planned notice that did not go out keeps its reason until HR acts. */
export function ScheduleFailure({
  code,
  onToDraft,
  disabled,
}: {
  readonly code: string;
  readonly onToDraft: () => void;
  readonly disabled: boolean;
}) {
  const t = useTranslations("Hr.news.failure");
  const reason = useHrError();
  return (
    <Message
      tone="warning"
      title={t("title")}
      body={t("body")}
      layout="panel"
      action={
        <Button
          type="button"
          variant="ghost"
          onClick={onToDraft}
          disabled={disabled}
        >
          {t("toDraft")}
        </Button>
      }
    >
      <p className="text-sm leading-6 text-text">{reason(code)}</p>
    </Message>
  );
}
