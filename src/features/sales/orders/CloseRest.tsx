"use client";

import { useMutation } from "convex/react";
import { Mail, MessageCircle, Printer } from "lucide-react";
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
import { DeskBar } from "../DeskBar";
import { satangText } from "../numbers";
import { Lead, LOW } from "../parts";
import type { SendWay } from "../salesApi";
import {
  orderRefs,
  orderWrites,
  type OrderDetail,
  type OrderOffer,
  type OrderSaved,
  type RestLine,
} from "./orderApi";
import { itemName, useOrderCommand } from "./useOrderCommand";

type Made = "KEEP" | "FREE";
const WAYS: readonly (readonly [SendWay, typeof Printer])[] = [
  ["PRINT", Printer],
  ["LINE", MessageCircle],
  ["EMAIL", Mail],
];

/** Pieces of an item that will not come any more. */
const offOf = ({ toMake, here }: RestLine, made: Made) =>
  toMake + (made === "FREE" ? here : 0);
/** Something can be said about it: pieces to make, or boxes that are here. */
const canClose = ({ toMake, here, noJob }: RestLine) =>
  !noJob && toMake + here > 0;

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
  const { orderId, revision } = order;
  const answer = useQuery_experimental({
    query: orderRefs.rest,
    args: { orderId },
  });
  const rows =
    answer.status === "success" && answer.data.ok ? answer.data.value : null;
  const closeRest = useMutation(orderWrites.closeRest);
  /** Everything that can be closed is, until somebody says not this one. */
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const [made, setMade] = useState<Readonly<Record<number, Made>>>({});
  const [chosenWay, setWay] = useState<SendWay>();
  const way =
    chosenWay ??
    (order.cameBy === "LINE" || order.cameBy === "EMAIL"
      ? order.cameBy
      : "PRINT");

  // An order with only items without a job is closed as a whole.
  const allNoJob = rows !== null && rows.every(({ noJob }) => noJob);
  const madeOf = (line: number): Made => made[line] ?? "KEEP";
  const chosen = (rows ?? []).filter((row) =>
    allNoJob ? true : canClose(row) && !left.has(row.line),
  );
  const takesOff =
    allNoJob || chosen.some((row) => offOf(row, madeOf(row.line)) > 0);
  const lines = chosen.map(({ line, here }) => ({
    line,
    here,
    ...(here > 0 ? { made: madeOf(line) } : {}),
  }));
  const closes = lines.length > 0 && takesOff;
  // Nothing was sent and nothing stays: no order is left to have a total.
  const ends =
    chosen.length === (rows?.length ?? 0) &&
    chosen.every(
      ({ line, here, sent }) =>
        sent === 0 && (here === 0 || madeOf(line) === "FREE"),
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
    void command.run(
      "close",
      [revision, lines, way],
      (requestId) =>
        closeRest({
          requestId,
          orderId,
          expectedRevision: revision,
          lines,
          way,
        }),
      (saved) => {
        discard();
        onClosed(saved, command.complete);
      },
    );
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
          tone={answer.status === "success" ? "muted" : "danger"}
          title={t(
            answer.status === "success" && answer.data.ok
              ? "notRunning"
              : "notRead",
          )}
        />
      </>
    );

  const sums =
    after.status === "success" && after.data.ok ? after.data.value : undefined;
  const number = (pieces: number) => pieces.toLocaleString("en-US");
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
          const picked = canClose(row) && !left.has(line);
          const off = offOf(row, madeOf(line));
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
                {canClose(row) ? (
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
                  value: noJob && key !== "ordered" ? "–" : number(pieces),
                }))}
              />
              {noJob ? (
                <p className="text-xs text-muted">{t("noJob")}</p>
              ) : !canClose(row) ? (
                <p className="text-xs text-muted">{t("nothing")}</p>
              ) : !picked ? null : (
                <>
                  {here > 0 ? (
                    <div className="grid gap-1">
                      <p className="text-sm">
                        {t("madeHere", { pieces: `${number(here)} ${unit}` })}
                      </p>
                      <Segmented
                        fill
                        label={t("madeHere", {
                          pieces: `${number(here)} ${unit}`,
                        })}
                        value={madeOf(line)}
                        onValueChange={(value) => {
                          command.clear();
                          setMade((now) => ({ ...now, [line]: value }));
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
                      ? t("comeOff", { pieces: `${number(off)} ${unit}` })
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
            options={WAYS.map(([value, Icon]) => ({
              value,
              label: (
                <>
                  <Icon aria-hidden="true" />
                  {t(`ways.${value}`)}
                </>
              ),
            }))}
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
