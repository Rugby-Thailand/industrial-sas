"use client";

import { useTranslations } from "next-intl";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { useBusinessClock, type BusinessClock } from "@/hooks/useBusinessClock";
import { useQuery } from "@/lib/convex/react";
import { arrivalRefs, roadRefs } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { LinkedWarehouse } from "./LinkedWarehouse";
import { PackHeader } from "./PackHeader";
import { RoadParts, TruckStops } from "./RoadRows";
import { SendingView } from "./SendingView";
import { useInAddress } from "./useInAddress";
import { useMoment } from "./useMoment";

/**
 * What is on its way to customers, and who of them said nothing yet: all of
 * it, the customers of one truck, or one of them.
 */
export function RoadScreen() {
  const t = useTranslations("PalletsFloor.road");
  return (
    <PageContainer size="compact" actionInset="responsive">
      <LinkedWarehouse>
        <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
          {(warehouseId) => (
            <Road key={warehouseId} warehouseId={warehouseId} />
          )}
        </QueryGate>
      </LinkedWarehouse>
    </PageContainer>
  );
}

function Road({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsFloor.road");
  const { organization } = useWorkspace();
  const clock = useBusinessClock(organization?.timezone);
  const [truckId] = useInAddress("truck");
  const [sendingId, setSendingId] = useInAddress("sending");
  const open = (id: string) => setSendingId(id, true);
  if (clock === undefined)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </>
    );
  const shared = { warehouseId, clock };
  if (sendingId !== null)
    return <SendingView key={sendingId} {...shared} sendingId={sendingId} />;
  return truckId === null ? (
    <All {...shared} onOpen={open} />
  ) : (
    <OneTruck {...shared} truckId={truckId} onOpen={open} />
  );
}

interface ListProps {
  readonly warehouseId: string;
  readonly clock: BusinessClock;
  readonly onOpen: (sendingId: string) => void;
}

const waitingFor = (
  answer: { readonly ok: false; readonly requestId: string } | undefined,
) =>
  answer
    ? { kind: "DENIED" as const, requestId: answer.requestId }
    : { kind: "LOADING" as const };

function All({ warehouseId, clock, onOpen }: ListProps) {
  const t = useTranslations("PalletsFloor.road");
  const answer = useQuery(roadRefs.list, { warehouseId, today: clock.today });
  return (
    <>
      <PackHeader title={t("title")} />
      {!answer?.ok ? (
        <LedgerPanelStatus state={waitingFor(answer)} label={t("loading")} />
      ) : answer.value.items.length ? (
        <RoadParts road={answer.value} clock={clock} onOpen={onOpen} />
      ) : (
        // Those that are read may be none that somebody is asked about.
        <EmptyState title={t(answer.value.more ? "tooMany" : "none")} />
      )}
    </>
  );
}

/** The customers of a truck. With one there is nothing to choose. */
function OneTruck({
  warehouseId,
  clock,
  truckId,
  onOpen,
}: ListProps & { readonly truckId: string }) {
  const t = useTranslations("PalletsFloor.road");
  const moment = useMoment(clock.today);
  const answer = useQuery(arrivalRefs.truck, {
    warehouseId,
    shipmentId: truckId,
  });
  const truck = answer?.ok ? answer.value : undefined;
  const [first, second] = truck?.sendings ?? [];
  if (first && !second)
    return (
      <SendingView
        warehouseId={warehouseId}
        clock={clock}
        sendingId={first.id}
      />
    );
  return (
    <>
      <PackHeader
        title={truck ? t("truck", { number: truck.number }) : t("title")}
        meta={
          truck && truck.leftAt !== null
            ? t("left", { time: moment(truck.leftAt) })
            : undefined
        }
        parent={ROUTES.palletArrival}
      />
      {!answer?.ok ? (
        <LedgerPanelStatus state={waitingFor(answer)} label={t("loading")} />
      ) : truck?.sendings.length ? (
        <TruckStops sendings={truck.sendings} clock={clock} onOpen={onOpen} />
      ) : (
        <Notice title={t("gone")} />
      )}
    </>
  );
}
