"use client";

import {
  FileText,
  ImageOff,
  LoaderCircle,
  MessageCircleOff,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { sentPicture } from "../answer/answerStore";
import type { ChatMessage, MessageFile } from "../lineApi";
import { fileId, useFileLinks } from "./fileLinks";

/** The size of a photo before it is loaded too, so nothing moves. */
const PHOTO_BOX = "aspect-4/3 w-60 max-w-full";
const MB = 1_000_000;

export function useFileSize() {
  const t = useTranslations("CustomerLine.file");
  const format = useFormatter();
  return (size: number) =>
    size >= MB
      ? t("mb", {
          size: format.number(size / MB, { maximumFractionDigits: 1 }),
        })
      : t("kb", { size: format.number(Math.max(1, Math.round(size / 1_000))) });
}

const isPhoto = (message: ChatMessage, file: MessageFile) =>
  file.type?.startsWith("image/") || (!file.type && message.kind === "IMAGE");
const isVideo = (message: ChatMessage, file: MessageFile) =>
  file.type?.startsWith("video/") || (!file.type && message.kind === "VIDEO");
const isVoice = (message: ChatMessage, file: MessageFile) =>
  file.type?.startsWith("audio/") || (!file.type && message.kind === "AUDIO");

/** The files of a message, in their order. */
export function MessageFiles({
  message,
  sender,
  when,
}: {
  readonly message: ChatMessage;
  readonly sender: string;
  readonly when: string;
}) {
  return message.files.map((file, place) => (
    <OneFile
      key={fileId(message._id, place)}
      {...{ message, file, place, sender, when }}
    />
  ));
}

function OneFile({
  message,
  file,
  place,
  sender,
  when,
}: {
  readonly message: ChatMessage;
  readonly file: MessageFile;
  readonly place: number;
  readonly sender: string;
  readonly when: string;
}) {
  const t = useTranslations("CustomerLine");
  const { links, invalidate } = useFileLinks();
  const sizeOf = useFileSize();
  const id = fileId(message._id, place);
  const url = links.get(id);
  const photo = isPhoto(message, file);
  const video = isVideo(message, file);
  if (file.state !== "READY")
    return (
      <Missing state={file.state} box={photo || video ? PHOTO_BOX : undefined}>
        {file.name}
      </Missing>
    );
  const failed = () => invalidate(id);
  if (photo)
    return (
      <Photo
        // Our own picture stays while the chat signs its address.
        src={sentPicture(message.clientId, place) ?? url}
        large={url}
        label={t("thread.photo", { name: sender })}
        when={when}
        onError={failed}
      />
    );
  if (video)
    return (
      <div className={cn(PHOTO_BOX, "overflow-hidden rounded-xl bg-raised")}>
        {url ? (
          <video
            controls
            playsInline
            preload="metadata"
            src={url}
            aria-label={t("file.video", { name: sender })}
            onError={failed}
            className="size-full object-contain"
          />
        ) : null}
      </div>
    );
  if (isVoice(message, file))
    return (
      <div className="h-11 w-60 max-w-full">
        {url ? (
          <audio
            controls
            preload="none"
            src={url}
            aria-label={t("file.voice", { name: sender })}
            onError={failed}
            className="h-11 w-full"
          />
        ) : null}
      </div>
    );
  const name = file.name ?? t("file.unnamed");
  const body = (
    <>
      <FileText aria-hidden="true" className="size-5 shrink-0 text-muted" />
      <span className="min-w-0">
        <span className="line-clamp-2 font-medium wrap-anywhere">{name}</span>
        {file.size === undefined ? null : (
          <span className="block text-xs text-muted">{sizeOf(file.size)}</span>
        )}
      </span>
    </>
  );
  const look =
    "flex min-h-11 w-60 max-w-full items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-left text-sm text-text";
  return url ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("file.open", { name })}
      className={cn(look, "focus-ring hover:bg-raised")}
    >
      {body}
    </a>
  ) : (
    <div className={look}>{body}</div>
  );
}

/** A file that is not here: not yet, never, or not any more. */
function Missing({
  state,
  box,
  children,
}: {
  readonly state: Exclude<MessageFile["state"], "READY">;
  readonly box: string | undefined;
  readonly children: ReactNode;
}) {
  const t = useTranslations("CustomerLine.file");
  const Icon =
    state === "LOADING"
      ? LoaderCircle
      : state === "GONE"
        ? ImageOff
        : MessageCircleOff;
  return (
    <div
      className={cn(
        "flex gap-2 rounded-xl border border-dashed border-border-strong/60 bg-surface p-3 text-sm text-muted",
        box
          ? cn(box, "flex-col items-center justify-center text-center")
          : "w-60 max-w-full items-center",
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "size-5 shrink-0",
          state === "LOADING" && "motion-safe:animate-spin",
        )}
      />
      <span className="min-w-0">
        {children ? (
          <span className="line-clamp-2 font-medium wrap-anywhere text-text">
            {children}
          </span>
        ) : null}
        <span className="block">{t(state)}</span>
      </span>
    </div>
  );
}

function Photo({
  src,
  large,
  label,
  when,
  onError,
}: {
  readonly src: string | undefined;
  readonly large: string | undefined;
  readonly label: string;
  readonly when: string;
  readonly onError: () => void;
}) {
  const t = useTranslations("CustomerLine");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        disabled={src === undefined}
        aria-label={`${t("thread.openPhoto")}, ${label}`}
        onClick={() => setOpen(true)}
        className={cn(
          PHOTO_BOX,
          "cursor-zoom-in overflow-hidden rounded-xl border border-border bg-raised focus-ring disabled:cursor-default",
        )}
      >
        {src === undefined ? null : (
          // oxlint-disable-next-line nextjs/no-img-element -- a signed address that ends
          <img
            src={src}
            alt=""
            decoding="async"
            onError={onError}
            className="size-full object-cover"
          />
        )}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="wide" closeLabel={t("close")} className="gap-2">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {label} · {when}
            </DialogTitle>
          </DialogHeader>
          {open ? (
            // oxlint-disable-next-line nextjs/no-img-element -- a signed address that ends
            <img
              src={large ?? src}
              alt={label}
              onError={onError}
              className="mx-auto max-h-[calc(100dvh-9rem)] max-w-full rounded-md object-contain"
            />
          ) : null}
          {large ? (
            <a
              href={large}
              target="_blank"
              rel="noopener noreferrer"
              className="mx-auto inline-flex min-h-touch items-center rounded-sm text-sm font-medium text-link underline-offset-4 focus-ring hover:underline dense:min-h-control"
            >
              {t("thread.openOriginal")}
            </a>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
