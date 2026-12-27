"use client";

import { Minus, Plus } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { IconButton } from "@/components/ui/IconButton";
import { WAIT_PLACES } from "../../../../convex/model/stock/fetch";

/** How many pallets the waiting area takes, one more or one fewer. */
export function WaitPlaces({
  places,
  disabled,
  onChange,
}: {
  readonly places: number;
  readonly disabled: boolean;
  readonly onChange: (places: number) => void;
}) {
  const t = useTranslations("PalletsOffice.steps.places");
  const format = useFormatter();
  return (
    <div
      role="group"
      aria-label={t("title")}
      className="flex min-h-11 items-center justify-between gap-3 border-b border-border"
    >
      <span className="text-sm leading-5 font-semibold">{t("title")}</span>
      <span className="flex items-center gap-2">
        <IconButton
          label={t("fewer")}
          disabled={disabled || places <= WAIT_PLACES.min}
          onClick={() => onChange(places - 1)}
        >
          <Minus aria-hidden="true" />
        </IconButton>
        <output className="w-8 text-center text-base font-semibold tabular-nums">
          {format.number(places)}
        </output>
        <IconButton
          label={t("more")}
          disabled={disabled || places >= WAIT_PLACES.max}
          onClick={() => onChange(places + 1)}
        >
          <Plus aria-hidden="true" />
        </IconButton>
      </span>
    </div>
  );
}
