"use client";

import { OctagonX } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Sign } from "@/components/signs/Sign";
import { Spinner } from "@/components/ui/spinner";
import { useStockTexts } from "@/features/storageKit";
import type { LoadPage, LoadPallet } from "@/lib/convex/stockApi";
import type { NextSign } from "../../../convex/model/stock/nextSigns";
import { CANCELLED_BLOCK } from "../../../convex/model/stock/reasons";
import { CustomerSign } from "./CustomerSign";
import { NextMark } from "./NextSign";
import { MoreJobs } from "./SharedPallet";

/** The second of two quick taps must not answer what the first one asked. */
export const SEEN_MS = 400;

/** What the pallet looks like, so that it is found among all on the truck. */
export type Stopped = Pick<LoadPage["stopped"][number], "code" | "reason"> & {
  readonly customer?: LoadPage["stopped"][number]["customer"] | undefined;
  readonly product?: LoadPallet["product"] | undefined;
  readonly no?: number | null | undefined;
  /** So many other jobs share it. */
  readonly more?: number | undefined;
  /** Not finished: the machine it still goes to. */
  readonly next?: NextSign | null | undefined;
};

/**
 * Nothing goes on until this pallet is off: all of the screen is red, so that
 * somebody sees it from where they stand.
 */
export function Stop({
  pallet: { code, reason, customer, product, no = null, more = 0, next },
  ready = true,
  busy = false,
  problem,
  title,
  by,
  action,
  also,
  onPutBack,
}: {
  readonly pallet: Stopped;
  /** Not yet for a tap that was meant for what was here before. */
  readonly ready?: boolean;
  readonly busy?: boolean;
  /** Why the last try to take it off did not work. */
  readonly problem?: string | undefined;
  /** What stands there in large letters, when it is not on hold. */
  readonly title?: string | undefined;
  /** Who stopped it, and when, where that is known. */
  readonly by?: string | undefined;
  /** The button's words where it does not take the pallet off. */
  readonly action?: string | undefined;
  /** A second way on, under the button. */
  readonly also?: ReactNode;
  /** Left out for somebody who may not load. */
  readonly onPutBack?: ((at: number) => void) | undefined;
}) {
  const t = useTranslations("PalletsFloor.load");
  const { reasonText } = useStockTexts();
  const box = useRef<HTMLDivElement>(null);
  // Read out as it comes. A scanner's Enter must not tap the button.
  useEffect(() => box.current?.focus(), []);
  // It comes unannounced, under a finger that was on its way to the list.
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSeen(true), SEEN_MS);
    return () => clearTimeout(timer);
  }, []);
  const facts = [
    ...(product ? [product.name] : []),
    ...(no === null ? [] : [t("no", { no })]),
  ].join(" · ");
  return (
    <div
      ref={box}
      role="alert"
      tabIndex={-1}
      className="grid min-h-[min(34rem,70dvh)] content-center justify-items-center gap-2 rounded-xl bg-sign-16 px-6 py-8 text-center text-sign-16-contrast outline-none"
    >
      {next ? (
        <span className="rounded-full bg-sign-16-contrast p-3">
          <NextMark next={next} size={72} />
        </span>
      ) : reason === CANCELLED_BLOCK ? (
        <Sign
          kind="cancelled"
          size={72}
          decorative
          className="rounded-full ring-3 ring-sign-16-contrast"
        />
      ) : (
        <OctagonX aria-hidden="true" className="size-18" />
      )}
      <p className="text-3xl leading-tight font-bold">
        {title ?? t(next ? "unfinished.title" : "stop.title")}
      </p>
      {next ? (
        <p className="text-lg wrap-anywhere">
          {t(`unfinished.ask.${next}`, { pallet: code })}
        </p>
      ) : null}
      {reason ? (
        <p className="text-lg wrap-anywhere">{reasonText(reason)}</p>
      ) : null}
      <div className="my-2 grid justify-items-center gap-1">
        {customer ? (
          <p className="flex items-center gap-2 text-xl font-semibold">
            <CustomerSign
              customer={customer}
              size={36}
              className="rounded-full ring-2 ring-sign-16-contrast"
            />
            <span className="wrap-anywhere">{customer.name}</span>
          </p>
        ) : null}
        <p className="text-xl font-semibold tabular-nums">{code}</p>
        {facts ? (
          <p className="wrap-anywhere">
            {facts}
            <MoreJobs count={more} />
          </p>
        ) : null}
      </div>
      {by ? <p className="text-sm tabular-nums">{by}</p> : null}
      {next || title ? null : <p className="text-sm">{t("stop.who")}</p>}
      {problem ? <p className="mt-2 font-semibold">{problem}</p> : null}
      {onPutBack ? (
        <button
          type="button"
          disabled={!ready || !seen || busy}
          onClick={(event) => onPutBack(event.timeStamp)}
          className="mt-4 inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-lg bg-sign-16-contrast px-7 text-base font-semibold text-sign-16 focus-ring"
        >
          {busy ? <Spinner aria-hidden="true" /> : null}
          {action ?? t("stop.putBack")}
        </button>
      ) : null}
      {also}
    </div>
  );
}
