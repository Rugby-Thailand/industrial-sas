"use client";

import { useFormatter, useTranslations } from "next-intl";

import { Notice } from "@/components/ui/Notice";
import { useQuery_experimental } from "@/lib/convex/react";
import { satangText } from "../numbers";
import { firstName } from "../salesAccess";
import { queryValue } from "../queryAnswer";
import { orderRefs } from "./orderApi";
import { useBaht } from "./useAnswerWords";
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
  const { baht } = useBaht();
  const { order, rights, who, openOnes, hidden, isMine, sees, format, tab } =
    desk;
  const app = useTranslations("SalesOrders");
  const { status, agreement, agreedBy, versionNo, differs } = order;
  const contact = rights.has("CONTACT");
  const refused = useRefusal(desk);
  const kept = [
    ...(differs.prices ?? []).map(({ ourSatang }) => baht(ourSatang)),
    ...new Set(differs.days.map(({ ours }) => format.weekday(ours))),
  ];

  /** What the last step of this person did. */
  function news(): Words | null {
    switch (desk.news) {
      case undefined:
        return null;
      case "DEPOSIT":
        return {
          tone: "success",
          title: order.jobs.length
            ? app("deposit.made", { count: order.jobs.length })
            : app("deposit.madeNone"),
        };
      case "CHANGED":
        return {
          tone: "success",
          title: app("change.applied", { versionNo }),
          body: app("change.appliedBody"),
        };
      case "CLOSED_SOME":
        return {
          tone: "success",
          title: app("close.closedNews", { versionNo }),
        };
    }
  }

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
          title: desk.changing ? app("change.sent") : t("waitsForThem"),
          body: kept.length > 0 ? t("toAgree", { what: list.list(kept) }) : "",
        };
      case "DEPOSIT":
        return {
          tone: "warning",
          title: desk.changing ? app("change.deposit") : t("waitsForDeposit"),
          ...(order.deposit && {
            // With all of it here, a job is what could not be made.
            body: order.deposit.complete
              ? contact
                ? app("deposit.stuck")
                : app("deposit.stuckOthers", { name: who("CONTACT").name })
              : t("depositCame", {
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
      case "CLOSED": {
        // Nothing was sent, so what came of the deposit is theirs to ask back.
        const came = order.deposit?.cameSatang ?? 0;
        if (order.closed?.empty)
          return {
            tone: came > 0 ? "warning" : "muted",
            title: t("closedEmpty"),
            ...(came > 0
              ? { body: t("giveBack", { amount: satangText(came) }) }
              : {}),
          };
        return {
          tone: "success",
          title: t(
            order.closed?.because === "REST_CLOSED"
              ? "restClosed"
              : "allArrived",
          ),
        };
      }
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
  const shown = news() ?? words();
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
  const events = queryValue(answer)?.events ?? [];
  // Only the version before this one: a change is a new version of its own.
  const no = events.find(
    (event) =>
      event.kind === "REFUSED" && event.versionNo === order.versionNo - 1,
  );
  return no ? (no.text ?? "") : null;
}
