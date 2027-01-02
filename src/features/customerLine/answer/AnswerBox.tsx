"use client";

import {
  AlarmClock,
  FileText,
  Paperclip,
  RotateCcw,
  SendHorizontal,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useId,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import {
  CHAT_LIMITS,
  PDF_TYPE,
  PHOTO_TYPES,
} from "../../../../convex/model/customerLine/chats";
import { refusalWords, useMinute, useTimes, useTimezone } from "../chatWords";
import type { OpenChat } from "../lineApi";
import { useFileSize } from "../thread/MessageFiles";
import {
  addFiles,
  hasAnswer,
  pictureOf,
  removeFile,
  removeUpload,
  uploadAgain,
  write,
  type Box,
  type Upload,
} from "./answerStore";
import { usualTimes } from "./reminderTimes";
import { useBox, type AnswerBoxState } from "./useAnswerBox";
import type { Room } from "./useRoom";

/** Too few left to answer this chat this many times: worth a word. */
const LITTLE = 20;

/** The way out of the page for files and words of one chat. */
export function AnswerBox({
  chat,
  name,
  answer,
  room,
  loaded,
  kept,
  fieldRef,
  onSend,
  onFocus,
  onRemind,
  onNoReminder,
  onOtherTime,
}: {
  readonly chat: OpenChat;
  /** Whom it goes to. */
  readonly name: string;
  readonly answer: AnswerBoxState;
  readonly room: Room | null;
  /** The messages are there. Until then nobody can say what they have read. */
  readonly loaded: boolean;
  /** The time they saved for the chat just now; the answer takes it along. */
  readonly kept: number | undefined;
  readonly fieldRef: RefObject<HTMLTextAreaElement | null>;
  readonly onSend: () => void;
  readonly onFocus: () => void;
  readonly onRemind: (at: number) => void;
  /** The answer goes without the time it shows. */
  readonly onNoReminder: () => void;
  readonly onOtherTime: () => void;
}) {
  const t = useTranslations("CustomerLine");
  const { key, put } = answer;
  const box = useBox(key);
  const times = useTimes();
  const timezone = useTimezone();
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  useGrowing(box.text, fieldRef);
  // Under a thumb, Enter is the only way to a new line.
  const touch = useMediaQuery("(pointer: coarse)");
  const closed = chat.problem !== undefined;
  const uploading = box.uploads.length > 0;
  const long = box.text.trim().length > CHAT_LIMITS.text;
  const ready =
    key !== null &&
    loaded &&
    !closed &&
    !uploading &&
    !long &&
    (box.text.trim() !== "" || box.files.length > 0);
  // Without an answer that can go, the line over the messages says it.
  const remindAt = closed
    ? undefined
    : (box.remindAt ?? (hasAnswer(box) ? kept : undefined));
  const now = useMinute();
  const notFriend =
    chat.kind === "PERSON" &&
    chat.friend !== true &&
    chat.lastInAt !== undefined &&
    now - chat.lastInAt > CHAT_LIMITS.notFriendMs;
  const pick = (files: FileList | readonly File[]) => {
    if (key !== null && files.length > 0) addFiles(key, [...files], put);
  };

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || touch) return;
    // The Enter that ends a word of a Thai keyboard sends nothing. Safari says
    // so only with the old code.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
      return;
    event.preventDefault();
    if (ready) onSend();
  }
  function onPaste(event: ClipboardEvent) {
    const { files } = event.clipboardData;
    if (files.length === 0) return;
    event.preventDefault();
    if (!closed) pick(files);
  }
  const { today, tomorrow } = usualTimes(timezone, now);

  return (
    <form
      aria-label={t("answer.label")}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSend();
      }}
      className="grid grid-cols-1 gap-1.5"
    >
      <Notices
        {...{ chat, name, room, notFriend, long }}
        refusal={box.refusal}
      />
      {box.files.length + box.uploads.length > 0 ? (
        <ul aria-label={t("answer.files")} className="flex flex-wrap gap-1.5">
          {box.files.map((file) => (
            <Attached
              key={file.fileId}
              name={file.name}
              size={file.size}
              picture={pictureOf(file.fileId)}
            >
              <ChipButton
                label={t("answer.removeFile", { name: file.name })}
                onClick={() => key && removeFile(key, file.fileId)}
              >
                <X aria-hidden="true" />
              </ChipButton>
            </Attached>
          ))}
          {box.uploads.map((upload) => (
            <Uploading
              key={upload.id}
              upload={upload}
              onAgain={
                closed ? undefined : () => key && uploadAgain(key, upload, put)
              }
              onRemove={() => key && removeUpload(key, upload.id)}
            />
          ))}
        </ul>
      ) : null}
      {remindAt === undefined ? null : (
        <p className="flex min-h-8 items-center gap-1.5 text-sm text-text">
          <AlarmClock aria-hidden="true" className="size-4 text-pending" />
          {t("answer.reminder", { time: times.full(remindAt) })}
          <ChipButton label={t("answer.removeReminder")} onClick={onNoReminder}>
            <X aria-hidden="true" />
          </ChipButton>
        </p>
      )}
      <div className="flex items-end gap-1">
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept={[...PHOTO_TYPES, PDF_TYPE].join()}
          data-testid="answer-files"
          onChange={(event) => {
            pick(event.target.files ?? []);
            // The same file may be chosen again after it was removed.
            event.target.value = "";
          }}
        />
        <IconButton
          label={t("answer.attach")}
          disabled={closed || key === null}
          onClick={() => picker.current?.click()}
        >
          <Paperclip aria-hidden="true" />
        </IconButton>
        <ActionMenu
          actions={[
            ...(today === null
              ? []
              : [
                  {
                    id: "today",
                    label: t("answer.today", { time: times.time(today) }),
                    onSelect: () => onRemind(today),
                  },
                ]),
            {
              id: "tomorrow",
              label: t("answer.tomorrow", { time: times.time(tomorrow) }),
              onSelect: () => onRemind(tomorrow),
            },
            {
              id: "other",
              label: t("answer.other"),
              onSelect: onOtherTime,
            },
          ]}
        >
          <IconButton label={t("answer.remind")} disabled={key === null}>
            <AlarmClock aria-hidden="true" />
          </IconButton>
        </ActionMenu>
        <Textarea
          ref={fieldRef}
          id={id}
          rows={1}
          value={box.text}
          disabled={key === null}
          readOnly={closed}
          aria-label={t("answer.label")}
          aria-invalid={long || undefined}
          placeholder={
            chat.kind === "GROUP"
              ? t("answer.GROUP")
              : t("answer.PERSON", { name })
          }
          enterKeyHint={touch ? "enter" : "send"}
          onChange={(event) => key && write(key, event.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={onFocus}
          // 16 px on a phone: Safari zooms into anything smaller.
          className="max-h-40 min-h-button flex-1 resize-none py-2 text-base sm:text-sm dense:min-h-9 dense:py-1.5"
        />
        <Button
          type="submit"
          disabled={!ready}
          // The keyboard of a phone stays open for the next answer.
          onPointerDown={(event) => touch && event.preventDefault()}
          className="dense:min-h-9"
        >
          <SendHorizontal aria-hidden="true" />
          <span className="max-sm:sr-only">{t("answer.send")}</span>
        </Button>
      </div>
    </form>
  );
}

