"use client";

import { Warehouse as WarehouseIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useQuery } from "@/lib/convex/react";
import { stockBoardRefs, type StockBuilding } from "@/lib/convex/stockApi";
import { useEffectiveWarehouse } from "@/lib/workspace/useEffectiveWarehouse";
import { AskAhead } from "./data/AskAhead";
import { partsOf } from "./data/boardStock";
import {
  readLastVisit,
  sameVisit,
  writeLastVisit,
  type LastVisit,
} from "./data/lastVisit";
import { useBoard } from "./data/useBoard";
import { DeskProvider } from "./desk/DeskContext";
import { DeskLayout } from "./desk/DeskLayout";
import { DeskSearchProvider } from "./desk/DeskSearch";
import { HOME } from "./desk/pages";
import { groupOf, loadGroup } from "./desk/pageGroups";
import { useDeskPage, type DeskNavigation } from "./desk/useDeskPage";

const HOUR_MS = 3_600_000;

/** The storage map with everything people do with the stock beside it. */
export function StorageMapScreen() {
  const t = useTranslations("StockMap");
  const { page } = useDeskPage();
  const group = groupOf(page);
  // The page that opens first needs its code as soon as the stock is here.
  useEffect(() => void loadGroup(group), [group]);
  return (
    <>
      <h1 className="sr-only">{t("title")}</h1>
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => <LinkedWarehouse active={warehouseId} />}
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

/** A link can name a pallet of another warehouse, and that warehouse opens. */
function LinkedWarehouse({ active }: { readonly active: string }) {
  const { search } = useBrowserQuery();
  const { warehouseId } = useEffectiveWarehouse(
    active,
    new URLSearchParams(search).get("warehouseId") ?? undefined,
  );
  return <Warehouse warehouseId={warehouseId} />;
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
  const navigation = useDeskPage();
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const [first] = useState(() => readLastVisit(warehouseId));
  const [latest, setLatest] = useState(first);
  const [settled, setSettled] = useState(linked);
  const settle = useCallback(() => setSettled(true), []);
  const likely = (settled ? navigation.buildingId : null) ?? first.buildingId;
  const remember = useCallback(
    (visit: LastVisit) => {
      writeLastVisit(warehouseId, visit);
      // The areas of an old layout are not asked for any longer.
      setLatest((before) => (sameVisit(before, visit) ? before : visit));
    },
    [warehouseId],
  );
  return (
    <>
      {likely && today !== undefined ? (
        <AskAhead
          warehouseId={warehouseId}
          buildingId={likely}
          today={today}
          {...(latest.buildingId === likely ? { parts: latest.parts } : {})}
        />
      ) : null}
      <OneBuilding
        warehouseId={warehouseId}
        linked={linked}
        settled={settled}
        onSettle={settle}
        last={first.buildingId}
        navigation={navigation}
        today={today}
        onOpen={remember}
      />
    </>
  );
}

function OneBuilding({
  warehouseId,
  linked,
  settled,
  onSettle,
  last,
  navigation,
  today,
  onOpen,
}: {
  readonly warehouseId: string;
  readonly linked: boolean;
  readonly settled: boolean;
  readonly onSettle: () => void;
  readonly last: string;
  readonly navigation: DeskNavigation;
  readonly today: string | undefined;
  readonly onOpen: (visit: LastVisit) => void;
}) {
  const t = useTranslations("StockMap");
  const answer = useQuery(stockBoardRefs.buildings, { warehouseId });
  // Buildings drawn from a layout in code come first.
  const buildings = answer?.ok
    ? [...answer.value].sort((a, b) => Number(b.planned) - Number(a.planned))
    : undefined;
  const asked =
    settled && buildings
      ? buildings.find(({ id }) => id === navigation.buildingId)
      : undefined;
  const building =
    asked ?? buildings?.find(({ id }) => id === last) ?? buildings?.[0];
  const replaceAddress = !settled && building !== undefined;
  const { open } = navigation;
  useEffect(() => {
    if (!replaceAddress) return;
    open(HOME, { replace: true, buildingId: building.id });
    onSettle();
  }, [replaceAddress, open, building, onSettle]);
  if (answer === undefined) return <Loading />;
  if (!answer.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: answer.denial.requestId }}
      />
    );
  if (!building)
    return (
      <EmptyState
        icon={<WarehouseIcon />}
        title={t("noBuildings")}
        body={t("noBuildingsHint")}
      />
    );
  if (replaceAddress) return <Loading />;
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
    <>
      {/* On the first visit nobody knew the building until now. The lists come
          with the layout, so the stock does not wait for the slowest one. */}
      {today === undefined ? null : (
        <AskAhead
          warehouseId={warehouseId}
          buildingId={building.id}
          today={today}
        />
      )}
      <Building
        warehouseId={warehouseId}
        building={building}
        buildings={buildings!}
        navigation={navigation}
        today={today}
        onOpen={onOpen}
      />
    </>
  );
}

function Building({
  warehouseId,
  building,
  buildings,
  navigation,
  today,
  onOpen,
}: {
  readonly warehouseId: string;
  readonly building: StockBuilding;
  readonly buildings: readonly StockBuilding[];
  readonly navigation: DeskNavigation;
  readonly today: string | undefined;
  readonly onOpen: (visit: LastVisit) => void;
}) {
  const t = useTranslations("StockMap");
  const state = useBoard(warehouseId, building.id);
  const now = useHour();
  const layout = state.kind === "ready" ? state.board.layout : undefined;
  useEffect(() => {
    if (layout) onOpen({ buildingId: layout.id, parts: partsOf(layout) });
  }, [layout, onOpen]);
  if (state.kind === "denied")
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: state.requestId }}
      />
    );
  if (state.kind === "missing") {
    const other = buildings.find(({ id }) => id !== building.id);
    return (
      <EmptyState
        icon={<WarehouseIcon />}
        title={t("buildingGone")}
        body={t("buildingGoneHint")}
        {...(other
          ? {
              action: (
                <Button
                  type="button"
                  onClick={() =>
                    navigation.open(HOME, {
                      replace: true,
                      buildingId: other.id,
                    })
                  }
                >
                  {t("openBuilding", { building: other.name })}
                </Button>
              ),
            }
          : {})}
      />
    );
  }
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
