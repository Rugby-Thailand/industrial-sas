"use client";

import { CircleCheck, Factory, Undo2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import { loadRefs, type LeftPage } from "@/lib/convex/stockApi";
import { mapPalletPath, palletArrivalPath } from "@/lib/storageMapPaths";
import { useState } from "react";
import { TruckPicture } from "./TruckPicture";
import { CustomerMark } from "./CustomerSign";
import { PackHeader } from "./PackHeader";
import { useMoment } from "./useMoment";

/** A truck that is gone: who got what, and what is still here for them. */
export function LeftScreen({
  leaving = false,
  warehouseId,
  truckId,
  today,
  onNext,
}: {
  readonly leaving?: boolean;
  readonly warehouseId: string;
  readonly truckId: string;
  readonly today: string;
  readonly onNext: () => void;
}) {
  const t = useTranslations("PalletsFloor.left");
  const [passed, setPassed] = useState(false);
  const moment = useMoment(today);
  const mayLoad = useCan("stock", "handleGoods");
  const takeBack = useStockCommand(loadRefs.takeBack);
  const answer = useQuery(loadRefs.left, {
    warehouseId,
    shipmentId: truckId,
    today,
  });
  if (!answer)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </>
    );
  if (!answer.ok)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: answer.requestId }}
        />
      </>
    );
  const page = answer.value;
  const arrivals = page?.sendings.map(({ arrival }) => arrival) ?? [];
  /** Somebody can still say what arrived, or did. */
  const asks = arrivals.some(({ can }) => can);
  const said = arrivals.some((one) => one.said);
  const toArrivals = (
    <Link href={palletArrivalPath(truckId)}>
      <Factory aria-hidden="true" />
      {t(asks ? "atCustomer" : "arrivals")}
    </Link>
  );
  return (
    <>
      <PackHeader
        title={t("title")}
        meta={
          page && page.leftAt !== null
            ? [moment(page.leftAt), page.by?.name].filter(Boolean).join(" · ")
            : undefined
        }
      />
      {leaving && page && !passed ? (
        <div
          aria-hidden="true"
          className="departing-truck hidden overflow-hidden"
          onAnimationEnd={(event) => {
            if (event.animationName === "clear-road") setPassed(true);
          }}
          onPointerDown={() => setPassed(true)}
        >
          <TruckPicture
            numbered={false}
            label={t("title")}
            pallets={Math.max(
              4,
              page.sendings.reduce((n, s) => n + s.pallets, 0),
            )}
            stops={page.sendings.map(({ customer, pallets }) => ({
              customer: customer ?? { colour: null },
              pallets,
              on: pallets,
            }))}
          />
        </div>
      ) : null}
      {page ? (
        <RowList flush>
          {page.sendings.map((sending) => (
            <Sending key={sending.id} sending={sending} moment={moment} />
          ))}
        </RowList>
      ) : (
        <Notice title={t("gone")} />
      )}
      <StickyActionBar placement="responsive">
        <ErrorNotice message={takeBack.failure?.message ?? null} />
        <div className="grid gap-2">
          {mayLoad && page && !page.earlier && !page.fixed ? (
            <Button
              variant="ghost"
              pending={takeBack.busy}
              onClick={() =>
                // The page follows: the truck is being filled again.
                takeBack.run({ warehouseId, shipmentId: truckId }, () => {})
              }
            >
              <Undo2 aria-hidden="true" />
              {t("undo")}
            </Button>
          ) : null}
          {said && !asks ? (
            <Button asChild variant="ghost">
              {toArrivals}
            </Button>
          ) : null}
          <Button
            {...(asks
              ? { variant: "outline" as const }
              : { className: "h-14 text-lg" })}
            disabled={takeBack.busy}
            onClick={onNext}
          >
            {t("next")}
          </Button>
          {asks ? (
            <Button asChild className="h-14 text-lg [&_svg]:size-5">
              {toArrivals}
            </Button>
          ) : null}
        </div>
      </StickyActionBar>
    </>
  );
}

function Sending({
  sending: { customer, pallets, palletId, here, toMake, closed, arrival },
  moment,
}: {
  readonly sending: LeftPage["sendings"][number];
  readonly moment: (at: number) => string;
}) {
  const t = useTranslations("PalletsFloor.left");
  const format = useFormatter();
  return (
    <ListRow
      {...(palletId === null ? {} : { href: mapPalletPath(palletId) })}
      leading={<CustomerMark customer={customer} />}
      title={customer?.name ?? t("noCustomer")}
      facts={
        arrival.said ? (
          <>
            {t("arrived", { pieces: arrival.said.pieces })} ·{" "}
            {moment(arrival.said.at)}
            {arrival.said.missing ? (
              <span className="font-medium text-danger">
                {" "}
                · {t("missing", { pieces: arrival.said.missing })}
              </span>
            ) : null}
          </>
        ) : (
          t("pallets", { count: pallets })
        )
      }
      status={
        !customer ? null : here > 0 ? (
          <span className="text-sm font-medium text-text">
            {t("still", { count: here })}
          </span>
        ) : toMake > 0 ? (
          <span className="text-sm text-muted">
            {t("toMake", { pieces: format.number(toMake) })}
          </span>
        ) : closed ? (
          <span className="inline-flex items-center gap-1 text-sm font-medium text-success">
            <CircleCheck aria-hidden="true" className="size-4" />
            {t("closed")}
          </span>
        ) : null
      }
    />
  );
}
