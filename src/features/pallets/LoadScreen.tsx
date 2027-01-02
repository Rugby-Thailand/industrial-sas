"use client";

import { useTranslations } from "next-intl";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageContainer } from "@/components/ui/PageContainer";
import { valueOf } from "@/features/storageKit";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { inPageAddress } from "@/lib/browser/pageAddress";
import { useQuery } from "@/lib/convex/react";
import { stockBoardRefs } from "@/lib/convex/stockApi";
import { loadMemory } from "./loadMemory";
import { LoadTruck } from "./LoadTruck";
import { PackHeader } from "./PackHeader";
import { PlannedTrucks } from "./PlanOnTruck";
import { RoadEntry } from "./RoadRows";
import { FillingTrucks, LeftTrucks, useTrucks } from "./TruckRows";
import { useDeviceChoice } from "./useDeviceChoice";
import { useInAddress } from "./useInAddress";
import { WhereYouPack } from "./WhereYouPack";

/** The loader's phone: tap a customer or scan pallets, then the truck leaves. */
export function LoadScreen() {
  const t = useTranslations("PalletsFloor.load");
  const { readiness, selectedWarehouseId } = useWorkspace();
  const ready =
    readiness.kind === "READY_TO_QUERY" && selectedWarehouseId !== undefined;
  return (
    <PageContainer size="compact" actionInset="responsive">
      {ready ? null : <PackHeader title={t("title")} />}
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => <Load key={warehouseId} warehouseId={warehouseId} />}
      </QueryGate>
    </PageContainer>
  );
}

function Load({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsFloor.load");
  const tPlan = useTranslations("PalletsFloor.plan");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const [truckId, setTruckId] = useInAddress("truck");
  const [choice, remember, forget] = useDeviceChoice(loadMemory, warehouseId);
  const buildings = valueOf(
    useQuery(stockBoardRefs.buildings, { warehouseId }),
  );
  const trucks = useTrucks(warehouseId, today);
  // The truck this device fills is opened again, only when the page opens.
  const recalled = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (recalled.current !== undefined) return;
    recalled.current = "";
    // A link names its truck, whatever this device fills.
    if (inPageAddress("truck") !== null || choice.truckId === null) return;
    recalled.current = choice.truckId;
    setTruckId(choice.truckId);
  }, [choice.truckId, setTruckId]);
  // A truck that this page opened stays the same view, now with a number.
  const [here, setHere] = useState<string>();
  const onStatus = useCallback(
    (filling: boolean) => {
      if (filling) {
        recalled.current = "";
        remember({ truckId });
      } else {
        // The device may fill another one while somebody looks at this one.
        if (truckId !== null) forget("truckId", truckId);
        // Somebody else let it leave while this device was away.
        if (recalled.current === truckId) {
          recalled.current = "";
          setTruckId(null);
        }
      }
    },
    [remember, forget, truckId, setTruckId],
  );
  const building =
    buildings?.length === 1
      ? buildings[0]
      : buildings?.find(({ id }) => id === choice.buildingId);
  // A truck stands at its own building, whatever this device chose.
  const buildingId = building?.id ?? (truckId ? buildings?.[0]?.id : undefined);
  if (buildings === undefined || today === undefined)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </>
    );
  const openTruck = (id: string) => setTruckId(id, true);
  const startNew = (asStep = false) => {
    remember({ truckId: null });
    setHere(undefined);
    if (truckId !== null) setTruckId(null, asStep);
  };
  const where =
    buildings.length > 1 ? (
      <WhereYouPack
        use="load"
        buildings={buildings}
        building={building}
        onChoose={(next) => {
          remember({ buildingId: next });
          // A truck that was emptied stays where it stood.
          startNew();
        }}
      />
    ) : null;
  const above = (
    <>
      <FillingTrucks
        trucks={trucks?.filling ?? []}
        more={trucks?.moreFilling}
        today={today}
        onOpen={openTruck}
      />
      <PlannedTrucks
        trucks={trucks?.planned ?? []}
        today={today}
        onOpen={openTruck}
      />
      {/* Nobody can start a truck here, so an empty page would say nothing. */}
      {trucks?.planning === "must" &&
      !trucks.planned.length &&
      !trucks.filling.length ? (
        <EmptyState title={tPlan("none")} />
      ) : null}
    </>
  );
  const below = (
    <>
      <LeftTrucks
        trucks={trucks?.left ?? []}
        more={trucks?.moreLeft}
        today={today}
        onOpen={openTruck}
      />
      <RoadEntry warehouseId={warehouseId} />
    </>
  );
  if (buildingId === undefined)
    return (
      <>
        <PackHeader title={t("title")} />
        {where}
        {above}
        {below}
      </>
    );
  return (
    <LoadTruck
      key={truckId === null || truckId === here ? "here" : truckId}
      warehouseId={warehouseId}
      buildingId={buildingId}
      truckId={truckId}
      today={today}
      onOpened={(id) => {
        setHere(id);
        setTruckId(id);
        remember({ truckId: id });
      }}
      onStatus={onStatus}
      onOther={() => startNew(true)}
      onNext={() => startNew()}
      onShow={(id) => {
        if (id !== truckId) openTruck(id);
      }}
      where={where}
      above={above}
      below={below}
    />
  );
}
