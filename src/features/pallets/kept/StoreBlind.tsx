"use client";

import { ScanLine } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice } from "@/components/ui/Notice";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { CodeCameraDialog } from "@/features/finishedGoods";
import { ScanField, useScannerKeys } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { Aim } from "../Aim";
import { PackHeader } from "../PackHeader";
import { OldSteps } from "../OldSteps";
import { useStoreScan } from "../useStoreScan";
import { KeptLines } from "./KeptLines";
import { nameOf } from "./memory";
import { useKeptTexts } from "./useKeptTexts";
import { isSame, useKeptStoring, type Known } from "./useKeptStoring";

/**
 * A pallet of which nothing is on this phone, because it was scanned without a
 * signal. It says only what is known. No spot can be suggested, so the label
 * of the spot where it stands is scanned.
 */
export function StoreBlind({
  warehouseId,
  pallet,
  spot,
  onOpen,
  onCode,
  late,
  onLate,
}: {
  readonly warehouseId: string;
  readonly pallet: Known;
  /** A spot that was scanned before the pallet. */
  readonly spot: string | null;
  readonly onOpen: (palletId: string) => void;
  /** Another pallet of which only the number was typed. */
  readonly onCode: (code: string) => void;
  /** Its new spot was scanned while it was being sent to the old one. */
  readonly late: Known | undefined;
  readonly onLate: (pallet?: Known) => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  const keptText = useTranslations("PalletsFloor.kept");
  const mayStore = useCan("stock", "movePallets");
  const storing = useKeptStoring(warehouseId);
  const { noSignal } = storing.outbox;
  const { spotOf } = useKeptTexts();
  const known = { ...pallet, code: pallet.code ?? nameOf(pallet.id) };
  const [said, setSaid] = useState<string>();
  const [looking, setLooking] = useState(false);
  const camera = useRef<DialogCompletionHandle>(null);
  const kept = storing.of(known);

  const store = (at: Known) => {
    const tooLate = storing.isTooLate(known, at);
    onLate(tooLate ? known : undefined);
    setSaid(
      tooLate
        ? undefined
        : storing.keep("putAway", known, at, { scanned: "SCAN" }),
    );
  };
  const scan = useStoreScan(
    warehouseId,
    // Only for the moment between the signal and the page of the pallet.
    (found) => (found.kind === "pallet" ? onOpen(found.id) : store(found)),
    setSaid,
    noSignal,
    (text) =>
      storing.read(text, {
        digits: false,
        onPallet: ({ id, code }) => {
          setSaid(undefined);
          if (id !== undefined) onOpen(id);
          else if (code !== undefined && code !== known.code) onCode(code);
        },
        onSpot: (at) => {
          if (mayStore) store(at);
        },
        onUnknown: setSaid,
      }),
  );
  useScannerKeys(scan);

  // With a signal its number is looked up, and its own page opens.
  const asked = useRef(false);
  const { id, code } = pallet;
  useEffect(() => {
    if (noSignal || kept || id !== undefined || !code || asked.current) return;
    asked.current = true;
    scan(code);
  });

  const tooLate =
    kept && !kept.stopped && isSame(late, known)
      ? keptText("onItsWay", {
          pallet: known.code ?? keptText("aPallet"),
          spot: spotOf(kept),
        })
      : undefined;
  const first = spot === null ? undefined : { id: spot, code: nameOf(spot) };
  return (
    <>
      <OldSteps of="store" />
      <PackHeader title={known.code ?? keptText("aPallet")}>
        <IconButton label={t("camera")} onClick={() => setLooking(true)}>
          <ScanIcon aria-hidden="true" />
        </IconButton>
        <CodeCameraDialog
          label={t("camera")}
          hint={t("cameraHint")}
          completionRef={camera}
          open={looking}
          onOpenChange={setLooking}
          onCode={scan}
        />
      </PackHeader>
      <div className="grid gap-4">
        {kept ? (
          <Aim code={spotOf(kept)} />
        ) : first ? (
          <Aim code={first.code ?? keptText("aSpot")} />
        ) : (
          <p className="text-center text-lg">{keptText("scanSpot")}</p>
        )}
        <div className="mx-auto w-full max-w-72">
          <ScanField label={t("label")} hint={t("cameraHint")} onCode={scan} />
        </div>
        <KeptLines outbox={storing.outbox} loading={false} />
      </div>
      <StickyActionBar placement="responsive">
        <ErrorNotice message={said ?? tooLate ?? null} />
        {!mayStore ? (
          <p className="text-center text-sm text-muted">{t("mayNot")}</p>
        ) : first && !kept ? (
          <Button className="h-14 w-full text-lg" onClick={() => store(first)}>
            {t("here")}
          </Button>
        ) : (
          <Button
            className="h-14 w-full text-lg"
            onClick={() => setLooking(true)}
          >
            <ScanLine aria-hidden="true" />
            {kept ? keptText("nextPallet") : t("scanLabel")}
          </Button>
        )}
      </StickyActionBar>
    </>
  );
}
