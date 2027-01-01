"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ORDER_LIMITS as LIMITS } from "../../../../convex/model/sales/orders";
import { DeskBar, StepButton } from "../DeskBar";
import { satangText } from "../numbers";
import { BarFigure, LOW, LOW_FIELD, Named, SplitButton } from "../parts";
import type { SendWay } from "../salesApi";
import { orderWrites, type OrderDetail, type OrderSaved } from "./orderApi";
import { defaultSendWay } from "./orderModel";
import { SEND_WAY_ICON, SEND_WAYS } from "./OrderPaperDesk";
import type { OrderDesk } from "./useOrderDesk";

type Step =
  | { readonly kind: "confirm"; readonly way: SendWay }
  | { readonly kind: "agree" }
  | { readonly kind: "startAnyway" };

/** A change is not applied before what it does to the jobs is on the page. */
export const workUnseen = ({ changing, work }: OrderDesk) =>
  changing && (!work.plan || work.plan.refused !== undefined);

/** All of the deposit came, or an approver said yes to a start with less. */
export const depositCleared = ({ deposit }: OrderDetail) =>
  deposit !== undefined &&
  (deposit.complete || deposit.ask?.answer?.yes === true);

/**
 * The three taps that start the work. When stock is less than was chosen, the
 * same step can be tried again with the missing ones made new; only a person
 * says so.
 */
export function useOrderStarting(desk: OrderDesk, onPrint: () => void) {
  const { order, write, command, pays } = desk;
  const { answers, versionNo } = order;
  const confirm = useMutation(orderWrites.confirm);
  const agree = useMutation(orderWrites.agree);
  const startAnyway = useMutation(orderWrites.startAnyway);
  /** Who at the customer said yes. */
  const [name, setName] = useState("");
  const [tried, setTried] = useState<Step>();

  function go(step: Step, again = false) {
    setTried(step);
    // Said for this try, or for a change whose jobs are shown with it.
    const makeMissing = again || desk.makesMissing;
    const missing = makeMissing ? ({ makeMissing } as const) : {};
    /** What somebody changed by hand, as the page of a change shows it. */
    const { seen } = desk.work;
    /** What waits for money, or a change not through yet, stays on this page. */
    const done = ({ status, changing }: OrderSaved) => {
      if ((changing ?? status) === "DEPOSIT") desk.land();
      else if (!desk.changing) desk.open("follow");
      else if (status === "RUNNING" && changing === undefined)
        desk.open("follow", "CHANGED");
      else desk.land();
    };
    switch (step.kind) {
      case "confirm": {
        const { way } = step;
        return void write(
          "confirm",
          {
            expectedAnswers: answers,
            way,
            ...(pays ? { pays } : {}),
            ...missing,
            ...seen,
          },
          confirm,
          (saved) => {
            if (way === "PRINT") onPrint();
            if (saved.status === "RUNNING") done(saved);
          },
        );
      }
      case "agree":
        return void write(
          "agree",
          {
            versionNo,
            ...(name.trim() ? { name } : {}),
            ...missing,
            ...seen,
          },
          agree,
          done,
        );
      case "startAnyway":
        return void write(
          "startAnyway",
          { ...missing, ...seen },
          startAnyway,
          done,
        );
    }
  }
  // The jobs of a change say it before the tap, not after a refusal.
  const short = !desk.changing && command.failure?.code === "STOCK_IS_LESS";
  return {
    go,
    name,
    setName,
    /** The step that was refused for stock, tried with the missing ones new. */
    makeMissing: short && tried ? () => go(tried, true) : undefined,
  };
}
export type OrderStarting = ReturnType<typeof useOrderStarting>;

