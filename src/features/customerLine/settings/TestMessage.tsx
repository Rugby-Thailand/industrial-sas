"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FormSelect } from "@/components/ui/FormSelect";
import { ErrorNotice } from "@/components/ui/Notice";
import { useAction, useQuery_experimental } from "@/lib/convex/react";
import { useChatName } from "../chatWords";
import { lineActions, lineRefs, valueOf, type Account } from "../lineApi";
import { useChatCommand } from "../useChatCommand";

const ALL = { view: "ALL" } as const;

/** One message to a chat nobody linked yet: the last step of connecting. */
export function TestMessage({ account }: { readonly account: Account }) {
  const t = useTranslations("CustomerLine.settings");
  const nameOf = useChatName();
  const chats = valueOf(
    useQuery_experimental({ query: lineRefs.chats, args: ALL }),
  );
  const test = useAction(lineActions.test);
  const command = useChatCommand("test");
  const [picked, setPicked] = useState("");
  const open = (chats?.page ?? []).filter(
    ({ state, away }) => state === "NEW" && !away,
  );
  // One that was linked meanwhile is no test chat any more.
  const chatId = open.some(({ _id }) => _id === picked)
    ? picked
    : open.length === 1
      ? open[0]!._id
      : "";
  if (account.webhookVerifiedAt === undefined)
    return <p className="text-muted">{t("testFirst")}</p>;
  if (chats !== undefined && open.length === 0)
    return <p className="text-muted">{t("testHint")}</p>;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48 flex-1">
          <FormSelect
            label={t("testChat")}
            value={chatId}
            onValueChange={(next) => {
              setPicked(next);
              command.clearError();
            }}
            placeholder={t("testChoose")}
            emptyLabel={t("testHint")}
            disabled={command.busy || chats === undefined}
            options={open.map((chat) => ({
              value: chat._id,
              label: nameOf(chat).main,
            }))}
          />
        </div>
        <Button
          variant="outline"
          disabled={chatId === ""}
          pending={command.busy}
          pendingLabel={t("testSending")}
          onClick={() =>
            void command.run(() => test({ connectionId: account._id, chatId }))
          }
        >
          {t("testSend")}
        </Button>
      </div>
      <ErrorNotice message={command.error || null} />
    </div>
  );
}
