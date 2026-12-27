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
  // What a scan said, while the next pallet is opened.
  const [hint, setHint] = useState<string>();
  return palletId === null ? (
    <StoreStart
      warehouseId={warehouseId}
      spot={spot}
      hint={hint}
      onSpot={(id, code) => {
        setSpot(id);
        setHint(code);
      }}
      onOpen={(next) => open(next, true, spot)}
    />
  ) : (
    <StorePalletView
      // Nothing of one pallet's questions reaches the next.
      key={palletId}
      warehouseId={warehouseId}
      palletId={palletId}
      spot={spot}
      onSpot={setSpot}
      onOpen={(next) => open(next, false)}
    />
  );
}
