"use client";

import { useTranslations } from "next-intl";
import { ErrorNotice } from "@/components/ui/Notice";
import { cn } from "@/lib/utils";
import { OtherPrinters } from "./OtherPrinters";
import type { StationPrint } from "./useStationPrint";

/**
 * Where the sticker is on its way to. A browser never says that paper came
 * out, so it is at most "sent to the printer".
 */
export function StationSaid({
  print,
  onHere,
}: {
  readonly print: StationPrint;
  readonly onHere: () => void;
}) {
  const t = useTranslations("PalletsFloor.bay");
  const { job, stuck } = print;
  return (
    <div className="grid justify-items-center gap-1 text-center">
      <p
        role="status"
        className={cn(
          "text-sm font-medium empty:hidden",
          stuck
            ? "text-danger"
            : job?.state === "sent"
              ? "text-success"
              : "text-text",
        )}
      >
        {job ? t(stuck ? "untaken" : job.state, { bay: job.name }) : null}
      </p>
      {stuck && job ? (
        <>
          <p className="text-xs text-muted">{t("waits")}</p>
          <OtherPrinters
            bays={print.bays}
            not={job.bay}
            disabled={print.busy}
            onBay={print.send}
            onHere={() => print.here(onHere)}
          />
        </>
      ) : null}
      {print.twice ? (
        <p className="text-sm font-medium text-warning">{t("twice")}</p>
      ) : null}
      <ErrorNotice message={print.failed ? t("failed") : null} />
    </div>
  );
}
