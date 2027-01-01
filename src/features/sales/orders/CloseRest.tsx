"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageHeader } from "@/components/ui/PageHeader";
import { Segmented } from "@/components/ui/Segmented";
import { StatStrip } from "@/components/ui/StatStrip";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery_experimental } from "@/lib/convex/react";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { DeskBar } from "../DeskBar";
import { satangText } from "../numbers";
import { Lead, LOW } from "../parts";
import type { SendWay } from "../salesApi";
import { queryFailed, queryValue } from "../queryAnswer";
import {
  orderRefs,
  orderWrites,
  type OrderDetail,
  type OrderOffer,
  type OrderSaved,
} from "./orderApi";
import {
  canCloseRest,
  closeRestPlan,
  defaultSendWay,
  piecesText,
  restOff,
  type CloseMade,
  type MadeChoices,
} from "./orderModel";
import { SEND_WAY_ICON, SEND_WAYS } from "./OrderPaperDesk";
import { itemName, useOrderAsSeen, useOrderCommand } from "./useOrderCommand";

/** Where a step over the order starts, for a keyboard and a screen reader. */
const focusOnOpen = (node: HTMLElement | null) =>
  node?.focus({ preventScroll: true });

/** The total after closing, and the discount on the whole when it changes. */
function NewSums({
  sums,
  now,
  ends,
}: {
  /** Nothing of the order was sent, and nothing of it stays. */
  readonly ends: boolean;
  /** `null`: closing this would be refused. `undefined`: it was not read. */
  readonly sums: RefValue<typeof orderRefs.moneyAfter> | undefined;
  readonly now: OrderOffer["money"] | undefined;
}) {
  const t = useTranslations("SalesOrders.close");
  if (ends) return <p className="font-semibold">{t("ends")}</p>;
  if (sums === undefined)
    return <p className="text-muted">{t("totalNotRead")}</p>;
  if (sums === null || !now) return null;
  return (
    <div className="tabular-nums" data-testid="order-close-sums">
      <p className="font-semibold">
        {t("newTotal", {
          total: satangText(sums.totalSatang),
          now: satangText(now.totalSatang),
        })}
      </p>
      {sums.offSatang === now.offSatang ? null : (
        <p className="text-muted">
          {t("newDiscount", {
            discount: satangText(sums.offSatang),
            now: satangText(now.offSatang),
          })}
        </p>
      )}
    </div>
  );
}

/**
 * The rest of a running order will not come any more. For each item what is
 * left, what is taken off, and who gets the boxes that are made.
 */
