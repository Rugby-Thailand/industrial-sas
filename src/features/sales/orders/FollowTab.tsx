"use client";

import { Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useQuery_experimental } from "@/lib/convex/react";
import { DeskBar } from "../DeskBar";
import { NotRead, Rooms } from "../listParts";
import { LOW } from "../parts";
import { FollowLines } from "./FollowLines";
import { orderRefs } from "./orderApi";
import { OrderHistory } from "./OrderHistory";
import { QuestionCard } from "./QuestionCard";
import { SendDialog } from "./SendDialog";
import type { OrderDesk } from "./useOrderDesk";

/**
 * How far each delivery is, some of what waits to send, and what happened so
 * far.
 */
export function FollowTab({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.follow");
  const { order, may } = desk;
  // A closed order still shows what went.
  const running = order.status === "RUNNING" || order.status === "CLOSED";
  const answer = useQuery_experimental({
    query: orderRefs.follow,
    args: running ? { orderId: order.orderId } : "skip",
  });
  const follow =
    answer.status === "success" && answer.data.ok ? answer.data.value : null;
  /** The item the dialog of sending opens with. */
  const [sends, setSends] = useState<number>();
  const waiting = follow?.lines.filter(({ waits }) => waits) ?? [];
  // The one that somebody is to ask about comes first.
  const first = waiting.find(({ waits }) => waits?.ready?.due) ?? waiting[0];
  return (
    <>
      <div className="grid max-w-2xl gap-3">
        {desk.sends.length > 0 ? (
          <div className="grid gap-2">
            {desk.sends.map((question) => (
              <QuestionCard
                key={question.key}
                desk={desk}
                question={question}
              />
            ))}
          </div>
        ) : null}
        {!running ? (
          order.status === "DROPPED" ? null : (
            <EmptyState title={t("noJobs")} body={t("noJobsBody")} />
          )
        ) : follow ? (
          <FollowLines desk={desk} follow={follow} onSend={setSends} />
        ) : answer.status === "pending" ? (
          <Rooms />
        ) : (
          <NotRead />
        )}
        <OrderHistory desk={desk} />
      </div>
      <DeskBar desk={desk}>
        {may("sendSome") && first ? (
          <Button
            type="button"
            className={LOW}
            onClick={() => setSends(first.no)}
          >
            <Truck aria-hidden="true" />
            {t("sendSome")}
          </Button>
        ) : null}
      </DeskBar>
      {sends !== undefined && follow ? (
        <SendDialog
          desk={desk}
          follow={follow}
          first={sends}
          onClose={() => setSends(undefined)}
        />
      ) : null}
    </>
  );
}
