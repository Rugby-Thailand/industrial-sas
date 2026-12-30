"use client";

import { MapPin } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { ScanField, useScannerKeys } from "@/features/storageKit";
import { useQuery } from "@/lib/convex/react";
import { storingRefs } from "@/lib/convex/stockApi";
import { DataGate } from "@/components/system/DataGate";
import { ClearBay } from "./ClearBay";
import { KeptAsk } from "./kept/KeptAsk";
import { KeptLines } from "./kept/KeptLines";
import { learn } from "./kept/memory";
import { useKeptStoring } from "./kept/useKeptStoring";
import { OldSteps } from "./OldSteps";
import { PackHeader } from "./PackHeader";
import { StoreBuilding, WaitsElsewhere } from "./StoreBuilding";
import { useStoreScan } from "./useStoreScan";

/** No pallet yet: scan one, or take the one that waits longest. */
export function StoreStart({
  warehouseId,
  spot,
  buildingId,
  onBuilding,
  onSpot,
  onOpen,
  onCode,
}: {
  readonly warehouseId: string;
  /** A spot that was scanned or linked before the pallet. */
  readonly spot: string | null;
  /** Whose waiting pallets are offered. */
  readonly buildingId: string | undefined;
  readonly onBuilding: (buildingId: string) => void;
  readonly onSpot: (id: string) => void;
  readonly onOpen: (palletId: string, spot?: string | null) => void;
  /** A number that was typed without a signal. */
  readonly onCode: (code: string) => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  const keptText = useTranslations("PalletsFloor.kept");
  const answer = useQuery(storingRefs.spotFor, {
    warehouseId,
    ...(spot === null ? {} : { spot }),
    ...(buildingId === undefined ? {} : { buildingId }),
  });
  const [said, setSaid] = useState<string>();
  const storing = useKeptStoring(warehouseId);
  const { noSignal } = storing.outbox;
  const next = answer?.ok ? answer.value.waiting.next : null;
  useEffect(() => {
    learn([next, answer?.ok ? answer.value.spot : null]);
  }, [answer, next]);
  const scan = useStoreScan(
    warehouseId,
    (found) => {
      setSaid(undefined);
      if (found.kind === "pallet") onOpen(found.id);
      else onSpot(found.id);
    },
    setSaid,
    noSignal,
    (text) =>
      storing.read(text, {
        onPallet: ({ id, code }) => {
          setSaid(undefined);
          if (id !== undefined) onOpen(id);
          else if (code !== undefined) onCode(code);
        },
        onSpot: ({ id }) => {
          // Only its label says which spot it is.
          if (id === undefined) setSaid(keptText("needsSignal"));
          else onSpot(id);
        },
        onUnknown: setSaid,
      }),
  );
  useScannerKeys(scan);
  /** `told`: the one that is asked about below. */
  const linesOf = (told?: string) => (
    <KeptLines
      outbox={storing.outbox}
      loading={false}
      told={told}
      onAnswer={({ content }) =>
        onOpen(content.palletIds![0]!, content.locationId)
      }
    />
  );
  const field = (
    <>
      <div className="mx-auto w-full max-w-72">
        <ScanField label={t("number")} hint={t("cameraHint")} onCode={scan} />
      </div>
      <p role="alert" className="text-center text-sm text-danger empty:hidden">
        {said}
      </p>
    </>
  );
  // Nothing has loaded, and a pallet can be scanned all the same.
  if (!answer && noSignal)
    return (
      <>
        <OldSteps of="store" />
        <PackHeader title={t("title")} />
        <div className="grid gap-4">
          <p className="text-center text-lg">{t("scanHint")}</p>
          {field}
          {linesOf()}
        </div>
      </>
    );
  return (
    <>
      <OldSteps of="store" />
      <PackHeader title={t("title")}>
        {answer?.ok ? (
          <StoreBuilding page={answer.value} onChoose={onBuilding} />
        ) : null}
      </PackHeader>
      <DataGate outcome={answer}>
        {({ waiting, rules, building, spot: named }) =>
          rules.store === "off" ? (
            <p className="text-center text-lg">{t("off")}</p>
          ) : !building ? (
            <p className="text-center">{t("noBuilding")}</p>
          ) : (
            <div className="grid gap-4">
              {spot ? (
                <p className="flex items-center justify-center gap-2 text-center text-lg font-semibold">
                  <MapPin aria-hidden="true" className="size-5" />
                  {t("noSpotFirst", { spot: named?.code ?? spot })}
                </p>
              ) : (
                <p className="text-center text-lg">{t("scanHint")}</p>
              )}
              {field}
              {waiting.count === 0 &&
              !waiting.more &&
              !spot &&
              !noSignal &&
              !storing.outbox.scans.some(({ kind }) => kind !== "put") ? (
                <ClearBay />
              ) : null}
              <p className="text-center text-muted">
                {waiting.more
                  ? t("waitsMore", { count: waiting.count })
                  : t("waits", { count: waiting.count })}
              </p>
              <WaitsElsewhere
                waiting={waiting}
                label={(code, count) => t("waitsIn", { building: code, count })}
                onChoose={onBuilding}
              />
              {linesOf(storing.asks?.id)}
              {(waiting.next && !storing.of(waiting.next)) || storing.asks ? (
                <StickyActionBar placement="responsive">
                  <KeptAsk storing={storing} onLook={onOpen} />
                  {waiting.next && !storing.of(waiting.next) ? (
                    <Button
                      className="h-14 w-full text-lg"
                      onClick={() => onOpen(waiting.next!.id)}
                    >
                      {t("next", { pallet: waiting.next.code })}
                    </Button>
                  ) : null}
                </StickyActionBar>
              ) : null}
            </div>
          )
        }
      </DataGate>
    </>
  );
}
