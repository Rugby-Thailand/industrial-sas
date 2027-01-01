"use client";

import {
  Mail,
  MessageCircle,
  Printer,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { useQuery_experimental } from "@/lib/convex/react";
import { cn } from "@/lib/utils";
import { PaperPrint, PaperView } from "../paper/PaperView";
import { Chip, LOW } from "../parts";
import { salesRefs, type SendWay } from "../salesApi";
import { queryValue } from "../queryAnswer";
import { type OrderDetail } from "./orderApi";
import { orderPaperOf } from "./orderPaper";
import type { OrderDesk } from "./useOrderDesk";

export const SEND_WAY_ICON: Readonly<Record<SendWay, LucideIcon>> = {
  PRINT: Printer,
  LINE: MessageCircle,
  EMAIL: Mail,
};
export const SEND_WAYS = Object.keys(SEND_WAY_ICON) as SendWay[];

type PaperDesk = Pick<OrderDesk, "order" | "format"> & {
  /** What is chosen on the page, before it is confirmed. */
  readonly pays?: OrderDesk["pays"];
};

export const confirmedOf = ({ versions, versionNo }: OrderDetail) =>
  versions.find((one) => one.versionNo === versionNo)?.confirmed;

function useOrderPaper({ order, format, pays }: PaperDesk) {
  const answer = useQuery_experimental({
    query: salesRefs.logo,
    args: order.offer ? {} : "skip",
  });
  const logo = queryValue(answer) ?? null;
  return {
    paper: orderPaperOf(order, format.dayOf, format.today, pays),
    logo: logo ? `data:${logo.mimeType};base64,${logo.base64}` : null,
    draft: !confirmedOf(order),
  };
}

/** The confirmation on its desk, to read, to print or to save as a PDF. */
export function OrderPaperDesk({
  desk,
  onPrint,
  className,
}: {
  readonly desk: PaperDesk;
  /** Missing where the page has its print button already. */
  readonly onPrint?: () => void;
  readonly className?: string;
}) {
  const t = useTranslations("Sales.paper");
  const [fullSize, setFullSize] = useState(false);
  const { paper, logo, draft } = useOrderPaper(desk);
  if (!paper) return null;
  return (
    <div className={cn("min-w-0", className)}>
      <div className="mb-2 flex flex-wrap gap-2">
        <Chip aria-pressed={fullSize} onClick={() => setFullSize((on) => !on)}>
          {fullSize ? (
            <ZoomOut aria-hidden="true" />
          ) : (
            <ZoomIn aria-hidden="true" />
          )}
          {t(fullSize ? "fit" : "fullSize")}
        </Chip>
        {draft || !onPrint ? null : (
          <Chip onClick={onPrint}>
            <Printer aria-hidden="true" />
            {t("print")}
          </Chip>
        )}
      </div>
      <PaperView
        paper={paper}
        logo={logo}
        draft={draft}
        fullSize={fullSize}
        className="rounded-lg"
      />
    </div>
  );
}

/** Only while the print window is wanted. */
export function PrintOrderPaper({
  desk,
  onDone,
}: {
  readonly desk: PaperDesk;
  readonly onDone: () => void;
}) {
  const { paper, logo } = useOrderPaper(desk);
  return paper ? (
    <PaperPrint paper={paper} logo={logo} onDone={onDone} />
  ) : null;
}

/** How it went out: the app does not send the confirmation by itself. */
export function SentByHand({
  desk,
  onPrint,
}: {
  readonly desk: OrderDesk;
  readonly onPrint: () => void;
}) {
  const t = useTranslations("SalesOrders.confirm");
  const { order, format, sees } = desk;
  const confirmed = confirmedOf(order);
  if (!confirmed || !sees.money) return null;
  const { way, by, at } = confirmed;
  return (
    <Notice
      tone="neutral"
      title={t("confirmed", { name: by, when: format.when(at) })}
      // They have read it when they agreed, so nobody has to send it.
      {...(order.agreement !== "AGREED" && { body: t(`went.${way}`) })}
      testId="order-sent-by-hand"
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={LOW}
          onClick={onPrint}
        >
          <Printer aria-hidden="true" />
          {t("print")}
        </Button>
      }
    />
  );
}
