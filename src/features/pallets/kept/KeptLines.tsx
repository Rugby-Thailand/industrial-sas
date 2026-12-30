"use client";

import { Check, MapPin, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useLayoutEffect, useRef } from "react";
import { useIsOldScan } from "@/components/system/keptScans";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { Button } from "@/components/ui/button";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { play } from "@/lib/browser/motion";
import { newTruck, type KeptScan } from "@/lib/browser/scanOutbox";
import { cn } from "@/lib/utils";
import { useMoment } from "../useMoment";
import { LEAVES_MS, useJustSent } from "./justSent";
import { NO_ANSWER, NUMBER_LOST, numbers, SOME_STAYED } from "./memory";
import { useKeptTexts } from "./useKeptTexts";
import type { Outbox } from "./useOutbox";

/** This truck takes no more, so its pallets can only go on another one. */
const NEEDS_TRUCK = ["TRUCK_HAS_LEFT", "LOAD_NOT_FOUND", "TRUCK_IS_FULL"];

const isOf = (loading: boolean) => (scan: KeptScan) =>
  (scan.kind === "put") === loading;

/** Says for a moment that nothing of this page waits on the phone any more. */
export function AllSent({
  outbox,
  loading,
}: Pick<Parameters<typeof KeptLines>[0], "outbox" | "loading">) {
  const t = useTranslations("PalletsFloor.kept");
  const sent = useJustSent().filter(({ scan }) => isOf(loading)(scan));
  if (
    !sent.length ||
    sent.some(({ leaves }) => leaves) ||
    outbox.all.some(isOf(loading))
  )
    return null;
  return (
    <p
      role="status"
      className="scan-result flex items-center gap-2 text-sm font-semibold text-success"
    >
      <Check aria-hidden="true" className="size-4.5" strokeWidth={3} />
      {t("allSent")}
    </p>
  );
}

/**
 * The scans of a page that wait on this phone, each with its time. One that
 * did not go says why, and what can be done with it.
 */
