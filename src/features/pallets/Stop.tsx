"use client";

import { OctagonX } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { Sign } from "@/components/signs/Sign";
import { Spinner } from "@/components/ui/spinner";
import { useStockTexts } from "@/features/storageKit";
import { CANCELLED_BLOCK } from "../../../convex/model/stock/reasons";

/**
 * Nothing goes on until this pallet is off: all of the screen is red, so that
 * somebody sees it from where they stand.
 */
export function Stop({
  pallet,
  reason,
  ready = true,
  busy = false,
  problem,
  by,
  onPutBack,
}: {
  readonly pallet: string;
  readonly reason: string;
  /** Not yet for a tap that was meant for what was here before. */
  readonly ready?: boolean;
  readonly busy?: boolean;
  /** Why the last try to take it off did not work. */
  readonly problem?: string | undefined;
  /** Who stopped it, and when, where that is known. */
  readonly by?: string | undefined;
  readonly onPutBack: (at: number) => void;
}) {
  const t = useTranslations("PalletsFloor.load");
  const { reasonText } = useStockTexts();
  const box = useRef<HTMLDivElement>(null);
  // Read out as it comes. A scanner's Enter must not tap the button.
  useEffect(() => box.current?.focus(), []);
  return (
    <div
      ref={box}
      role="alert"
      tabIndex={-1}
      className="grid min-h-[min(34rem,70dvh)] content-center justify-items-center gap-2 rounded-xl bg-sign-16 px-6 py-8 text-center text-sign-16-contrast outline-none"
    >
      {reason === CANCELLED_BLOCK ? (
        <Sign
          kind="cancelled"
          size={72}
          decorative
          className="rounded-full ring-3 ring-sign-16-contrast"
        />
      ) : (
        <OctagonX aria-hidden="true" className="size-18" />
      )}
      <p className="text-3xl leading-tight font-bold">{t("stop.title")}</p>
      <p className="text-xl font-semibold tabular-nums">{pallet}</p>
      {reason ? (
        <p className="text-lg wrap-anywhere">{reasonText(reason)}</p>
      ) : null}
      {by ? <p className="text-sm tabular-nums">{by}</p> : null}
      <p className="text-sm">{t("stop.who")}</p>
      {problem ? <p className="mt-2 font-semibold">{problem}</p> : null}
      <button
        type="button"
        disabled={!ready || busy}
        onClick={(event) => onPutBack(event.timeStamp)}
        className="mt-4 inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-lg bg-sign-16-contrast px-7 text-base font-semibold text-sign-16 focus-ring"
      >
        {busy ? <Spinner aria-hidden="true" /> : null}
        {t("stop.putBack")}
      </button>
    </div>
  );
}
