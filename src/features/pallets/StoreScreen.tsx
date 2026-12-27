"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { QueryGate } from "@/components/system/QueryGate";
import { PageContainer } from "@/components/ui/PageContainer";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { updateBrowserQuery } from "@/lib/browser/history";
import { guardedNavigate } from "@/lib/navigationGuard";
import { PackHeader } from "./PackHeader";
import { StorePalletView } from "./StorePalletView";
import { StoreStart } from "./StoreStart";
import { phoneBuilding, storeMemory } from "./phoneBuilding";

/**
 * The storekeeper's phone: scan a pallet, see its spot, tap "It stands here".
 * The pallet and the spot are in the address, so a reload keeps both and
 * another page can link to them (`palletStorePath`).
 */
export function StoreScreen() {
  const t = useTranslations("PalletsFloor.store");
  const { readiness, selectedWarehouseId } = useWorkspace();
  const ready =
    readiness.kind === "READY_TO_QUERY" && selectedWarehouseId !== undefined;
  return (
    <PageContainer size="compact" actionInset="responsive">
      {ready ? null : <PackHeader title={t("title")} />}
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => <Store key={warehouseId} warehouseId={warehouseId} />}
      </QueryGate>
    </PageContainer>
  );
}

function Store({ warehouseId }: { readonly warehouseId: string }) {
  const { search } = useBrowserQuery();
  const query = new URLSearchParams(search);
  const palletId = query.get("pallet");
  const spot = query.get("spot");
  const [chosen, setChosen] = useState(() => phoneBuilding(warehouseId));
  const buildingId = chosen ?? query.get("building") ?? undefined;
  /** Works in another building from now on. */
  function work(next: string) {
    storeMemory.write(warehouseId, { buildingId: next }, true);
    setChosen(next);
    // A pallet of the other building is not fetched from here.
    updateBrowserQuery(
      (params) => {
        for (const name of ["pallet", "spot", "building"]) params.delete(name);
      },
      { mode: "replace" },
    );
  }
  const setSpot = useCallback((next: string | null) => {
    updateBrowserQuery(
      (params) => {
        if (next === null) params.delete("spot");
        else params.set("spot", next);
      },
      { mode: "replace" },
    );
  }, []);
  /** Opened from the list it is a step, so Back returns to the list. */
  const open = useCallback(
    (next: string, asStep: boolean, keepSpot?: string | null) => {
      const write = () =>
        updateBrowserQuery(
          (params) => {
            params.set("pallet", next);
            if (keepSpot) params.set("spot", keepSpot);
            else params.delete("spot");
          },
          { mode: asStep ? "push" : "replace" },
        );
      if (asStep) guardedNavigate(write);
      else write();
    },
    [],
  );
  return palletId === null ? (
    <StoreStart
      warehouseId={warehouseId}
      spot={spot}
      buildingId={buildingId}
      onBuilding={work}
      onSpot={setSpot}
      onOpen={(next) => open(next, true, spot)}
    />
  ) : (
    <StorePalletView
      // Nothing of one pallet's questions reaches the next.
      key={palletId}
      warehouseId={warehouseId}
      palletId={palletId}
      buildingId={buildingId}
      onBuilding={work}
      spot={spot}
      onSpot={setSpot}
      onOpen={(next) => open(next, false)}
    />
  );
}