export function CloseRest({
  order,
  onCancel,
  onClosed,
}: {
  /** As it runs. */
  readonly order: OrderDetail;
  readonly onCancel: () => void;
  /** Call `complete` so that nothing of the write holds the page. */
  readonly onClosed: (
    saved: OrderSaved,
    complete: (then: () => void) => void,
  ) => void;
}) {
  const t = useTranslations("SalesOrders.close");
  const app = useTranslations("SalesOrders");
  const { orderId } = order;
  const answer = useQuery_experimental({
    query: orderRefs.rest,
    args: { orderId },
  });
  const rows = queryValue(answer) ?? null;
  const closeRest = useMutation(orderWrites.closeRest);
  /** Everything that can be closed is, until somebody says not this one. */
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const [made, setMade] = useState<MadeChoices>({});
  const [chosenWay, setWay] = useState<SendWay>();
  const way = chosenWay ?? defaultSendWay(order.cameBy);

  const { allNoJob, madeOf, chosen, lines, closes, ends } = closeRestPlan(
    rows,
    left,
    made,
  );
  // What the order comes to then. The server works it out, as it will save it.
  const after = useQuery_experimental({
    query: orderRefs.moneyAfter,
    args: closes ? { orderId, lines } : "skip",
  });
  // A refusal counts the items as they are sent.
  const command = useOrderCommand(
    `${orderId}:close`,
    chosen.map(({ text }) => ({ text })),
  );
  const { seen } = useOrderAsSeen(order, command);
  const discard = () => {
    setLeft(new Set());
    setMade({});
    setWay(undefined);
    command.clear();
  };
  useNavigationDraft({
    dirty:
      left.size > 0 || Object.keys(made).length > 0 || chosenWay !== undefined,
    pending: false,
    discard,
  });

  function close() {
    void command.write(seen, "close", { lines, way }, closeRest, (saved) => {
      discard();
      onClosed(saved, command.complete);
    });
  }

  const header = (
    <PageHeader
      compact
      title={t("title")}
      meta={`${order.customer.name} · ${order.number}`}
      backFallbackHref={ROUTES.orders}
    />
  );
  if (answer.status === "pending")
    return (
      <>
        {header}
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </>
    );
  if (rows === null)
    return (
      <>
        {header}
        <Notice
          tone={queryFailed(answer) ? "danger" : "muted"}
          title={t(queryFailed(answer) ? "notRead" : "notRunning")}
        />
      </>
    );

  const sums = queryValue(after);
  return (
    <>
      {header}
      <div
        ref={focusOnOpen}
        role="group"
        aria-label={t("title")}
        tabIndex={-1}
        className="grid max-w-2xl gap-3"
      >
        {rows.map((row) => {
          const { line, unit, ordered, sent, here, toMake, noJob } = row;
          const name = itemName(row.text);
          const picked = canCloseRest(row) && !left.has(line);
          const off = restOff(row, madeOf(line));
          // More were packed since somebody chose: they choose again.
          const more = made[line] !== undefined && made[line].here !== here;
          return (
            <section
              key={line}
              aria-label={name}
              className="grid gap-2 rounded-lg border border-border p-3"
            >
              <div className="flex min-h-9 items-center justify-between gap-3">
                <h2 className="min-w-0 text-sm font-semibold wrap-anywhere">
                  {name}
                </h2>
                {canCloseRest(row) ? (
                  <AnimatedToggle
                    label={t("pick", { item: name })}
                    checked={picked}
                    onChange={(on) => {
                      command.clear();
                      setLeft((now) => {
                        const next = new Set(now);
                        if (on) next.delete(line);
                        else next.add(line);
                        return next;
                      });
                    }}
                  />
                ) : null}
              </div>
              <StatStrip
                label={name}
                items={(
                  [
                    ["ordered", ordered],
                    ["sent", sent],
                    ["here", here],
                    ["toMake", toMake],
                  ] as const
                ).map(([key, pieces]) => ({
                  id: key,
                  label: t(key),
                  value: noJob && key !== "ordered" ? "–" : piecesText(pieces),
                }))}
              />
              {noJob ? (
                <p className="text-xs text-muted">{t("noJob")}</p>
              ) : !canCloseRest(row) ? (
                <p className="text-xs text-muted">{t("nothing")}</p>
              ) : !picked ? null : (
                <>
                  {here > 0 ? (
                    <div className="grid gap-1">
                      <p
                        className={cn(
                          "text-sm",
                          more && "font-semibold text-warning",
                        )}
                      >
                        {t("madeHere", {
                          pieces: `${piecesText(here)} ${unit}`,
                        })}
                      </p>
                      <Segmented<CloseMade | "">
                        fill
                        label={t("madeHere", {
                          pieces: `${piecesText(here)} ${unit}`,
                        })}
                        value={more ? "" : madeOf(line)}
                        onValueChange={(what) => {
                          if (what === "") return;
                          command.clear();
                          setMade((now) => ({
                            ...now,
                            [line]: { what, here },
                          }));
                        }}
                        options={[
                          { value: "KEEP", label: t("keep") },
                          { value: "FREE", label: t("free") },
                        ]}
                      />
                    </div>
                  ) : null}
                  <p
                    className="text-sm font-semibold tabular-nums"
                    data-testid={`order-close-off-${line}`}
                  >
                    {off > 0
                      ? t("comeOff", { pieces: `${piecesText(off)} ${unit}` })
                      : t("nothingOff")}
                  </p>
                </>
              )}
            </section>
          );
        })}
        <div className="grid gap-1">
          <Lead>{t("way")}</Lead>
          <Segmented
            fill
            label={t("way")}
            value={way}
            onValueChange={(value) => {
              command.clear();
              setWay(value);
            }}
            options={SEND_WAYS.map((value) => {
              const Icon = SEND_WAY_ICON[value];
              return {
                value,
                label: (
                  <>
                    <Icon aria-hidden="true" />
                    {t(`ways.${value}`)}
                  </>
                ),
              };
            })}
          />
          <p className="text-xs text-muted">{t("notByApp")}</p>
        </div>
      </div>
      <DeskBar
        desk={{ command, typing: { problem: null }, conflict: null }}
        above={
          <div className="grid gap-1 text-sm">
            {!closes || after.status === "pending" ? null : (
              <NewSums sums={sums} now={order.offer?.money} ends={ends} />
            )}
            <p className="font-medium text-warning">{t("final")}</p>
          </div>
        }
      >
        <Button
          type="button"
          variant="outline"
          className={LOW}
          disabled={command.busy}
          onClick={() => {
            discard();
            onCancel();
          }}
        >
          {app("cancel")}
        </Button>
        <Button
          type="button"
          variant="destructive"
          className={LOW}
          // Not before the new total is on the page.
          disabled={command.busy || !closes || after.status === "pending"}
          pending={command.doing("close")}
          pendingLabel={app("saving")}
          onClick={close}
        >
          {t(allNoJob ? "closeOrder" : "confirm")}
        </Button>
      </DeskBar>
    </>
  );
}
