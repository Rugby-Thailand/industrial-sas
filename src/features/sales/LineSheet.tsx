"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Notice } from "@/components/ui/Notice";
import { SELECTED } from "@/components/ui/optionClasses";
import { useAction } from "@/lib/convex/react";
import { cn } from "@/lib/utils";
import { Lead, LOW } from "./parts";
import { salesActions, type LineMessage, type SendWay } from "./salesApi";
import { WAY_ICON } from "./SendButton";
import type { Desk } from "./useQuotationDesk";
import { isThere, openChats, type Line, type Sending } from "./useSending";

type ChatId = LineMessage["chatId"];
interface Room {
  readonly room: "ENOUGH" | "NOT_ENOUGH" | "NOT_KNOWN";
  readonly left?: number;
  readonly needs?: number;
}

/** What goes to the customer's LINE chat, to look at before it does. */
export function LineSheet({
  desk,
  sending,
}: {
  readonly desk: Desk;
  readonly sending: Sending;
}) {
  const { line, lineOpen } = sending;
  return line && lineOpen ? (
    <OpenLineSheet desk={desk} sending={sending} line={line} />
  ) : null;
}

function OpenLineSheet({
  desk,
  sending,
  line,
}: {
  readonly desk: Desk;
  readonly sending: Sending;
  readonly line: Line;
}) {
  const t = useTranslations("Sales.line");
  const app = useTranslations("Sales");
  const why = useTranslations("Sales.lineWhy");
  const { quotation, command } = desk;
  const { chats, problem, text, hasLink } = line;
  const free = openChats(line);
  const [picked, setPicked] = useState<ChatId>();
  const chat =
    free.length === 1 ? free[0] : free.find(({ chatId }) => chatId === picked);
  const room = useRoom(quotation.quotationId, chat?.chatId);
  const full = room?.room === "NOT_ENOUGH" ? room : null;
  const cannot = problem !== undefined || full !== null;
  const ways: readonly Exclude<SendWay, "LINE">[] = ["PRINT", "EMAIL"];
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) sending.closeLine();
      }}
      size="md"
      completionRef={sending.sheet}
      testId="sales-line-sheet"
      title={chat ? t("title", { chat: chat.name }) : t("titleWithoutChat")}
      cancelLabel={t("cancel")}
      confirmLabel={t("send")}
      pendingLabel={app("saving")}
      confirmIcon={<WAY_ICON.LINE aria-hidden="true" />}
      pending={command.busy}
      confirmDisabled={cannot || chat === undefined}
      error={command.failure?.message}
      onConfirm={() => {
        if (chat) sending.sendLine(chat.chatId);
      }}
    >
      <div className="grid gap-3">
        {problem ? (
          <Notice
            tone="warning"
            title={app("send.noLine", { why: why(problem) })}
          />
        ) : null}
        {full ? (
          <Notice
            tone="warning"
            title={t("notEnough")}
            body={t("notEnoughBody", {
              needs: full.needs ?? 0,
              left: full.left ?? 0,
            })}
          />
        ) : null}
        {!problem && chats.length > 1 ? (
          <Chats line={line} value={chat?.chatId} onChange={setPicked} />
        ) : null}
        {text && !problem ? (
          <div className="grid gap-1">
            <Lead>{t("words")}</Lead>
            <div
              lang="th"
              className="rounded-lg bg-raised px-3 py-2.5 text-sm leading-6 wrap-anywhere whitespace-pre-line"
            >
              {text}
            </div>
            <p className="text-xs text-muted">
              {t(hasLink ? "withLink" : "withoutLink")}
            </p>
          </div>
        ) : null}
        {cannot ? (
          <div className="flex flex-wrap gap-2">
            {ways.map((way) => {
              const Icon = WAY_ICON[way];
              return (
                <Button
                  key={way}
                  type="button"
                  variant="outline"
                  className={LOW}
                  disabled={command.busy}
                  onClick={() => {
                    sending.closeLine();
                    sending.choose(way);
                  }}
                >
                  <Icon aria-hidden="true" />
                  {app(`send.${way}`)}
                </Button>
              );
            })}
          </div>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}

/** Asked only when there is a choice. One that cannot be used says why. */
function Chats({
  line: { chats, messages },
  value,
  onChange,
}: {
  readonly line: Line;
  readonly value: ChatId | undefined;
  readonly onChange: (chatId: ChatId) => void;
}) {
  const t = useTranslations("Sales.line");
  const why = useTranslations("Sales.lineWhy");
  const name = useId();
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-xs font-medium text-muted">
        {t("which")}
      </legend>
      {chats.map(({ chatId, name: chat, problem }) => {
        const there = messages.some(
          (one) => one.chatId === chatId && isThere(one),
        );
        const off = problem ? why(problem) : there ? t("hasIt") : null;
        return (
          <label
            key={chatId}
            className={cn(
              "flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md border border-border px-3 py-1.5 text-sm has-focus-visible:outline-2 has-focus-visible:outline-ring has-disabled:cursor-not-allowed has-disabled:text-muted",
              value === chatId && SELECTED,
            )}
          >
            <input
              type="radio"
              name={name}
              checked={value === chatId}
              disabled={off !== null}
              onChange={() => onChange(chatId)}
            />
            <span className="min-w-0 wrap-anywhere">
              {chat}
              {off ? <span className="block text-xs">{off}</span> : null}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

/** Whether LINE's month has room for this chat. It only asks. */
function useRoom(
  quotationId: Desk["quotation"]["quotationId"],
  chatId: ChatId | undefined,
): Room | undefined {
  const check = useAction(salesActions.checkLineLimit);
  const [answer, setAnswer] = useState<{
    readonly chatId: ChatId;
    readonly room: Room;
  }>();
  useEffect(() => {
    if (chatId === undefined) return;
    let open = true;
    check({ quotationId, chatId })
      .then((found) => {
        if (open && found.ok) setAnswer({ chatId, room: found.value });
      })
      // Not known: sending answers for itself.
      .catch(() => {});
    return () => {
      open = false;
    };
  }, [check, quotationId, chatId]);
  return answer?.chatId === chatId ? answer?.room : undefined;
}
