"use client";

import { useTranslations } from "next-intl";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageContainer } from "@/components/ui/PageContainer";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useQuery } from "@/lib/convex/react";
import { arrivalRefs } from "@/lib/convex/stockApi";
import { ArriveTruck } from "./ArriveTruck";
import { PackHeader } from "./PackHeader";
import { WaitingRows } from "./TruckRows";
import { useInAddress } from "./useInAddress";

/** What arrived: the trucks that nobody confirmed yet, or one of them. */
export function ArriveScreen() {
  const t = useTranslations("PalletsFloor.arrive");
  return (
    <PageContainer size="compact" actionInset="responsive">
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Arrive key={warehouseId} warehouseId={warehouseId} />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Arrive({ warehouseId }: { readonly warehouseId: string }) {
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const [truckId, setTruckId] = useInAddress("truck");
  if (truckId !== null && today !== undefined)
    return (
      <ArriveTruck
        key={truckId}
        warehouseId={warehouseId}
        truckId={truckId}
        today={today}
      />
    );
  return (
    <Waiting
      warehouseId={warehouseId}
      today={today}
      onOpen={(id) => setTruckId(id, true)}
    />
  );
}

function Waiting({
  warehouseId,
  today,
  onOpen,
}: {
  readonly warehouseId: string;
  readonly today: string | undefined;
  readonly onOpen: (truckId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.arrive");
  const answer = useQuery(
    arrivalRefs.open,
    today === undefined ? "skip" : { warehouseId, today },
  );
  return (
    <>
      <PackHeader title={t("title")} />
      {!answer?.ok || today === undefined ? (
        <LedgerPanelStatus
          state={
            answer && !answer.ok
              ? { kind: "DENIED", requestId: answer.requestId }
              : { kind: "LOADING" }
          }
          label={t("loading")}
        />
      ) : answer.value.items.length ? (
        <WaitingRows waiting={answer.value} today={today} onOpen={onOpen} />
      ) : (
        // Those that are read may be none that somebody is asked about.
        <EmptyState title={t(answer.value.more ? "tooMany" : "none")} />
      )}
    </>
  );
}
