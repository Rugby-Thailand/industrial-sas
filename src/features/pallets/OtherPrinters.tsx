"use client";

import { Printer, Smartphone } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { PrintWatch } from "@/lib/convex/stockApi";

/** The way on when one printer cannot: another open bay, or this device. */
export function OtherPrinters({
  bays,
  not,
  disabled,
  onBay,
  onHere,
}: {
  readonly bays: PrintWatch["bays"];
  /** The bay that did not print it. */
  readonly not?: string | undefined;
  readonly disabled: boolean;
  readonly onBay: (bayId: string) => void;
  /** Left out where this device has its own button to print. */
  readonly onHere?: (() => void) | undefined;
}) {
  const t = useTranslations("PalletsFloor.bay");
  return (
    <div className="grid justify-items-center gap-1">
      {bays
        .filter((bay) => bay.open && bay.id !== not)
        .map((bay) => (
          <Button
            key={bay.id}
            variant="outline"
            disabled={disabled}
            onClick={() => onBay(bay.id)}
          >
            <Printer aria-hidden="true" />
            {t("sendTo", { bay: bay.name })}
          </Button>
        ))}
      {onHere ? (
        <Button variant="ghost" disabled={disabled} onClick={onHere}>
          <Smartphone aria-hidden="true" />
          {t("printHere")}
        </Button>
      ) : null}
    </div>
  );
}
