"use client";

import { QrCode as QrIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice } from "@/components/ui/Notice";
import { QrCode } from "@/components/ui/QrCode";
import {
  answerOf,
  readStockAnswer,
  useStockTexts,
} from "@/features/storageKit";
import { useRefusalFormatter } from "@/hooks/useRefusalFormatter";
import { DEFAULT_LOCALE } from "@/i18n/routing";
import { useAction } from "@/lib/convex/react";
import { driverCodeRefs, type DriverCodes } from "@/lib/convex/driverApi";
import { DRIVER_PATH } from "../../../../convex/model/stock/driver";
import { useTruckWords } from "../useTruckWords";

interface Made {
  readonly documentId: string;
  readonly time: string;
  /** Only this answer ever has it. It is gone when the dialog closes. */
  readonly code: string;
}

interface Truck {
  readonly warehouseId: string;
  readonly buildingId: string;
  /** Null: the next truck of the building. */
  readonly truckId: string | null;
  readonly no: number | null;
  readonly codes: DriverCodes["codes"];
}

/** The code at the door for one truck, in full size for the driver's camera. */
export function DriverCodeButton(props: Truck) {
  const t = useTranslations("PalletsFloor.door");
  const tMap = useTranslations("StockMap");
  const words = useTruckWords();
  const { errorText } = useStockTexts();
  const refusal = useRefusalFormatter();
  const make = useAction(driverCodeRefs.make);
  const [open, setOpen] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  /** An answer that comes after the dialog was closed is not kept. */
  const round = useRef(0);
  const { warehouseId, buildingId, truckId, no, codes } = props;
  const before = codes.find((code) => code.truckId === truckId);
  // The page hears of the new code a moment after the answer, or before it.
  const known = made !== null && codes.some(({ id }) => id === made.documentId);
  const [seen, setSeen] = useState<string>();
  if (known && seen !== made.documentId) setSeen(made.documentId);
  const over = made !== null && !known && seen === made.documentId;

  const draw = async () => {
    const mine = ++round.current;
    setFailure(null);
    setMade(null);
    setMaking(true);
    let next: Made | null = null;
    let why: string | null = null;
    try {
      const answer = await answerOf(
        make({
          warehouseId,
          buildingId,
          ...(truckId === null ? {} : { shipmentId: truckId }),
        }),
      );
      const { done, denied, refused } = readStockAnswer(answer);
      if (done) next = done as unknown as Made;
      else
        why = denied
          ? refusal({ ...denied, featureLabel: tMap("title") })
          : errorText(refused?.code ?? "UNKNOWN", refused?.values);
    } catch {
      why = errorText("UNKNOWN");
    }
    if (round.current !== mine) return;
    setMade(next);
    setFailure(why);
    setMaking(false);
  };
  const show = (yes: boolean) => {
    setOpen(yes);
    round.current += 1;
    setMade(null);
    setFailure(null);
    setMaking(false);
    // A second one ends the first, so that is asked.
    if (yes && !before) void draw();
  };

  return (
    <>
      <IconButton label={t("code")} onClick={() => show(true)}>
        <QrIcon aria-hidden="true" />
      </IconButton>
      <Dialog open={open} onOpenChange={show}>
        <DialogContent closeLabel={t("close")} size="sm">
          <DialogHeader>
            <DialogTitle>
              {truckId === null ? t("next") : words.truck(no)}
            </DialogTitle>
            <DialogDescription>
              {made && !over
                ? t("scan")
                : before && !making && !failure && !over
                  ? t("open", { time: before.time, name: before.by.name })
                  : t("title")}
            </DialogDescription>
          </DialogHeader>
          <ErrorNotice message={failure} />
          {over ? (
            <p role="status" className="py-6 text-center text-lg font-semibold">
              {t("ended")}
            </p>
          ) : made ? (
            <div className="grid justify-items-center gap-2 text-center">
              <QrCode
                // Whoever scans it speaks Thai first, whatever this page speaks.
                value={`${window.location.origin}${DRIVER_PATH}/${DEFAULT_LOCALE}#${made.code}`}
                label={t("title")}
                size={248}
                level="M"
              />
              <p className="text-2xl font-bold tabular-nums">
                {t("time", { time: made.time })}
              </p>
              <p className="text-sm text-muted">{t("ends")}</p>
            </div>
          ) : making ? (
            <p role="status" className="py-6 text-center text-muted">
              {t("making")}
            </p>
          ) : null}
          {made && !over ? null : (
            <Button pending={making} onClick={() => void draw()}>
              {t("make")}
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
