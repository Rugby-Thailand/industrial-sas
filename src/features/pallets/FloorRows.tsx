"use client";

import { MapPin, Package, Truck, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useRouter } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import { floorRefs, type FloorToday } from "@/lib/convex/stockApi";
import { guardedNavigate } from "@/lib/navigationGuard";
import { mapPutAwayPath, palletPackListPath } from "@/lib/storageMapPaths";
import { ROUTES } from "@/lib/navigation";
import { CustomerSign } from "./CustomerSign";
import { useTrucks } from "./TruckRows";
import { loadMemory } from "./loadMemory";
import { useDeviceChoice } from "./useDeviceChoice";

type Building = FloorToday["buildings"][number];
type Signs = Building["load"]["customers"];

/**
 * Pack, Store and Load with what waits. With several buildings, Store and Load
 * have a row for each one that has something, as their pages show one building.
 */
export function FloorRows({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsFloor.today");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const router = useRouter();
  const trucks = useTrucks(warehouseId, today);
  const [choice, remember] = useDeviceChoice(loadMemory, warehouseId);
  const answer = useQuery(
    floorRefs.today,
    today === undefined ? "skip" : { warehouseId, today },
  );
  if (answer && !answer.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: answer.requestId }}
      />
    );
  if (!answer)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  const { pack, buildings } = answer.value;
  const several = buildings.length > 1;
  const rowsOf = (has: (building: Building) => number) => {
    const some = buildings.filter((building) => has(building) > 0);
    return some.length ? some : buildings.slice(0, 1);
  };
  /** Which building a count is of, where there are several. */
  const inBuilding = (count: number, building: Building, text: string) =>
    several && count > 0
      ? t("inBuilding", { text, building: building.name })
      : text;
  const counted = (text: string, more: boolean) =>
    more ? t("orMore", { text }) : text;
  // The loading page shows the building this device chose last.
  const load = (buildingId: string) => {
    const filled = trucks?.filling.find(({ id }) => id === choice.truckId);
    remember({
      buildingId,
      ...(filled && filled.building.id !== buildingId ? { truckId: null } : {}),
    });
    guardedNavigate(() => router.push(ROUTES.palletLoading));
  };
  // Step 8: a rule that switches a step off leaves its row out here.
  return (
    <RowList flush>
      <Row
        icon={Package}
        title={t("pack")}
        count={counted(t("jobs", { count: pack.jobs }), pack.more)}
        customers={pack.customers}
        href={palletPackListPath()}
      />
      {rowsOf(({ store }) => store.pallets).map((building) => (
        <Row
          key={`store-${building.id}`}
          icon={MapPin}
          title={t("store")}
          count={inBuilding(
            building.store.pallets,
            building,
            counted(
              t("waits", { count: building.store.pallets }),
              building.store.more,
            ),
          )}
          customers={building.store.customers}
          href={mapPutAwayPath(undefined, building.id)}
        />
      ))}
      {rowsOf(({ load }) => load.pallets).map((building) => (
        <Row
          key={`load-${building.id}`}
          icon={Truck}
          title={t("load")}
          count={inBuilding(
            building.load.pallets,
            building,
            counted(
              t("pallets", { count: building.load.pallets }),
              building.load.more,
            ),
          )}
          late={
            building.load.late
              ? t("late", { count: building.load.late })
              : undefined
          }
          customers={building.load.customers}
          onOpen={() => load(building.id)}
        />
      ))}
    </RowList>
  );
}

function Row({
  icon: Icon,
  title,
  count,
  late,
  customers,
  ...opens
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly count: string;
  readonly late?: string | undefined;
  readonly customers: Signs;
} & ({ readonly href: string } | { readonly onOpen: () => void })) {
  return (
    <ListRow
      {...opens}
      className="min-h-18"
      leading={
        <Icon aria-hidden="true" className="size-6 shrink-0 text-link" />
      }
      title={<span className="text-lg">{title}</span>}
      facts={
        <span className="text-sm">
          {count}
          {late ? (
            <span className="ml-2 font-semibold whitespace-nowrap text-danger">
              {late}
            </span>
          ) : null}
        </span>
      }
      status={
        customers.length ? (
          <span className="flex gap-0.5">
            {customers.map((customer) => (
              <span key={customer.id} title={customer.name}>
                <CustomerSign customer={customer} size={20} />
              </span>
            ))}
          </span>
        ) : null
      }
    />
  );
}
