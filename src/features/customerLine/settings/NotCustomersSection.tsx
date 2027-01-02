"use client";

import { User, Users } from "lucide-react";
import { useTranslations } from "next-intl";

import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice } from "@/components/ui/Notice";
import { SectionCard } from "@/components/ui/SectionCard";
import { useCursorStack } from "@/hooks/useCursorStack";
import { useMutation, useQuery_experimental } from "@/lib/convex/react";
import { useTimes } from "../chatWords";
import {
  hasFailed,
  lineRefs,
  lineWrites,
  valueOf,
  type Chat,
} from "../lineApi";
import { useChatCommand } from "../useChatCommand";
import { Failed } from "./Failed";

/** Chats nothing is saved of, and the way back. */
export function NotCustomersSection({
  alone,
}: {
  /** All there is for this person. Else it is there only when it has chats. */
  readonly alone: boolean;
}) {
  const t = useTranslations("CustomerLine.settings.notCustomers");
  const words = useTranslations("CustomerLine");
  const pages = useCursorStack();
  const answer = useQuery_experimental({
    query: lineRefs.chats,
    args: {
      view: "NOT_CUSTOMER",
      ...(pages.cursor === undefined ? {} : { cursor: pages.cursor }),
    },
  });
  const list = valueOf(answer);
  const page = pages.controls(
    list?.continueCursor,
    answer.status === "pending",
  );
  const empty = page.page === 1 && !list?.page.length;
  if (hasFailed(answer))
    return (
      <SectionCard title={t("title")}>
        <Failed />
      </SectionCard>
    );
  if (empty)
    return alone ? (
      <SectionCard title={t("title")}>
        {list ? (
          <p className="text-sm text-muted">{t("none")}</p>
        ) : (
          <LedgerPanelStatus
            state={{ kind: "LOADING" }}
            label={words("loading")}
          />
        )}
      </SectionCard>
    ) : null;
  return (
    <SectionCard title={t("title")}>
      <p className="text-sm text-muted">{t("hint")}</p>
      <RowList plain aria-label={t("title")}>
        {(list?.page ?? []).map((chat) => (
          <NotCustomer key={chat._id} chat={chat} />
        ))}
      </RowList>
      <CursorPagination {...page} label={t("title")} />
    </SectionCard>
  );
}

function NotCustomer({ chat }: { readonly chat: Chat }) {
  const t = useTranslations("CustomerLine");
  const times = useTimes();
  const again = useMutation(lineWrites.useAgain);
  const command = useChatCommand(`again:${chat._id}`);
  const Kind = chat.kind === "GROUP" ? Users : User;
  return (
    <ListRow
      leading={<Kind aria-hidden="true" className="size-4 text-muted" />}
      title={t(`kind.${chat.kind}`)}
      facts={
        chat.firstAt === undefined
          ? undefined
          : t("settings.notCustomers.since", {
              day: times.day(times.dayOf(chat.firstAt)),
            })
      }
      actions={
        <Button
          variant="outline"
          size="sm"
          pending={command.busy}
          onClick={() =>
            void command.run(() =>
              again({ chatId: chat._id, expectedVersion: chat.version }),
            )
          }
        >
          {t("settings.notCustomers.use")}
        </Button>
      }
      footer={<ErrorNotice message={command.error || null} />}
    />
  );
}
