"use client";

import { Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useQuery_experimental } from "@/lib/convex/react";
import { DeskBar, StepButton } from "../DeskBar";
import { NotRead, Rooms } from "../listParts";
import { LOW } from "../parts";
import { DepositPanel } from "./Deposit";
import { FollowLines } from "./FollowLines";
import { queryValue } from "../queryAnswer";
import { orderRefs } from "./orderApi";
import { OrderHistory } from "./OrderHistory";
import { QuestionCard } from "./QuestionCard";
import { SendDialog } from "./SendDialog";
import type { OrderDesk } from "./useOrderDesk";

/**
 * How far each delivery is, some of what waits to send, and what happened so
 * far.
 */
export function FollowTab({
  desk,
  onChange,
  onClose,
}: {
  readonly desk: OrderDesk;
  readonly onChange: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations("SalesOrders.follow");
  const { order, may } = desk;
  // A closed order still shows what went.
  const running = order.status === "RUNNING" || order.status === "CLOSED";
  const answer = useQuery_experimental({
    query: orderRefs.follow,
    args: running ? { orderId: order.orderId } : "skip",
  });
  const follow = queryValue(answer) ?? null;
  /** The item the dialog of sending opens with. */
  const [sends, setSends] = useState<number>();
  const waiting = follow?.lines.filter(({ waits }) => waits) ?? [];
  // The one that somebody is to ask about comes first.
  const first = waiting.find(({ waits }) => waits?.ready?.due) ?? waiting[0];
  // All of it was sent from another page: the dialog does not come back later.
  if (sends !== undefined && follow && !first) setSends(undefined);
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
        {order.deposit?.complete === false ? (
          <DepositPanel desk={desk} />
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
      <FollowBar
        desk={desk}
        onChange={onChange}
        onClose={onClose}
        onSend={may("sendSome") && first ? () => setSends(first.no) : undefined}
      />
      {sends !== undefined && follow ? (
        <SendDialog
          desk={desk}
          follow={follow}
          first={sends}
          onClose={() => {
            setSends(undefined);
            // The button that opened it may be gone with what was sent.
            desk.land();
          }}
        />
      ) : null}
    </>
  );
}

/**
 * What can still be done with the order as a whole. Only one of the buttons is
 * the next step: money that is missing, then a change that waits, then sending.
 */
function FollowBar({
  desk,
  onChange,
  onClose,
  onSend,
}: {
  readonly desk: OrderDesk;
  readonly onChange: () => void;
  readonly onClose: () => void;
  /** Missing: nothing waits that could go. */
  readonly onSend: (() => void) | undefined;
}) {
  const t = useTranslations("SalesOrders");
  const { order, may, hasChange } = desk;
  const record = may("deposit") && order.deposit?.complete === false;
  return (
    <DeskBar desk={desk}>
      {may("closeRest") ? (
        <StepButton desk={desk} name="closeRest" onClick={onClose}>
          {t("close.start")}
        </StepButton>
      ) : null}
      {may("change") ? (
        <StepButton desk={desk} name="change" onClick={onChange}>
          {t("change.start")}
        </StepButton>
      ) : null}
      {hasChange ? (
        <StepButton
          desk={desk}
          name="toChange"
          main={!record}
          onClick={() => desk.open("check")}
        >
          {t("change.toChange")}
        </StepButton>
      ) : null}
      {onSend ? (
        <Button
          type="button"
          variant={record || hasChange ? "outline" : "default"}
          className={LOW}
          onClick={onSend}
        >
          <Truck aria-hidden="true" />
          {t("follow.sendSome")}
        </Button>
      ) : null}
      {record ? (
        <StepButton
          desk={desk}
          name="record"
          main
          onClick={() => desk.setRecording(true)}
        >
          {t("deposit.record")}
        </StepButton>
      ) : null}
    </DeskBar>
  );
}