/** What somebody has to know before they send; the most urgent first. */
function Notices({
  chat,
  name,
  refusal,
  room,
  notFriend,
  long,
}: {
  readonly chat: OpenChat;
  readonly name: string;
  readonly refusal: Box["refusal"];
  readonly room: Room | null;
  readonly notFriend: boolean;
  readonly long: boolean;
}) {
  const t = useTranslations("CustomerLine");
  const numbers =
    room?.left === undefined || room.needs === undefined
      ? null
      : { left: room.left, needs: room.needs };
  const none = room?.room === "NOT_ENOUGH";
  const little =
    numbers !== null && !none && numbers.left < LITTLE * numbers.needs;
  return (
    <>
      {refusal || long ? (
        <Notice
          tone="warning"
          role="alert"
          title={
            refusal
              ? refusalWords(t, chat.kind, refusal)
              : t("errors.INVALID_TEXT")
          }
        />
      ) : null}
      {notFriend && chat.problem === undefined ? (
        <Notice
          tone="warning"
          title={t("notice.notFriend")}
          body={t("notice.notFriendHint", { name })}
        />
      ) : null}
      {numbers && (none || little) ? (
        <Notice
          tone="warning"
          title={t(none ? "notice.none" : "notice.little", numbers)}
          body={t(none ? "notice.noneHint" : "notice.littleHint", numbers)}
        />
      ) : null}
    </>
  );
}

