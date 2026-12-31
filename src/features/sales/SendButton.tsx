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
import { cn } from "@/lib/utils";
import { LOW } from "./parts";
import type { SendWay } from "./salesApi";
import type { Desk } from "./useQuotationDesk";

const WAYS: readonly { readonly way: SendWay; readonly icon: LucideIcon }[] = [
  { way: "LINE", icon: MessageCircle },
  { way: "EMAIL", icon: Mail },
  { way: "PRINT", icon: Printer },
];

/**
 * How the customer gets the paper. By LINE the app sends it, and the server
 * refuses when it cannot; the other ways say what the person did. The first
 * one is the way the request came in.
 */
export function SendButton({
  desk,
  onPrint,
}: {
  readonly desk: Desk;
  /** Opens the print window once the paper has its date. */
  readonly onPrint: () => void;
}) {
  const t = useTranslations("Sales");
  const { quotation, command, conflict } = desk;
  const { cameBy } = quotation.request;
  const first =
    cameBy === "LINE" || cameBy === "EMAIL" ? cameBy : ("PRINT" as const);
  const again = quotation.status === "SENT";
  const { icon: Icon } = WAYS.find(({ way }) => way === first)!;
  const send = (way: SendWay) =>
    void desk.run(
      "send",
      way,
      quotation.revision,
      (ids) => desk.writes.send({ ...ids, way }),
      (saved) => {
        desk.follow(saved);
        if (way === "PRINT") onPrint();
      },
    );
  const off = command.busy || conflict !== null;
  const menu = (
    <ActionMenu
      actions={WAYS.filter(({ way }) => again || way !== first).map(
        ({ way, icon }) => ({
          id: way,
          label: t(`send.${way}`),
          icon,
          onSelect: () => send(way),
        }),
      )}
    >
      {again ? (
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
      ) : (
        <Button
          type="button"
          className={cn(
            LOW,
            "rounded-l-none border-l border-l-surface/40 px-2",
          )}
          aria-label={t("send.other")}
          disabled={off}
        >
          <ChevronDown aria-hidden="true" />
        </Button>
      )}
    </ActionMenu>
  );
  if (again) return menu;
  return (
    <span className="inline-flex">
      <Button
        type="button"
        className={cn(LOW, "rounded-r-none")}
        disabled={off}
        pending={command.doing("send")}
        pendingLabel={t("saving")}
        onClick={() => send(first)}
      >
        <Icon aria-hidden="true" />
        {t(`send.${first}`)}
      </Button>
      {menu}
    </span>
  );
}
