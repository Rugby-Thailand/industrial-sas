"use client";

import { Hourglass, OctagonX } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { StockFailure } from "@/features/storageKit";
import type { LoadPage } from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import { CustomerSign } from "./CustomerSign";
import { SEEN_MS } from "./Stop";

/** What the plan says no to while somebody stands there with the pallet. */
const CODES = ["NOT_THIS_TRUCK", "JOB_IS_ON", "TOO_EARLY"] as const;
export type PlanRefusal = (typeof CODES)[number];
export const isPlanRefusal = (code: string): code is PlanRefusal =>
  CODES.some((one) => one === code);

/**
 * All of the screen, so that somebody sees it from where they stand: red for a
 * pallet that is not of this truck, yellow for one that goes in later.
 */
export function PlanStop({
  code,
  values,
  plan,
  ready,
  onPutBack,
  onAnyway,
}: {
  readonly code: PlanRefusal;
  readonly values: NonNullable<StockFailure["values"]>;
  readonly plan: LoadPage["plan"];
  /** Not yet for a tap that was meant for what was here before. */
  readonly ready: boolean;
  readonly onPutBack: () => void;
  readonly onAnyway: () => void;
}) {
  const t = useTranslations("PalletsFloor.plan");
  const tLoad = useTranslations("PalletsFloor.load");
  const box = useRef<HTMLDivElement>(null);
  // Read out as it comes. A scanner's Enter must not tap a button.
  useEffect(() => box.current?.focus(), []);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSeen(true), SEEN_MS);
    return () => clearTimeout(timer);
  }, []);
  const early = code === "TOO_EARLY";
  const text = (key: string) => String(values[key] ?? "");
  const number = (key: string) => Number(values[key] ?? 0);
  const pallet = text("pallet");
  /** Whose it is, or whose goes in first. */
  const other = plan?.stops.find(
    ({ customer }) => customer.id === values[early ? "otherId" : "customerId"],
  )?.customer;
  const Icon = early ? Hourglass : OctagonX;
  const button =
    "inline-flex min-h-12 cursor-pointer items-center rounded-lg px-7 text-base font-semibold focus-ring";
  return (
    <div
      ref={box}
      role="alert"
      tabIndex={-1}
      className={cn(
        "grid min-h-[min(34rem,70dvh)] content-center justify-items-center gap-2 rounded-xl px-6 py-8 text-center outline-none",
        early
          ? "bg-sign-6 text-sign-6-contrast"
          : "bg-sign-16 text-sign-16-contrast",
      )}
    >
      <Icon aria-hidden="true" className="size-18" />
      <p className="text-3xl leading-tight font-bold">
        {t(early ? "early" : code === "JOB_IS_ON" ? "enough" : "wrong")}
      </p>
      <p className="text-lg wrap-anywhere">
        {early
          ? t("earlyFor", {
              ...{ pallet, stop: number("stop") },
              pallets: number("pallets"),
            })
          : code === "JOB_IS_ON"
            ? t("enoughOf", { job: text("job"), count: number("pallets") })
            : text("customer")
              ? t("wrongFor", { pallet, customer: text("customer") })
              : t("wrongOne", { pallet })}
      </p>
      <p className="my-2 flex items-center gap-2 text-xl font-semibold empty:hidden">
        {other ? <CustomerSign customer={other} size={36} /> : null}
        {early ? (
          <span className="wrap-anywhere">
            {t("earlyNext", { customer: text("other") })}
          </span>
        ) : null}
      </p>
      <button
        type="button"
        disabled={!ready || !seen}
        onClick={onPutBack}
        className={cn(
          button,
          "mt-4",
          early
            ? "bg-sign-6-contrast text-sign-6"
            : "bg-sign-16-contrast text-sign-16",
        )}
      >
        {early ? t("aside") : tLoad("stop.putBack")}
      </button>
      {early && !number("must") ? (
        <button
          type="button"
          disabled={!ready || !seen}
          onClick={onAnyway}
          className={cn(button, "underline underline-offset-4")}
        >
          {t("anyway")}
        </button>
      ) : null}
    </div>
  );
}
