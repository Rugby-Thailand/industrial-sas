"use client";

import { Plus, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { Tag } from "@/components/ui/Tag";
import { useStockCommand } from "@/features/storageKit";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { Link, useRouter } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import { planRefs, type PlanPage } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { navigateBack } from "@/lib/navigationGuard";
import { palletLoadPath } from "@/lib/storageMapPaths";
import { cn } from "@/lib/utils";
import { CustomerSigns } from "./CustomerSigns";
import { loadMemory } from "./loadMemory";
import { PlanJobs } from "./PlanJobs";
import { PlanTruck } from "./PlanTruck";
import { useDayWords } from "./useDayWords";
import { useDeviceChoice } from "./useDeviceChoice";
import { useInAddress } from "./useInAddress";
import { useTruckWords } from "./useTruckWords";

/** In the address in place of a truck: its first jobs are being chosen. */
const NEW = "new";

/** The office puts jobs on trucks, sees whether they fit, and in which order. */
export function PlanScreen() {
  const t = useTranslations("PalletsOffice.plan");
  const { readiness, selectedWarehouseId } = useWorkspace();
  const ready =
    readiness.kind === "READY_TO_QUERY" && selectedWarehouseId !== undefined;
  return (
    <PageContainer size="compact" actionInset="responsive">
      {ready ? null : <PlanHeader title={t("title")} />}
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => <Plan key={warehouseId} warehouseId={warehouseId} />}
      </QueryGate>
    </PageContainer>
  );
}

const PlanHeader = ({ title }: { readonly title: string }) => (
  <PageHeader compact title={title} backFallbackHref={ROUTES.palletJobs} />
);

function Plan({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsOffice.plan");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const mayPlan = useCan("stock", "planWork");
  const [truckId, setTruckId] = useInAddress("truck");
  const [choice] = useDeviceChoice(loadMemory, warehouseId);
  const isNew = truckId === NEW;
  // Here and not on the truck's own view, which is gone before the answer.
  const cancel = useStockCommand(planRefs.cancel);
  /** The list is one step behind the truck that is open. */
  const [fromList, setFromList] = useState(false);
  const router = useRouter();
  const openFromList = (id: string) => {
    setFromList(true);
    setTruckId(id, true);
  };
  const answer = useQuery(
    planRefs.screen,
    today === undefined
      ? "skip"
      : {
          warehouseId,
          today,
          ...(truckId === null || isNew ? {} : { shipmentId: truckId }),
        },
  );
  if (!answer?.ok || today === undefined)
    return (
      <>
        <PlanHeader title={t("title")} />
        <LedgerPanelStatus
          state={
            answer && !answer.ok
              ? { kind: "DENIED", requestId: answer.requestId }
              : { kind: "LOADING" }
          }
          label={t("loading")}
        />
      </>
    );
  const page = answer.value;
  if (page.plan === "off")
    return (
      <>
        <PlanHeader title={t("title")} />
        <EmptyState
          title={t("off")}
          action={
            <Button asChild variant="ghost">
              <Link href={ROUTES.palletStepSettings}>{t("steps")}</Link>
            </Button>
          }
        />
      </>
    );
  const [first] = page.buildings;
  if (isNew && mayPlan && first)
    return (
      <PlanJobs
        warehouseId={warehouseId}
        buildingId={
          page.buildings.find(({ id }) => id === choice.buildingId)?.id ??
          first.id
        }
        sizes={page.sizes}
        today={today}
        onDone={(id) => setTruckId(id)}
      />
    );
  if (page.truck)
    return (
      <PlanTruck
        key={page.truck.id}
        warehouseId={warehouseId}
        page={page}
        truck={page.truck}
        today={today}
        cancel={cancel}
        onCancelled={() => {
          if (fromList) navigateBack(router, null);
          else setTruckId(null);
        }}
      />
    );
  return (
    <>
      <PlanHeader title={t("title")} />
      {page.gone && !cancel.busy ? (
        <Over page={page} truckId={truckId} />
      ) : null}
      <Trucks trucks={page.trucks} onOpen={openFromList} />
      {mayPlan && first ? (
        <StickyActionBar placement="responsive">
          <Button
            className="h-14 w-full text-lg"
            onClick={() => openFromList(NEW)}
          >
            <Plus aria-hidden="true" className="size-5" />
            {t("new")}
          </Button>
        </StickyActionBar>
      ) : null}
    </>
  );
}

/** The truck of the address left, or was cancelled, while somebody looked. */
function Over({
  page: { over },
  truckId,
}: {
  readonly page: PlanPage;
  readonly truckId: string | null;
}) {
  const t = useTranslations("PalletsOffice.plan");
  return over?.status === "SENT" && truckId ? (
    <Notice
      tone="success"
      title={t("hasLeft")}
      action={
        <Button asChild variant="outline" size="sm">
          <Link href={palletLoadPath(truckId)}>{t("see")}</Link>
        </Button>
      }
    />
  ) : (
    <Notice title={t(over?.status === "CANCELLED" ? "cancelled" : "gone")} />
  );
}

/** Every truck that is planned, under the day it leaves. */
function Trucks({
  trucks,
  onOpen,
}: {
  readonly trucks: PlanPage["trucks"];
  readonly onOpen: (id: string) => void;
}) {
  const t = useTranslations("PalletsOffice.plan");
  const tPlan = useTranslations("PalletsFloor.plan");
  const id = useId();
  const { full } = useDayWords();
  const words = useTruckWords();
  if (!trucks.length) return <EmptyState title={t("none")} />;
  const days = [...new Set(trucks.map(({ day }) => day))].sort();
  return days.map((day) => {
    const own = trucks
      .filter((truck) => truck.day === day)
      .sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
    const late = own.some((truck) => truck.late);
    return (
      <section key={day} aria-labelledby={`${id}-${day}`}>
        <h2
          id={`${id}-${day}`}
          className={cn(
            "text-sm font-medium",
            late ? "text-danger" : "text-muted",
          )}
        >
          {late ? t("late", { day: full(day) }) : full(day)}
        </h2>
        <RowList flush>
          {own.map((truck) => (
            <ListRow
              key={truck.id}
              onOpen={() => onOpen(truck.id)}
              leading={
                <Truck
                  aria-hidden="true"
                  className="size-5 shrink-0 text-link"
                />
              }
              title={words.truck(truck.no)}
              facts={[
                words.size(truck.size),
                tPlan("stops", { count: truck.customers.length }),
                t("jobs", { count: truck.jobs }),
              ].join(" · ")}
              status={
                <CustomerSigns customers={truck.customers}>
                  {truck.moved ? (
                    <Tag tone="warning">
                      {t("left", { count: truck.moved })}
                    </Tag>
                  ) : null}
                </CustomerSigns>
              }
            />
          ))}
        </RowList>
      </section>
    );
  });
}
