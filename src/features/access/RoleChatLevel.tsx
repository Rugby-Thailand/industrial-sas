"use client";

import { useTranslations } from "next-intl";

import { SelectControl } from "@/components/ui/SelectControl";

import {
  CHAT_LEVELS,
  CHAT_TOPICS,
  type ChatLevel,
  type ChatTopic,
} from "../../../convex/model/chat/topics";

/** How far each Chat topic of one role goes, and how to change it. */
export interface RoleChat {
  /** Undefined while the levels load. */
  readonly levels:
    | readonly {
        readonly topic: ChatTopic;
        readonly level: ChatLevel;
        readonly max: ChatLevel;
      }[]
    | undefined;
  readonly onChange?:
    ((topic: ChatTopic, level: ChatLevel) => void) | undefined;
  /** Web changes must be saved or discarded first. */
  readonly disabled: boolean;
}

export const chatTopicOf = (chat: RoleChat, rowId: string) =>
  chat.levels?.find(({ topic }) => CHAT_TOPICS[topic].row === rowId);

/** The Chat level of one row of a role; it takes effect at once. */
export function RoleChatLevel({
  chat,
  rowId,
  feature,
  readOnly,
  pending,
}: {
  readonly chat: RoleChat;
  readonly rowId: string;
  readonly feature: string;
  readonly readOnly: boolean;
  readonly pending: boolean;
}) {
  const t = useTranslations("Access.grid");
  if (chat.levels === undefined) return "—";
  const row = chatTopicOf(chat, rowId);
  if (row === undefined)
    return <span className="text-sm text-muted">{t("chat.none")}</span>;
  if (readOnly || row.max === "off") return t(`chat.${row.level}`);
  return (
    <SelectControl
      size="compact"
      label={t("cellAriaLabel", { action: t("columns.chat"), feature })}
      value={row.level}
      pending={pending}
      disabled={chat.disabled}
      placeholder={t("columns.chat")}
      emptyLabel={t("chat.none")}
      options={CHAT_LEVELS.slice(0, CHAT_LEVELS.indexOf(row.max) + 1).map(
        (value) => ({ value, label: t(`chat.${value}`) }),
      )}
      onValueChange={(value) => {
        const level = CHAT_LEVELS.find((item) => item === value);
        if (level) chat.onChange?.(row.topic, level);
      }}
    />
  );
}
