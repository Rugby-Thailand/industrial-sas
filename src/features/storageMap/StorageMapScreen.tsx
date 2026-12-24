"use client";

import { Warehouse as WarehouseIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { preferences } from "@/lib/browser/storage";
import { useQuery } from "@/lib/convex/react";
import { stockBoardRefs, type StockBuilding } from "@/lib/convex/stockApi";
import { useBoard } from "./data/useBoard";
import { DeskProvider } from "./desk/DeskContext";
import { DeskLayout } from "./desk/DeskLayout";
import { DeskSearchProvider } from "./desk/DeskSearch";
import { HOME } from "./desk/pages";
import { useDeskPage } from "./desk/useDeskPage";

const HOUR_MS = 3_600_000;
const lastBuilding = (warehouseId: string) =>
  `storage-map:building:${warehouseId}`;

/** The storage map with everything people do with the stock beside it. */
export function StorageMapScreen() {
  const t = useTranslations("StockMap");
  return (
    <>
      <h1 className="sr-only">{t("title")}</h1>
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => <Warehouse warehouseId={warehouseId} />}
      </QueryGate>
    </>
  );
}

function Loading() {
  const t = useTranslations("StockMap");
  return (
    <div role="status" className="grid h-full gap-2">
      <span className="sr-only">{t("loading")}</span>
      <Skeleton className="size-full" />
    </div>
  );
}

function Warehouse({ warehouseId }: { readonly warehouseId: string }) {
  // The building in the address is one of the warehouse the page began with.
  const [first, setFirst] = useState<string | null>(warehouseId);
  if (first !== null && first !== warehouseId) setFirst(null);
  return (
    <Buildings
      key={warehouseId}
      warehouseId={warehouseId}
      linked={warehouseId === first}
    />
  );
}

function Buildings({
  warehouseId,
  linked,
}: {
  readonly warehouseId: string;
  readonly linked: boolean;
}) {
  const t = useTranslations("StockMap");
  const navigation = useDeskPage();
  const answer = useQuery(stockBoardRefs.buildings, { warehouseId });
  const [last] = useState(() =>
    preferences.read(lastBuilding(warehouseId), String, ""),
  );
  if (answer === undefined) return <Loading />;
  if (!answer.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: answer.denial.requestId }}
      />
    );
  // Buildings drawn from a layout in code come first.
  const buildings = [...answer.value].sort(
    (a, b) => Number(b.planned) - Number(a.planned),
  );
  const asked = buildings.find(({ id }) => id === navigation.buildingId);
  const building =
    asked ?? buildings.find(({ id }) => id === last) ?? buildings[0];
  if (!building)
    return (
      <EmptyState
        icon={<WarehouseIcon />}
        title={t("noBuildings")}
        body={t("noBuildingsHint")}
      />
    );
  // Another building in its place would answer for spots of the same name.
  if (linked && !asked && navigation.buildingId !== null)
    return (
      <EmptyState
        icon={<WarehouseIcon />}
        title={t("buildingGone")}
        body={t("buildingGoneHint")}
        action={
          <Button
            type="button"
            onClick={() =>
              navigation.open(HOME, { replace: true, buildingId: building.id })
            }
          >
            {t("openBuilding", { building: building.name })}
          </Button>
        }
      />
    );
  return (
    <Building
      warehouseId={warehouseId}
      building={building}
      buildings={buildings}
      navigation={navigation}
    />
  );
}

function Building({
  warehouseId,
  building,
  buildings,
  navigation,
}: {
  readonly warehouseId: string;
  readonly building: StockBuilding;
  readonly buildings: readonly StockBuilding[];
  readonly navigation: ReturnType<typeof useDeskPage>;
}) {
  const t = useTranslations("StockMap");
  const { organization } = useWorkspace();
  const state = useBoard(warehouseId, building.id);
  const today = useBusinessDate(organization?.timezone);
  const now = useHour();
  useEffect(() => {
    preferences.write(lastBuilding(warehouseId), building.id);
  }, [warehouseId, building.id]);
  if (state.kind === "denied")
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: state.requestId }}
      />
    );
  if (state.kind === "missing")
    return (
      <EmptyState
        icon={<WarehouseIcon />}
        title={t("buildingGone")}
        body={t("buildingGoneHint")}
      />
    );
  if (state.kind === "loading" || today === undefined) return <Loading />;
  return (
    <DeskProvider
      warehouseId={warehouseId}
      building={building}
      buildings={buildings}
      board={state.board}
      navigation={navigation}
      today={today}
      now={now}
    >
      <DeskSearchProvider>
        <DeskLayout />
      </DeskSearchProvider>
    </DeskProvider>
  );
}

/** The time, for "days in stock". Once an hour is enough for days. */
function useHour() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), HOUR_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}