export function KeptLines({
  outbox,
  loading,
  onAnswer,
  onNewTruck,
  here: own,
  told,
  saysAllSent = true,
}: {
  readonly outbox: Outbox;
  /** Of the loading page. The other ones are of the storing page. */
  readonly loading: boolean;
  /** Opens the question that the page has for it. */
  readonly onAnswer?: ((scan: KeptScan) => void) | undefined;
  /** These pallets go on a new truck, and not on this one any more. */
  readonly onNewTruck?: ((truckId: string | undefined) => void) | undefined;
  /** The scan that the page is about: it says itself why that did not go. */
  readonly here?: string | undefined;
  /** The one that the page asks about right now, with all that can be done. */
  readonly told?: string | undefined;
  /** Not where the page says it itself, nearer to the thumb. */
  readonly saysAllSent?: boolean;
}) {
  const t = useTranslations("PalletsFloor.kept");
  const id = useId();
  const isOld = useIsOldScan();
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const moment = useMoment(today ?? "");
  const { palletOf, spotOf, whyNot } = useKeptTexts();
  const { all, scans, noSignal } = outbox;
  const isHere = isOf(loading);
  const lines = all.filter(isHere);
  const leaving = useJustSent().filter(
    ({ scan, leaves }) =>
      leaves && isHere(scan) && !lines.some(({ id }) => id === scan.id),
  );
  const list = useRef<HTMLUListElement>(null);
  // The ones behind it move up by one place while it leaves.
  const left = leaving.at(-1)?.scan.id;
  useLayoutEffect(() => {
    const gone = left && list.current?.querySelector(".queue-sent");
    if (!gone) return;
    const { height } = gone.getBoundingClientRect();
    for (const line of list.current!.querySelectorAll(".queue-line"))
      play(
        line,
        [{ transform: `translateY(${height}px)` }, { transform: "none" }],
        { duration: LEAVES_MS },
      );
  }, [left]);
  const others = outbox.others ? (
    <p className="text-sm text-muted">{t("others")}</p>
  ) : null;
  if (!lines.length && !leaving.length)
    return (
      <>
        {saysAllSent ? <AllSent outbox={outbox} loading={loading} /> : null}
        {others}
      </>
    );
  const Kind = loading ? Truck : MapPin;
  return (
    <section aria-labelledby={id} className="grid gap-1">
      <h2 id={id} className="text-sm font-medium text-muted">
        {t("title")}
      </h2>
      <div aria-hidden="true" className="flex gap-1 overflow-hidden">
        {lines.slice(0, 16).map((scan) => (
          <span
            key={scan.id}
            className={cn(
              "h-1.5 max-w-6 flex-1 rounded-full",
              scan.stopped || isOld(scan) ? "bg-warning" : "bg-link",
            )}
          />
        ))}
      </div>
      <ul ref={list} className="relative divide-y divide-border">
        {leaving.map(({ scan }) => (
          <li
            key={scan.id}
            aria-hidden="true"
            className={cn(
              "queue-sent z-10 flex min-h-13 items-center gap-3 rounded-md border border-border bg-surface px-2",
              // The others already stand where they go.
              lines.length && "absolute inset-x-0 top-0",
            )}
          >
            <Kind className="size-5 shrink-0 text-success" />
            <span className="min-w-0 flex-1 font-semibold wrap-anywhere tabular-nums">
              {palletOf(scan)}
              {loading ? null : ` → ${spotOf(scan)}`}
            </span>
            <Check className="size-5 shrink-0 text-success" strokeWidth={3} />
          </li>
        ))}
        {lines.map((scan, index) => {
          const old = isOld(scan);
          const why =
            scan.id === own || scan.id === told ? undefined : whyNot(scan);
          const code = scan.stopped ?? "";
          const known = scans.includes(scan);
          return (
            <li key={scan.id} className="queue-line py-2">
              <span
                aria-hidden="true"
                className="float-left mr-2 text-sm font-semibold text-muted tabular-nums"
              >
                {index + 1}
              </span>
              <div className="flex items-start gap-3">
                <Kind
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 size-5 shrink-0",
                    old ? "text-danger" : "text-muted",
                  )}
                />
                <div className="min-w-0 flex-1 wrap-anywhere">
                  <p className="leading-5 font-semibold tabular-nums">
                    {palletOf(scan)}
                    {loading ? null : ` → ${spotOf(scan)}`}
                  </p>
                  <p
                    className={cn(
                      "text-sm tabular-nums",
                      old ? "text-danger" : "text-muted",
                    )}
                  >
                    {moment(scan.at)}
                    {known ? null : ` · ${t("otherWarehouse")}`}
                  </p>
                </div>
                <span
                  className={cn(
                    "shrink-0 text-sm",
                    old
                      ? "font-semibold text-danger"
                      : scan.stopped
                        ? "font-semibold text-warning"
                        : "text-muted",
                  )}
                >
                  {t(old ? "old" : scan.stopped ? "asks" : "waits")}
                </span>
              </div>
              {why ? <p className="mt-1 pl-8 text-sm">{why}</p> : null}
              {(old || scan.stopped) && scan.id !== told ? (
                <div className="mt-1 flex flex-wrap gap-2 pl-8">
                  {old ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={noSignal}
                      onClick={() => outbox.again(scan)}
                    >
                      {t("sendNow")}
                    </Button>
                  ) : loading && NEEDS_TRUCK.includes(code) ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        // All that wait for the truck that is gone.
                        const shipmentId = newTruck();
                        for (const one of lines)
                          if (
                            one.content.shipmentId === scan.content.shipmentId
                          )
                            outbox.instead(
                              one,
                              { content: { ...one.content, shipmentId } },
                              numbers.get(one.id),
                            );
                        onNewTruck?.(scan.content.shipmentId);
                      }}
                    >
                      {t("newTruck")}
                    </Button>
                  ) : onAnswer &&
                    known &&
                    scan.id !== own &&
                    (loading || scan.content.palletIds) &&
                    ![NUMBER_LOST, NO_ANSWER, SOME_STAYED].includes(code) ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onAnswer(scan)}
                    >
                      {t("answer")}
                    </Button>
                  ) : code === NUMBER_LOST ? null : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={noSignal}
                      onClick={() => outbox.again(scan)}
                    >
                      {t("again")}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => outbox.drop(scan)}
                  >
                    {t("throwAway")}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {others}
      {noSignal ? (
        <p className="text-sm text-muted">
          {t("keepOpen", { count: lines.length })}
        </p>
      ) : null}
    </section>
  );
}
