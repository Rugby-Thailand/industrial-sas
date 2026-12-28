"use client";

import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { updatePageAddress } from "@/lib/browser/pageAddress";
import { guardedNavigate } from "@/lib/navigationGuard";
import { StoreBlind } from "./kept/StoreBlind";
import { PackHeader } from "./PackHeader";
import { StorePalletView } from "./StorePalletView";
import { StoreStart } from "./StoreStart";
import { phoneBuilding, storeMemory } from "./phoneBuilding";
import { useCorrections } from "./useCorrections";

/** Another pallet in the address. As a step it can be gone back from. */
function go(write: () => void, asStep: boolean) {
  if (asStep) guardedNavigate(write);
  else write();
}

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
  const keptText = useTranslations("PalletsFloor.kept");
  const { search } = useBrowserQuery();
  const query = new URLSearchParams(search);
  const palletId = query.get("pallet");
  const spot = query.get("spot");
  /** The number of a pallet that nobody could look up yet. */
  const code = query.get("code");
  const corrections = useCorrections(warehouseId);
  const [chosen, setChosen] = useState(() => phoneBuilding(warehouseId));
  const buildingId = chosen ?? query.get("building") ?? undefined;
  /** Works in another building from now on. */
  function work(next: string) {
    storeMemory.write(warehouseId, { buildingId: next }, true);
    setChosen(next);
    // A pallet of the other building is not fetched from here.
    updatePageAddress((params) => {
      for (const name of ["pallet", "code", "spot", "building"])
        params.delete(name);
    });
  }
  const setSpot = useCallback((next: string | null) => {
    updatePageAddress((params) => {
      if (next === null) params.delete("spot");
      else params.set("spot", next);
    });
  }, []);
  /** Opened from the list it is a step, so Back returns to the list. */
  const open = useCallback(
    (next: string, asStep: boolean, keepSpot?: string | null) => {
      const write = () =>
        updatePageAddress(
          (params) => {
            params.delete("code");
            params.set("pallet", next);
            if (keepSpot) params.set("spot", keepSpot);
            else params.delete("spot");
          },
          asStep ? "push" : "replace",
        );
      go(write, asStep);
    },
    [],
  );
  const openCode = (next: string, asStep: boolean) => {
    const write = () =>
      updatePageAddress(
        (params) => {
          params.delete("pallet");
          if (!asStep) params.delete("spot");
          params.set("code", next);
        },
        asStep ? "push" : "replace",
      );
    go(write, asStep);
  };
  const { failure } = corrections;
  // On its own page the pallet says so itself.
  const notMoved =
    failure && failure.pallet.id !== palletId ? (
      <Notice
        tone="danger"
        role="alert"
        title={keptText("notMoved", {
          pallet: failure.pallet.code ?? keptText("aPallet"),
          spot: failure.spot.code ?? keptText("aSpot"),
        })}
        body={failure.message}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => open(failure.pallet.id!, palletId === null)}
          >
            {keptText("answer")}
          </Button>
        }
      />
    ) : null;
  if (palletId === null && code !== null)
    return (
      <>
        {notMoved}
        <StoreBlind
          key={code}
          warehouseId={warehouseId}
          pallet={{ code }}
          spot={spot}
          onOpen={(next) => open(next, false, spot)}
          onCode={(next) => openCode(next, false)}
          corrections={corrections}
        />
      </>
    );
  return (
    <>
      {notMoved}
      {palletId === null ? (
        <StoreStart
          warehouseId={warehouseId}
          spot={spot}
          buildingId={buildingId}
          onBuilding={work}
          onSpot={setSpot}
          onOpen={(next, at = spot) => open(next, true, at)}
          onCode={(next) => openCode(next, true)}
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
          onOpen={(next, at) => {
            corrections.seen({ id: palletId });
            open(next, false, at);
          }}
          onCode={(next) => {
            corrections.seen({ id: palletId });
            openCode(next, false);
          }}
          corrections={corrections}
        />
      )}
    </>
  );
}