export function ConfirmBar({
  desk,
  starting,
}: {
  readonly desk: OrderDesk;
  readonly starting: OrderStarting;
}) {
  const t = useTranslations("SalesOrders.confirm");
  const app = useTranslations("SalesOrders");
  const { order, may, command, openOnes, conflict } = desk;
  const { cameBy, deposit } = order;
  const id = useId();
  const total = order.offer?.money.totalSatang;
  const figure = total ? (
    <BarFigure value={satangText(total)} label={app("check.withTax")} />
  ) : undefined;
  const { makeMissing } = starting;

  // Stock went down: the only step on is to make them, or to change the order.
  if (makeMissing)
    return (
      <DeskBar desk={desk} figure={figure}>
        {may("save") ? (
          <StepButton
            desk={desk}
            name="toDeliveries"
            onClick={() => desk.open("deliveries")}
          >
            {t("changeDeliveries")}
          </StepButton>
        ) : null}
        <Button
          type="button"
          className={LOW}
          disabled={command.busy || conflict !== null}
          pending={command.busy}
          pendingLabel={app("saving")}
          onClick={makeMissing}
        >
          {t("makeMissing")}
        </Button>
      </DeskBar>
    );
  // Less stock than a change takes: say to make them, then look at the jobs.
  if (desk.changing && desk.work.plan?.refused?.code === "STOCK_IS_LESS")
    return (
      <DeskBar desk={desk} figure={figure}>
        {may("save") ? (
          <StepButton
            desk={desk}
            name="toDeliveries"
            onClick={() => desk.open("deliveries")}
          >
            {t("changeDeliveries")}
          </StepButton>
        ) : null}
        {desk.makesMissing ? null : (
          <StepButton
            desk={desk}
            name="makeMissing"
            main
            onClick={desk.makeMissing}
          >
            {t("makeMissing")}
          </StepButton>
        )}
      </DeskBar>
    );
  // The band says with whom it is.
  if (may("confirm") && desk.hidden.length > 0)
    return <DeskBar desk={desk} figure={figure} />;
  if (may("confirm")) {
    const ready = openOnes.length === 0;
    // The way it came in, unless there is only a paper or a call.
    const first = defaultSendWay(cameBy);
    const Icon = SEND_WAY_ICON[first];
    const send = (way: SendWay) => starting.go({ kind: "confirm", way });
    return ready ? (
      <DeskBar
        desk={desk}
        figure={figure}
        note={desk.draft.dirty ? t("saveFirst") : t("notByApp")}
      >
        <SplitButton
          others={SEND_WAYS.filter((way) => way !== first).map((way) => ({
            id: way,
            label: t(`ways.${way}`),
            icon: SEND_WAY_ICON[way],
            onSelect: () => send(way),
          }))}
          othersLabel={t("otherWay")}
          disabled={
            command.busy ||
            conflict !== null ||
            desk.draft.dirty ||
            workUnseen(desk)
          }
          pending={command.doing("confirm")}
          pendingLabel={app("saving")}
          onClick={() => send(first)}
        >
          <Icon aria-hidden="true" />
          {t(`ways.${first}`)}
        </SplitButton>
      </DeskBar>
    ) : (
      <DeskBar desk={desk} figure={figure}>
        <StepButton
          desk={desk}
          name="toCheck"
          main
          onClick={() => desk.open("check")}
        >
          {t("toCheck", { count: openOnes.length })}
        </StepButton>
      </DeskBar>
    );
  }
  const whoAgreed = (
    <Named id={`${id}-name`} label={t("whoAgreed")} className="w-36">
      <Input
        id={`${id}-name`}
        autoComplete="off"
        maxLength={LIMITS.short}
        className={LOW_FIELD}
        value={starting.name}
        onChange={(event) => starting.setName(event.target.value)}
      />
    </Named>
  );
  // The work waits for money: it is written down here, or started when all came
  // or an approver said yes to less. Their yes may still be missing too.
  if (order.status === "DEPOSIT" && deposit) {
    const record = may("deposit") && !deposit.complete;
    const start = may("startAnyway") && depositCleared(order);
    if (record || start)
      return (
        <DeskBar desk={desk} figure={may("agree") ? whoAgreed : figure}>
          {may("agree") ? (
            <StepButton
              desk={desk}
              name="agree"
              onClick={() => starting.go({ kind: "agree" })}
            >
              {t("agreed")}
            </StepButton>
          ) : null}
          {record ? (
            <StepButton
              desk={desk}
              name="record"
              main={!start}
              onClick={() => desk.setRecording(true)}
            >
              {app("deposit.record")}
            </StepButton>
          ) : null}
          {start ? (
            <StepButton
              desk={desk}
              name="startAnyway"
              main
              off={workUnseen(desk)}
              onClick={() => starting.go({ kind: "startAnyway" })}
            >
              {t("startNow")}
            </StepButton>
          ) : null}
        </DeskBar>
      );
  }
  if (!may("agree")) return <DeskBar desk={desk} />;
  return (
    <DeskBar desk={desk} figure={whoAgreed}>
      <StepButton
        desk={desk}
        name="agree"
        main
        off={workUnseen(desk)}
        onClick={() => starting.go({ kind: "agree" })}
      >
        {t("agreed")}
      </StepButton>
    </DeskBar>
  );
}
