"use client";

import {
  Check,
  Clock,
  Ellipsis,
  FileText,
  MapPin,
  MessageSquareWarning,
  Smile,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { memo, useCallback, type ReactNode } from "react";

import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Link } from "@/i18n/navigation";
import { quotationPath } from "@/lib/navigationSales";
import { cn } from "@/lib/utils";
import { reasonIn } from "../chatWords";
import type { Chat, ChatMessage } from "../lineApi";
import { Arrived, Note, OnItsWay } from "./DeliveryParts";
import { useFileLinks } from "./fileLinks";
import { MessageFiles } from "./MessageFiles";
import { isByApp, textParts } from "./messageRows";

export interface MessageRowProps {
  readonly message: ChatMessage;
  /** Of the chat it is in. */
  readonly kind: Chat["kind"];
  readonly sender: string;
  /** Say who wrote it: the first of a few, where more than one may write. */
  readonly named: boolean;
  /** The first and the last of a few that one person wrote together. */
  readonly first: boolean;
  readonly last: boolean;
  /** “14:02”, and with its day. */
  readonly time: string;
  readonly when: string;
  /** Sends one again that did not go. Missing: this reader cannot. */
  readonly onAgain?: ((messageId: string) => Promise<void>) | undefined;
  readonly sending: boolean;
  readonly failure: string | undefined;
  /** Saves a problem from it. Missing: not from this one, or not this reader. */
  readonly onProblem: ((messageId: string) => void) | undefined;
  /** Says that a problem was saved from it, and from those before it. */
  readonly marked: boolean;
  /** The reader may open quotations. */
  readonly opensPapers: boolean;
}

/** One message. A row whose own facts are the same is not drawn again. */
export const MessageRow = memo(function MessageRow(props: MessageRowProps) {
  const { message, sender, named, first, last, time, onProblem } = props;
  const t = useTranslations("CustomerLine");
  const { watch } = useFileLinks();
  const ours = message.from !== "CUSTOMER";
  const hasFiles = message.files.some(({ state }) => state === "READY");
  const { _id: id } = message;
  const ref = useCallback(
    (element: HTMLElement | null) =>
      element && hasFiles ? watch(id, element) : undefined,
    [watch, id, hasFiles],
  );
  const row = {
    "data-row": id,
    // No place to hold on to: see `useThreadScroll`.
    "data-moves": isByApp(message) ? "" : undefined,
    ref,
  };
  if (message.delivery?.about)
    return (
      <li {...row} className="flex justify-center">
        <Note
          delivery={message.delivery}
          about={message.delivery.about}
          time={time}
        />
      </li>
    );
  return (
    <li
      {...row}
      className={cn(
        "group/message flex flex-col gap-0.5",
        ours ? "items-end" : "items-start",
        first ? "pt-3" : "pt-0.5",
      )}
    >
      <p
        className={cn(
          "max-w-[85%] truncate px-1 text-xs text-muted",
          !named && "sr-only",
        )}
      >
        {sender}
      </p>
      <div
        className={cn("flex w-full items-center gap-1", ours && "justify-end")}
      >
        <div
          className={cn(
            "flex max-w-[85%] min-w-0 flex-col gap-1 sm:max-w-[min(85%,34rem)]",
            ours ? "items-end" : "items-start",
          )}
        >
          <Content {...props} />
        </div>
        {onProblem ? (
          <ActionMenu
            actions={[
              {
                id: "problem",
                label: t("thread.saveAsProblem"),
                icon: MessageSquareWarning,
                onSelect: () => onProblem(id),
              },
            ]}
          >
            <IconButton
              label={t("thread.menu", { name: sender, time })}
              // Seen with a mouse when it is over the message, always on touch.
              className="-my-2 shrink-0 text-muted pointer-fine:opacity-0 pointer-fine:group-focus-within/message:opacity-100 pointer-fine:group-hover/message:opacity-100 pointer-fine:data-[state=open]:opacity-100"
            >
              <Ellipsis aria-hidden="true" />
            </IconButton>
          </ActionMenu>
        ) : null}
      </div>
      <Footer {...props} ours={ours} last={last} time={time}>
        {message.editedAt === undefined || message.deleted ? null : (
          <span>{t("thread.edited")} ·</span>
        )}
        {props.marked ? (
          <span className="flex items-center gap-1">
            <MessageSquareWarning aria-hidden="true" className="size-3" />
            {t("thread.savedAsProblem")} ·
          </span>
        ) : null}
      </Footer>
      {message.delivery ? (
        <Arrived
          delivery={message.delivery}
          at={message.at}
          kind={props.kind}
        />
      ) : null}
    </li>
  );
});

function Bubble({
  ours,
  children,
}: {
  readonly ours: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "max-w-full rounded-2xl px-3 py-2 text-sm leading-5 wrap-anywhere whitespace-pre-wrap text-text",
        ours
          ? "rounded-br-md bg-selected"
          : "rounded-bl-md border border-border bg-surface",
      )}
    >
      {children}
    </div>
  );
}

