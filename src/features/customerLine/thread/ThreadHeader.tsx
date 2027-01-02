"use client";

import {
  AlarmClock,
  Building2,
  Clock,
  Ellipsis,
  Pencil,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode, Ref } from "react";

import { ActionMenu, type MenuAction } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { PageBackButton } from "@/components/ui/PageBackButton";
import { Tag } from "@/components/ui/Tag";
import { useChatName, useTimes, useWaited } from "../chatWords";
import type { OpenChat } from "../lineApi";

export type ManageDialog = "rename" | "customer" | "notCustomer" | "time";

/** Whom the chat is with, and what can be done with the chat itself. */
export function ThreadHeader({
  chat,
  back,
  headingRef,
  mayManage,
  onManage,
  onCustomer,
}: {
  readonly chat: OpenChat;
  /** On a phone the chat covers the list, which is where Back leads. */
  readonly back: string | null;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly mayManage: boolean;
  readonly onManage: (dialog: ManageDialog) => void;
  /** Opens the customer's facts, where they are not beside the chat. */
  readonly onCustomer: (() => void) | undefined;
}) {
  const t = useTranslations("CustomerLine");
  const { main, rest } = useChatName()(chat);
  const Heading = back === null ? "h2" : "h1";
  const Kind = chat.kind === "GROUP" ? Users : User;
  const actions: readonly MenuAction[] = [
    {
      id: "rename",
      label: t("manage.rename"),
      icon: Pencil,
      onSelect: () => onManage("rename"),
    },
    ...(chat.state === "LINKED"
      ? [
          {
            id: "customer",
            label: t("manage.change"),
            icon: Building2,
            onSelect: () => onManage("customer"),
          },
        ]
      : []),
    {
      id: "notCustomer",
      label: t("manage.notCustomer"),
      icon: Trash2,
      tone: "destructive",
      onSelect: () => onManage("notCustomer"),
    },
  ];
  return (
    <header className="flex min-h-12 items-center gap-1 border-b border-border bg-surface px-3 py-1">
      {back === null ? null : <PageBackButton fallbackHref={back} />}
      <div className="min-w-0 flex-1">
        <Heading
          ref={headingRef}
          tabIndex={-1}
          className="truncate text-base leading-5 font-semibold text-text outline-none"
          title={main}
        >
          {main}
        </Heading>
        <p className="flex min-w-0 items-center gap-1.5 text-xs leading-4 text-muted">
          <Kind aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">
            {[t(`kind.${chat.kind}`), ...rest].join(" · ")}
          </span>
          {chat.customer?.archived ? (
            <Tag tone="warning">{t("archived")}</Tag>
          ) : null}
        </p>
      </div>
      {onCustomer && chat.customer ? (
        <IconButton label={t("beside.open")} onClick={onCustomer}>
          <Building2 aria-hidden="true" />
        </IconButton>
      ) : null}
      {mayManage ? (
        <ActionMenu actions={actions}>
          <IconButton label={t("manage.more")}>
            <Ellipsis aria-hidden="true" />
          </IconButton>
        </ActionMenu>
      ) : null}
    </header>
  );
}

/** Whether somebody waits here, or when to come back: one line, if any. */
export function ThreadState({
  chat,
  maySend,
  off,
  busy,
  onNoAnswer,
  onUndo,
  onCancelReminder,
}: {
  readonly chat: OpenChat;
  readonly maySend: boolean;
  /** It was just taken off the list. */
  readonly off: boolean;
  readonly busy: boolean;
  readonly onNoAnswer: () => void;
  readonly onUndo: () => void;
  readonly onCancelReminder: () => void;
}) {
  const t = useTranslations("CustomerLine");
  const times = useTimes();
  if (chat.waitingSince !== undefined)
    return (
      <StateLine
        icon={<Clock aria-hidden="true" className="size-4 text-warning" />}
        action={
          maySend ? (
            <Button
              variant="ghost"
              size="sm"
              pending={busy}
              onClick={onNoAnswer}
            >
              {t("manage.noAnswer")}
            </Button>
          ) : null
        }
      >
        {chat.reminded ? (
          t("waits.reminded")
        ) : (
          <Waiting since={chat.waitingSince} />
        )}
      </StateLine>
    );
  if (off)
    return (
      <StateLine
        action={
          <Button variant="ghost" size="sm" pending={busy} onClick={onUndo}>
            {t("manage.undo")}
          </Button>
        }
      >
        <span role="status">{t("manage.offList")}</span>
      </StateLine>
    );
  if (chat.remindAt !== undefined)
    return (
      <StateLine
        icon={<AlarmClock aria-hidden="true" className="size-4 text-pending" />}
        action={
          maySend ? (
            <IconButton
              label={t("manage.cancelReminder")}
              pending={busy}
              onClick={onCancelReminder}
              className="min-h-8 min-w-8 dense:min-h-7 dense:min-w-7"
            >
              <X aria-hidden="true" />
            </IconButton>
          ) : null
        }
      >
        {t("manage.back", { time: times.full(chat.remindAt) })}
      </StateLine>
    );
  return null;
}

function Waiting({ since }: { readonly since: number }) {
  const t = useTranslations("CustomerLine.waits");
  return t("waiting", { time: useWaited(since) });
}

function StateLine({
  icon,
  action,
  children,
}: {
  readonly icon?: ReactNode;
  readonly action: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-h-9 items-center gap-2 border-b border-border bg-surface px-3 text-sm text-text">
      {icon}
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}
