"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/Segmented";
import { cn } from "@/lib/utils";
import { AskBox, StepButton } from "../DeskBar";
import { quantityText } from "../numbers";
import { Lead, LOW } from "../parts";
import { Agreed } from "./Agreed";
import { ChangeWork } from "./ChangeWork";
import {
  ConfirmBar,
  depositCleared,
  useOrderStarting,
  workUnseen,
  type OrderStarting,
} from "./ConfirmBar";
import { DepositPanel } from "./Deposit";
import { orderWrites } from "./orderApi";
import { OrderPaperDesk } from "./OrderPaperDesk";
import { useBaht } from "./useAnswerWords";
import type { OrderDesk } from "./useOrderDesk";

/** What we keep otherwise than they wrote it, in words. */
function Differs({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.confirm");
  const { baht } = useBaht();
  const { order, item, format } = desk;
  const { prices = [], days } = order.differs;
  // While a deposit is still to come the jobs wait for it, not only for the
  // yes. A change has its jobs already, so it says that they change.
  const { depositFirst: money } = order;
  const when = desk.changing
    ? money
      ? ({ same: "sameOnChangeMoney", waits: "waitsOnChangeMoney" } as const)
      : ({ same: "sameOnChange", waits: "waitsOnChange" } as const)
    : money
      ? ({ same: "sameWithDeposit", waits: "waitsForDeposit" } as const)
      : ({ same: "sameAsTheirs", waits: "waitsForYes" } as const);
  if (prices.length + days.length === 0)
    return order.status === "CHECK" ? (
      <p className="text-sm text-muted">{t(when.same)}</p>
    ) : null;
  return (
    <section
      aria-label={t("differs")}
      data-testid="order-differs"
      className="grid gap-1.5 rounded-lg border border-l-[3px] border-badge-warning/70 border-l-badge-warning bg-surface p-3 text-sm"
    >
      <h2 className="font-semibold">{t("differs")}</h2>
      <ul className="grid gap-1">
        {prices.map(({ line, theirSatang, ourSatang }) => (
          <li key={`price-${line}`} className="wrap-anywhere">
            {t("price", { item: item(line) })}{" "}
            <b className="tabular-nums">{baht(ourSatang)}</b>
            {", "}
            <span className="text-muted">
              {t("theyWrote", { value: baht(theirSatang) })}
            </span>
          </li>
        ))}
        {days.map(({ line: no, delivery, theirs, ours }) => {
          const line = order.lines.find((one) => one.no === no);
          const part = line?.deliveries.find((one) => one.no === delivery);
          return (
            <li key={`day-${delivery}`} className="wrap-anywhere">
              {t("day", {
                item: item(no),
                quantity: part
                  ? `${quantityText(part.quantity)} ${line?.unit ?? ""}`
                  : "",
              })}{" "}
              <b>{format.weekday(ours)}</b>
              {", "}
              <span className="text-muted">
                {t("theyWrote", { value: format.weekday(theirs) })}
              </span>
            </li>
          );
        })}
      </ul>
      {order.status === "CHECK" ? (
        <p className="text-xs text-muted">{t(when.waits)}</p>
      ) : null}
    </section>
  );
}

/** Only an order that goes in more than one part has this choice. */
function PaysChoice({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.pays");
  const { order, may, pays, setPays, command } = desk;
  if (may("confirm") && pays)
    return (
      <div className="grid gap-1">
        <Lead>{t("title")}</Lead>
        <Segmented
          fill
          label={t("title")}
          value={pays}
          disabled={command.busy}
          options={[
            { value: "EACH", label: t("EACH") },
            { value: "ORDER", label: t("ORDER") },
          ]}
          onValueChange={setPays}
        />
      </div>
    );
  const chosen = order.offer?.pays;
  return chosen ? (
    <p className="text-sm text-muted">{t(`chosen.${chosen}`)}</p>
  ) : null;
}

/** The two quiet ways on while the work waits for their yes. */
function TheirWord({
  desk,
  starting,
}: {
  readonly desk: OrderDesk;
  readonly starting: OrderStarting;
}) {
  const t = useTranslations("SalesOrders.confirm");
  const app = useTranslations("SalesOrders");
  const { order, may, write, command } = desk;
  const { versionNo } = order;
  const deposit = order.status === "DEPOSIT";
  // After a yes to a start with less, the bar has the button.
  const inBar = deposit && depositCleared(order);
  // Going on only leads to the deposit, which the work waits for anyway.
  const first = order.depositFirst === true;
  const id = useId();
  const refuse = useMutation(orderWrites.refuse);
  const [no, setNo] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <div className="grid gap-3">
      {no ? (
        <div className="grid gap-1.5">
          <Lead>{t("saidNoWhat")}</Lead>
          <AskBox
            id={`${id}-no`}
            label={t("theirWords")}
            value={message}
            onChange={setMessage}
            optional
            send={t("openAgain")}
            pending={command.doing("refuse")}
            disabled={command.busy}
            cancel={app("cancel")}
            onCancel={() => setNo(false)}
            onSend={() =>
              void write(
                "refuse",
                {
                  versionNo,
                  ...(message.trim() ? { message } : {}),
                },
                refuse,
                () => {
                  desk.open("check");
                  desk.land();
                },
              )
            }
          />
        </div>
      ) : (
        <div>
          <StepButton
            desk={desk}
            name="refuse-open"
            onClick={() => setNo(true)}
          >
            {t("saidNo")}
          </StepButton>
        </div>
      )}
      {may("startAnyway") && !order.deposit?.complete && !inBar ? (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(LOW, "-ml-2")}
            disabled={command.busy || workUnseen(desk)}
            pending={command.doing("startAnyway")}
            pendingLabel={app("saving")}
            onClick={() => starting.go({ kind: "startAnyway" })}
          >
            {t(deposit ? "startWithout" : first ? "goOnAnyway" : "startAnyway")}
          </Button>
          <p className="text-xs text-muted">
            {t(
              deposit
                ? "startWithoutMeans"
                : first
                  ? desk.changing
                    ? "goOnChangeMeans"
                    : "goOnMeans"
                  : "startAnywayMeans",
            )}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** What goes to the customer, and what they say to it. */
export function ConfirmTab({
  desk,
  onPrint,
}: {
  readonly desk: OrderDesk;
  readonly onPrint: () => void;
}) {
  const { order, may } = desk;
  const starting = useOrderStarting(desk, onPrint);
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(22rem,27rem)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-3">
          <Differs desk={desk} />
          {desk.changing ? <ChangeWork desk={desk} /> : null}
          <DepositPanel desk={desk} />
          {may("refuse") || may("startAnyway") ? (
            <TheirWord desk={desk} starting={starting} />
          ) : null}
          <Agreed desk={desk} />
          <PaysChoice desk={desk} />
        </div>
        <OrderPaperDesk desk={desk} className="xl:sticky xl:top-0" />
      </div>
      <ConfirmBar key={order.status} desk={desk} starting={starting} />
    </>
  );
}