function Content({ message, sender, when, opensPapers }: MessageRowProps) {
  const t = useTranslations("CustomerLine");
  const ours = message.from !== "CUSTOMER";
  if (message.deleted)
    return (
      <p className="rounded-2xl border border-dashed border-border-strong/60 px-3 py-1.5 text-sm text-muted">
        {t("thread.deleted", { name: sender })}
      </p>
    );
  const { text, kind, place, paper } = message;
  return (
    <>
      <MessageFiles {...{ message, sender, when }} />
      {paper ? <Paper paper={paper} opens={opensPapers} /> : null}
      {kind === "PLACE" && place ? <Place place={place} /> : null}
      {kind === "STICKER" || kind === "OTHER" ? (
        <p className="flex items-center gap-1.5 px-1 py-1 text-sm text-muted">
          {kind === "STICKER" ? (
            <Smile aria-hidden="true" className="size-5 shrink-0" />
          ) : null}
          {kind === "STICKER"
            ? (text ?? t("thread.sticker"))
            : t("thread.other")}
        </p>
      ) : text && kind !== "PLACE" ? (
        <Bubble ours={ours}>
          <Words text={text} />
        </Bubble>
      ) : null}
    </>
  );
}

/** Text as it was written, and its web addresses as links that open safely. */
function Words({ text }: { readonly text: string }) {
  return textParts(text).map((part, index) =>
    "href" in part ? (
      <a
        key={index}
        href={part.href}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-sm text-link underline underline-offset-2 focus-ring"
      >
        {part.text}
      </a>
    ) : (
      part.text
    ),
  );
}

const CARD =
  "flex min-h-11 w-60 max-w-full items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text";

function Paper({
  paper,
  opens,
}: {
  readonly paper: NonNullable<ChatMessage["paper"]>;
  readonly opens: boolean;
}) {
  const t = useTranslations("CustomerLine.thread");
  const body = (
    <>
      <FileText aria-hidden="true" className="size-5 shrink-0 text-muted" />
      <span className="min-w-0">
        <span className="block font-medium">
          {paper.number === undefined
            ? t("quotationNoNumber")
            : t("quotation", { number: paper.number })}
        </span>
        <span className="block text-xs text-muted">
          {t("version", { number: paper.versionNo })}
        </span>
      </span>
    </>
  );
  return opens ? (
    <Link
      href={quotationPath(paper.quotationId)}
      className={cn(CARD, "focus-ring hover:bg-raised")}
    >
      {body}
    </Link>
  ) : (
    <div className={CARD}>{body}</div>
  );
}

function Place({
  place,
}: {
  readonly place: NonNullable<ChatMessage["place"]>;
}) {
  const t = useTranslations("CustomerLine.thread");
  const { title, address, latitude, longitude } = place;
  const query = new URLSearchParams({
    api: "1",
    query: `${latitude},${longitude}`,
  });
  return (
    <a
      href={`https://www.google.com/maps/search/?${query}`}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(CARD, "focus-ring hover:bg-raised")}
    >
      <MapPin aria-hidden="true" className="size-5 shrink-0 text-muted" />
      <span className="min-w-0">
        <span className="line-clamp-2 font-medium wrap-anywhere">
          {title ?? t("location")}
        </span>
        {address ? (
          <span className="line-clamp-3 text-xs wrap-anywhere text-muted">
            {address}
          </span>
        ) : null}
        <span className="block text-xs text-link">{t("openMap")}</span>
      </span>
    </a>
  );
}

/** When, and what became of ours. Only a problem is more than a small line. */
function Footer({
  message,
  kind,
  ours,
  last,
  time,
  sending,
  failure,
  onAgain,
  children,
}: Pick<
  MessageRowProps,
  "message" | "kind" | "last" | "time" | "sending" | "failure"
> & {
  readonly onAgain?: MessageRowProps["onAgain"];
  readonly ours: boolean;
  /** Such as “Edited”. */
  readonly children: readonly ReactNode[];
}) {
  const t = useTranslations("CustomerLine");
  const { state, reason, sendAgainUntil, delivery } = message;
  if (state === "FAILED") {
    const unsure = reason === "LINE_NOT_SURE";
    const mayGo = !unsure || sendAgainUntil !== undefined;
    // What the app asked by itself is never sent again.
    const byApp = isByApp(message);
    return (
      <div className="flex max-w-[85%] flex-col items-end gap-1 px-1">
        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
          <StatusBadge
            tone={unsure ? "warning" : "danger"}
            label={t(unsure ? "state.unsure" : "state.FAILED")}
            compact
          />
          <span className="text-xs text-muted">{time}</span>
          {onAgain && mayGo && !message.paper && !byApp ? (
            <Button
              variant="outline"
              size="sm"
              pending={sending}
              onClick={() => void onAgain(message._id)}
              className="relative min-h-8 after:absolute after:-inset-1.5 after:content-['']"
            >
              {t("state.again")}
            </Button>
          ) : null}
        </div>
        <p className="text-right text-xs text-muted">
          {failure ??
            (reason === undefined
              ? null
              : byApp && reason === "LINE_NOT_ALLOWED"
                ? t("why.LINE_APP_NOT_ALLOWED")
                : unsure && !mayGo && !byApp
                  ? t("state.look")
                  : t(`why.${reasonIn(kind, reason)}`))}
        </p>
      </div>
    );
  }
  if (!last && state !== "WAITING" && !children.some(Boolean)) return null;
  return (
    <p className="flex items-center gap-1 px-1 text-[11px] leading-4 text-muted tabular-nums">
      {children}
      <span>{time}</span>
      {state === "WAITING" ? (
        <>
          <Clock aria-hidden="true" className="size-3" />
          <span>
            {delivery?.leavesAt === undefined ? (
              t("state.WAITING")
            ) : (
              <OnItsWay leavesAt={delivery.leavesAt} />
            )}
          </span>
        </>
      ) : state === "SENT" && ours ? (
        <>
          <Check aria-hidden="true" className="size-3" />
          <span className="sr-only">{t("state.SENT")}</span>
        </>
      ) : null}
    </p>
  );
}
