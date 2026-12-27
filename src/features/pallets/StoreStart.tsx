"use client";

import { MapPin } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { ScanField, useScannerKeys } from "@/features/storageKit";
import { useQuery } from "@/lib/convex/react";
import { storingRefs } from "@/lib/convex/stockApi";
import { DataGate } from "@/components/system/DataGate";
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
}: {
  readonly warehouseId: string;
  /** A spot that was scanned or linked before the pallet. */
  readonly spot: string | null;
  /** Whose waiting pallets are offered. */
  readonly buildingId: string | undefined;
  readonly onBuilding: (buildingId: string) => void;
  readonly onSpot: (id: string) => void;
  readonly onOpen: (palletId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  const answer = useQuery(storingRefs.spotFor, {
    warehouseId,
    ...(spot === null ? {} : { spot }),
    ...(buildingId === undefined ? {} : { buildingId }),
  });
  const [said, setSaid] = useState<string>();
  const scan = useStoreScan(
    warehouseId,
    (found) => {
      setSaid(undefined);
      if (found.kind === "pallet") onOpen(found.id);
      else onSpot(found.id);
    },
    setSaid,
  );
  useScannerKeys(scan);
  return (
    <>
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
              <div className="mx-auto w-full max-w-72">
                <ScanField
                  label={t("number")}
                  hint={t("cameraHint")}
                  onCode={scan}
                />
              </div>
              <p
                role="alert"
                className="text-center text-sm text-danger empty:hidden"
              >
                {said}
              </p>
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
              {waiting.next ? (
                <StickyActionBar placement="responsive">
                  <Button
                    className="h-14 w-full text-lg"
                    onClick={() => onOpen(waiting.next!.id)}
                  >
                    {t("next", { pallet: waiting.next.code })}
                  </Button>
                </StickyActionBar>
              ) : null}
            </div>
          )
        }
      </DataGate>
    </>
  );
}
