"use client";

import {
  ChevronDown,
  Mail,
  MessageCircle,
  Printer,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { LOW, SplitButton } from "./parts";
import type { SendWay } from "./salesApi";
import type { Desk } from "./useQuotationDesk";
import { openGroups, type Sending } from "./useSending";

export const WAY_ICON: Readonly<Record<SendWay, LucideIcon>> = {
  LINE: MessageCircle,
  EMAIL: Mail,
  PRINT: Printer,
};
const WAYS = Object.keys(WAY_ICON) as SendWay[];

/** Why the button offers another way than this customer usually gets. */
export function useSendNote({ quotation }: Desk, sending: Sending | undefined) {
  const t = useTranslations("Sales.send");
  const why = useTranslations("Sales.lineWhy");
  return quotation.status === "READY" && sending?.problem
    ? t("noLine", { why: why(sending.problem) })
    : null;
}

/**
 * How the customer gets the paper: one button for the way they got it last
 * time, and the other ways beside it. By LINE the app sends it, after a look
 * at the words; the other ways say what the person did.
 */
export function SendButton({
  desk,
  sending,
}: {
  readonly desk: Desk;
  readonly sending: Sending;
}) {
  const t = useTranslations("Sales");
  const { quotation, command, conflict } = desk;
  const { first, line, ready, choose } = sending;
  const again = quotation.status === "SENT";
  const Icon = WAY_ICON[first];
  const off = command.busy || conflict !== null || !ready;
  // With this version in every group LINE has nothing left to do.
  const lineDone =
    line !== null && line.messages.length > 0 && openGroups(line).length === 0;
  // Again by mail says nothing new; a paper can be printed twice.
  const emailed = quotation.offer?.sentWays.includes("EMAIL") ?? false;
  const done = { LINE: lineDone, EMAIL: emailed, PRINT: false };
  const others = WAYS.filter((way) => (again ? !done[way] : way !== first));
  const actions = others.map((way) => ({
    id: way,
    label: t(`send.${way}`),
    icon: WAY_ICON[way],
    onSelect: () => choose(way),
  }));
  return again ? (
    <ActionMenu actions={actions}>
      <Button
        type="button"
        variant="outline"
        className={LOW}
        disabled={off}
        pending={command.doing("send")}
      >
        {t("send.again")}
        <ChevronDown aria-hidden="true" />
      </Button>
    </ActionMenu>
  ) : (
    <SplitButton
      others={actions}
      othersLabel={t("send.other")}
      disabled={off}
      pending={command.doing("send")}
      pendingLabel={t("saving")}
      onClick={() => choose(first)}
    >
      <Icon aria-hidden="true" />
      {t(`send.${first}`)}
    </SplitButton>
  );
}
