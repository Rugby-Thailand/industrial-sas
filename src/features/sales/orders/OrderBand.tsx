"use client";

import { useFormatter, useTranslations } from "next-intl";

import { Notice } from "@/components/ui/Notice";
import { useQuery_experimental } from "@/lib/convex/react";
import { satangText } from "../numbers";
import { firstName } from "../salesAccess";
import { orderRefs } from "./orderApi";
import type { OrderDesk } from "./useOrderDesk";

type Tone = "accent" | "warning" | "success" | "muted";
interface Words {
  readonly tone: Tone;
  readonly title: string;
  readonly body?: string | undefined;
}

/** Where the order is, when the page itself does not say it already. */
export function OrderBand({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.band");
  const list = useFormatter();
  const { order, rights, who, openOnes, hidden, isMine, sees, format, tab } =
    desk;
  const { status, agreement, agreedBy, versionNo, differs } = order;
  const contact = rights.has("CONTACT");
  const refused = useRefusal(desk);
  const kept = [
    ...(differs.prices ?? []).map(({ ourSatang }) => satangText(ourSatang)),
    ...new Set(differs.days.map(({ ours }) => format.weekday(ours))),
  ];

  function words(): Words | null {
    switch (status) {
      case "CHECK":
        if (refused !== null && openOnes.length > 0)
          return {
            tone: "warning",
            title: t("refused", { versionNo: versionNo - 1 }),
            body: refused,
          };
        if (openOnes.some(isMine)) return null;
        // Something this person may not know of: only with whom it is.
        if (contact && hidden.length > 0)
          return {
            tone: "muted",
            title: t("waitsFor", {
              name: list.list(hidden.map((step) => who(step).name)),
            }),
          };
        if (contact)
          return openOnes.length === 0 && tab === "check"
            ? { tone: "success", title: t("clear"), body: t("canConfirm") }
            : null;
        return {
          tone: "success",
          title: t("nothingForYou"),
          body: t("isWith", {
            name: contactName(who("CONTACT").name),
          }),
        };
      case "SENT":
        return {
          tone: "warning",
          title: t("waitsForThem"),
          body: kept.length > 0 ? t("toAgree", { what: list.list(kept) }) : "",
        };
      case "DEPOSIT":
        return {
          tone: "warning",
          title: t("waitsForDeposit"),
          ...(order.deposit && {
            body: t("depositCame", {
              came: satangText(order.deposit.cameSatang),
              due: satangText(order.deposit.dueSatang),
            }),
          }),
        };
      case "RUNNING":
        if (order.change)
          return {
            tone: "accent",
            title: t("changing"),
            body: t("changingBody", { versionNo }),
          };
        if (agreement === "STARTED_ANYWAY")
          return {
            tone: "warning",
            title: t("startedAnyway"),
            ...(contact && tab !== "confirm" ? { body: t("sayWhen") } : {}),
          };
        return agreement === "AGREED" && sees.money
          ? {
              tone: "success",
              title: agreedBy
                ? t("agreedBy", { name: firstName(agreedBy) })
                : t("agreed"),
            }
          : null;
      case "CLOSED":
        return {
          tone: "success",
          title: t(
            order.closed?.because === "REST_CLOSED"
              ? "restClosed"
              : "allArrived",
          ),
        };
      case "DROPPED":
        return {
          tone: "muted",
          title: t("dropped"),
          ...(order.quotation && contact
            ? { body: t("quotationFree", { number: order.quotation.number }) }
            : {}),
        };
    }
  }
  const contactName = (name: string) => firstName(order.contact) || name;
  const shown = words();
  return shown ? (
    <Notice
      tone={shown.tone}
      title={shown.title}
      {...(shown.body ? { body: shown.body } : {})}
      testId="order-band"
    />
  ) : null;
}

/** What they said when they did not agree; `null` when they never did. */
function useRefusal({ order, sees }: OrderDesk): string | null {
  const wanted = sees.money && order.status === "CHECK" && order.versionNo > 1;
  const answer = useQuery_experimental({
    query: orderRefs.history,
    args: wanted ? { orderId: order.orderId } : "skip",
  });
  if (!wanted) return null;
  const events =
    answer.status === "success" && answer.data.ok
      ? answer.data.value.events
      : [];
  return events.find(({ kind }) => kind === "REFUSED")?.text ?? "";
}
