"use client";

import { AlarmClock, MessagesSquare, User, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { memo, type ReactNode } from "react";

import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Tag } from "@/components/ui/Tag";
import type { useCursorStack } from "@/hooks/useCursorStack";
import { useChatName, usePreview, useTimes, useWaited } from "./chatWords";
import type { Chat, ChatList as Which } from "./lineApi";

/** One page of chats. What was open stays marked, also when it moves. */
export function ChatList({
  which,
  ofCustomer,
  chats,
  failed,
  openId,
  onOpen,
  pages,
}: {
  readonly which: Which;
  readonly ofCustomer: boolean;
  readonly chats: readonly Chat[] | undefined;
  readonly failed: boolean;
  readonly openId: string | null;
  readonly onOpen: (chatId: string) => void;
  readonly pages: ReturnType<ReturnType<typeof useCursorStack>["controls"]>;
}) {
  const t = useTranslations("CustomerLine");
  if (chats === undefined)
    return (
      <div className="p-3">
        {failed ? (
          <EmptyState compact title={t("failed")} body={t("failedHint")} />
        ) : (
          <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
        )}
      </div>
    );
  if (chats.length === 0 && pages.page === 1)
    return (
      <div className="p-3">
        <EmptyState
          compact
          icon={<MessagesSquare />}
          title={t(ofCustomer ? "empty.CUSTOMER" : `empty.${which}`)}
          body={which === "ALL" ? t("empty.ALLHint") : undefined}
        />
      </div>
    );
  return (
    <>
      <RowList
        plain
        aria-label={t("chatsTitle")}
        className="mx-0 border-b border-border"
      >
        {chats.map((chat) => (
          <ChatRow
            key={chat._id}
            chat={chat}
            which={which}
            open={chat._id === openId}
            onOpen={onOpen}
          />
        ))}
      </RowList>
      <div className="px-3 not-empty:py-2">
        <CursorPagination {...pages} label={t("chatsTitle")} />
      </div>
    </>
  );
}

const ChatRow = memo(function ChatRow({
  chat,
  which,
  open,
  onOpen,
}: {
  readonly chat: Chat;
  readonly which: Which;
  readonly open: boolean;
  readonly onOpen: (chatId: string) => void;
}) {
  const t = useTranslations("CustomerLine");
  const { main, rest } = useChatName()(chat);
  const preview = usePreview()(chat);
  const Kind = chat.kind === "GROUP" ? Users : User;
  return (
    <ListRow
      testId="chat-row"
      selected={open}
      arrow={false}
      onOpen={() => onOpen(chat._id)}
      className="items-start gap-2.5"
      leading={
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-raised text-muted">
          <Kind aria-hidden="true" className="size-4" />
          <span className="sr-only">{t(`kind.${chat.kind}`)}</span>
        </span>
      }
      title={<span className="line-clamp-1">{main}</span>}
      facts={
        rest.length > 0 ? (
          <span className="line-clamp-1">{rest.join(" · ")}</span>
        ) : undefined
      }
      status={
        <>
          <RowTime chat={chat} which={which} />
          {chat.state === "NEW" ? (
            <Tag tone="accent">{t("newChat")}</Tag>
          ) : chat.customer?.archived ? (
            <Tag tone="muted">{t("archived")}</Tag>
          ) : null}
        </>
      }
    >
      <span className="line-clamp-1 text-[13px] leading-5 wrap-anywhere text-muted">
        {preview}
      </span>
    </ListRow>
  );
});

/** How long they wait; else when it comes back, or when it was last active. */
function RowTime({
  chat,
  which,
}: {
  readonly chat: Chat;
  readonly which: Which;
}) {
  const times = useTimes();
  if (chat.waitingSince !== undefined)
    return <RowWaits since={chat.waitingSince} reminded={chat.reminded} />;
  if (chat.remindAt !== undefined && which !== "ALL")
    return (
      <Small>
        <AlarmClock aria-hidden="true" className="size-3.5" />
        {times.full(chat.remindAt)}
      </Small>
    );
  return chat.lastAt === undefined ? null : (
    <Small>{times.short(chat.lastAt)}</Small>
  );
}

const Small = ({ children }: { readonly children: ReactNode }) => (
  <span className="inline-flex items-center gap-1 text-xs leading-5 whitespace-nowrap text-muted tabular-nums">
    {children}
  </span>
);

function RowWaits({
  since,
  reminded,
}: {
  readonly since: number;
  readonly reminded: boolean;
}) {
  const t = useTranslations("CustomerLine.waits");
  const time = useWaited(since);
  return (
    <span className="inline-flex items-center gap-1 text-xs leading-5 font-semibold whitespace-nowrap text-warning tabular-nums">
      {reminded ? <AlarmClock aria-hidden="true" className="size-3.5" /> : null}
      <span aria-hidden="true">{time}</span>
      <span className="sr-only">
        {t(reminded ? "reminded" : "waiting", { time })}
      </span>
    </span>
  );
}
