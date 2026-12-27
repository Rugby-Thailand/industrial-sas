"use client";

import { CircleCheck, Undo2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { loadRefs, type LeftPage } from "@/lib/convex/stockApi";
import { mapPalletPath } from "@/lib/storageMapPaths";
import { CustomerSign } from "./CustomerSign";
import { PackHeader } from "./PackHeader";
import { useMoment } from "./useMoment";

/** A truck that is gone: who got what, and what is still here for them. */
export function LeftScreen({
  warehouseId,
  truckId,
  today,
  onNext,
}: {
  readonly warehouseId: string;
  readonly truckId: string;
  readonly today: string;
  readonly onNext: () => void;
}) {
  const t = useTranslations("PalletsFloor.left");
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
      {page ? (
        <RowList flush>
          {page.sendings.map((sending) => (
            <Sending key={sending.id} sending={sending} />
          ))}
        </RowList>
      ) : (
        <Notice title={t("gone")} />
      )}
      <StickyActionBar placement="responsive">
        <ErrorNotice message={takeBack.failure?.message ?? null} />
        <div className="grid gap-2">
          {mayLoad && page && !page.earlier ? (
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
          <Button
            className="h-14 text-lg"
            disabled={takeBack.busy}
            onClick={onNext}
          >
            {t("next")}
          </Button>
        </div>
      </StickyActionBar>
    </>
  );
}

function Sending({
  sending: { customer, pallets, palletId, here, toMake, closed },
}: {
  readonly sending: LeftPage["sendings"][number];
}) {
  const t = useTranslations("PalletsFloor.left");
  const format = useFormatter();
  return (
    <ListRow
      {...(palletId === null ? {} : { href: mapPalletPath(palletId) })}
      leading={
        <span className="grid size-6 shrink-0 place-items-center">
          {customer ? <CustomerSign customer={customer} size={24} /> : null}
        </span>
      }
      title={customer?.name ?? t("noCustomer")}
      facts={t("pallets", { count: pallets })}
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
