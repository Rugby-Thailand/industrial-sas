"use client";

import {
  Forklift,
  MapPin,
  Package,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useQuery } from "@/lib/convex/react";
import { floorRefs, type FloorToday } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import {
  palletFetchPath,
  palletPackListPath,
  palletStorePath,
} from "@/lib/storageMapPaths";
import { CustomerSign } from "./CustomerSign";
import { loadMemory } from "./loadMemory";
import { useDayWords } from "./useDayWords";
import { useDeviceChoice } from "./useDeviceChoice";

type Signs = FloorToday["load"]["customers"];

/** Pack, Store and Load with what waits in the whole warehouse. */
export function FloorRows({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsFloor.today");
  const { short } = useDayWords();
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const [choice] = useDeviceChoice(loadMemory, warehouseId);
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
  const { pack, store, load, fetch } = answer.value;
  const counted = (text: string, more: boolean) =>
    more ? t("orMore", { text }) : text;
  return (
    <RowList flush>
      <Row
        icon={Package}
        title={t("pack")}
        count={counted(t("jobs", { count: pack.jobs }), pack.more)}
        customers={pack.customers}
        href={palletPackListPath()}
      />
      {/* A step that the business switched off has no row. */}
      {store ? (
        <Row
          icon={MapPin}
          title={t("store")}
          count={[
            counted(t("waits", { count: store.pallets }), store.more),
            ...store.buildings.map(({ name, pallets }) =>
              t("inBuilding", { count: pallets, building: name }),
            ),
          ].join(" · ")}
          customers={store.customers}
          href={palletStorePath({
            buildingId: choice.buildingId ?? undefined,
          })}
        />
      ) : null}
      {fetch ? (
        <Row
          icon={Forklift}
          title={t("fetch")}
          count={
            fetch.truck?.no
              ? t("truck", { number: fetch.truck.no })
              : short(fetch.day)
          }
          customers={[]}
          href={palletFetchPath({ truckId: fetch.truck?.id })}
        />
      ) : null}
      <Row
        icon={Truck}
        title={t("load")}
        count={counted(t("pallets", { count: load.pallets }), load.more)}
        late={load.late ? t("late", { count: load.late }) : undefined}
        customers={load.customers}
        href={ROUTES.palletLoading}
      />
    </RowList>
  );
}

function Row({
  icon: Icon,
  title,
  count,
  late,
  customers,
  href,
}: {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly count: string;
  readonly late?: string | undefined;
  readonly customers: Signs;
  readonly href: string;
}) {
  return (
    <ListRow
      href={href}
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
                <span className="sr-only">{customer.name}</span>
              </span>
            ))}
          </span>
        ) : null
      }
    />
  );
}