/** The small button at the end of a chip; a tap counts around it too. */
function ChipButton({
  label,
  onClick,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <IconButton
      label={label}
      onClick={onClick}
      className="min-h-8 min-w-8 text-muted dense:min-h-7 dense:min-w-7"
    >
      {children}
    </IconButton>
  );
}

function Attached({
  name,
  size,
  picture,
  failed,
  waits = false,
  children,
}: {
  readonly name: string;
  readonly size: number;
  readonly picture?: string | undefined;
  readonly failed?: string | undefined;
  readonly waits?: boolean;
  readonly children: ReactNode;
}) {
  const sizeOf = useFileSize();
  return (
    <li
      className={cn(
        "flex max-w-full items-center gap-2 rounded-lg border bg-surface py-0.5 pr-0.5 pl-2 text-sm",
        failed ? "border-badge-danger/70" : "border-border",
      )}
    >
      {waits ? (
        <Spinner aria-hidden="true" />
      ) : picture ? (
        // oxlint-disable-next-line nextjs/no-img-element -- a file of this browser
        <img
          src={picture}
          alt=""
          className="-ml-1 size-8 rounded-md object-cover"
        />
      ) : (
        <FileText aria-hidden="true" className="size-4 shrink-0 text-muted" />
      )}
      <span className="max-w-44 min-w-0">
        <span className="block truncate">{name}</span>
        <span
          className={cn("block text-xs", failed ? "text-danger" : "text-muted")}
        >
          {failed ?? sizeOf(size)}
        </span>
      </span>
      <span className="flex shrink-0 gap-2">{children}</span>
    </li>
  );
}

function Uploading({
  upload,
  onAgain,
  onRemove,
}: {
  readonly upload: Upload;
  /** Missing: nothing can be sent here now. */
  readonly onAgain: (() => void) | undefined;
  readonly onRemove: () => void;
}) {
  const t = useTranslations("CustomerLine");
  const { failed } = upload;
  const { name, size } = upload.file;
  return (
    <Attached
      name={name}
      size={size}
      waits={failed === undefined}
      failed={
        failed === undefined
          ? undefined
          : t.has(`errors.${failed}` as never)
            ? t(`errors.${failed}` as never)
            : t("errors.UPLOAD_FAILED")
      }
    >
      {failed === undefined ? (
        <span role="status" className="sr-only">
          {t("answer.uploading", { name })}
        </span>
      ) : failed === "UPLOAD_FAILED" && onAgain ? (
        <ChipButton label={t("answer.uploadAgain", { name })} onClick={onAgain}>
          <RotateCcw aria-hidden="true" />
        </ChipButton>
      ) : null}
      <ChipButton label={t("answer.removeFile", { name })} onClick={onRemove}>
        <X aria-hidden="true" />
      </ChipButton>
    </Attached>
  );
}

/** Grows with the words, also where the browser cannot do that by itself. */
function useGrowing(
  text: string,
  fieldRef: RefObject<HTMLTextAreaElement | null>,
) {
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field || CSS.supports?.("field-sizing", "content")) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight + 2}px`;
  }, [text, fieldRef]);
}
