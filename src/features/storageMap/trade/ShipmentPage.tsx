"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { ListRow } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { palletLoadPath } from "@/lib/storageMapPaths";
import {
  shipmentRefs,
  type ShipmentPage as Shipment,
} from "@/lib/convex/stockApi";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { DueDay } from "../parts/Late";
import { Person } from "../parts/Person";
import { Ring } from "../parts/Ring";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { GOING_OUT } from "../parts/address";
import { canFill } from "../parts/canLeave";
import { WithShipment } from "./records";
import { ShipmentTiles } from "./Papers";
import { StopList } from "./StopList";
import { useHeld } from "../parts/useHeld";
import { useTradeWords } from "../parts/useTradeWords";
import { useShowOnce } from "../parts/useShowOnce";
import { useWalk } from "./useWalk";

/** One planned shipment to read: what to fetch, its papers, and what is next. */
export function ShipmentPage({ id }: { readonly id: string | undefined }) {
  const t = useTranslations("StockTrade.shipment");
  return (
    <WithShipment id={id} title={t("title")}>
      {(shipment) => <OneShipment key={shipment.id} shipment={shipment} />}
    </WithShipment>
  );
}

function OneShipment({ shipment: live }: { readonly shipment: Shipment }) {
  const t = useTranslations("StockTrade.shipment");
  const trade = useTradeWords();
  const { warehouseId, back } = useDesk();
  const cancel = useStockTask(shipmentRefs.cancel);
  const shipment = useHeld(live, cancel.busy);
  const [asking, setAsking] = useState(false);
  const dialog = useRef<DialogCompletionHandle>(null);
  const planned = isPlannedHere(shipment);
  const name = trade.nameOf(shipment);
  return (
    <>
      {planned ? (
        <Planned shipment={shipment} onCancel={() => setAsking(true)} />
      ) : (
        <ShipmentClosed shipment={shipment} />
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={(open) => {
          setAsking(open);
          cancel.clear();
        }}
        completionRef={dialog}
        title={t("cancelTitle")}
        description={t("cancelHelp", { name })}
        cancelLabel={t("keepIt")}
        confirmLabel={t("cancelNow")}
        pendingLabel={t("cancelNow")}
        tone="destructive"
        pending={cancel.busy}
        error={cancel.failure?.message}
        onConfirm={() =>
          // The dialog closes first: it is a Back step of its own.
          cancel.send(
            { warehouseId, shipmentId: shipment.id },
            t("cancelled", { name }),
            () =>
              dialog.current?.complete(() => {
                setAsking(false);
                back(GOING_OUT);
              }),
          )
        }
      />
    </>
  );
}

function Planned({
  shipment,
  onCancel,
}: {
  readonly shipment: Shipment;
  readonly onCancel: () => void;
}) {
  const t = useTranslations("StockTrade.shipment");
  const words = useWords();
  const trade = useTradeWords();
  const { open } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const mayHandle = useCan("stock", "handleGoods");
  const { id, pallets, loaded } = shipment;
  const walk = useWalk(pallets);
  useShowOnce(walk.route.stops);
  const filter = useMemo(
    () => ({
      places: new Set(pallets.map(({ place }) => place)),
      pallets: new Set<string>(pallets.map((pallet) => pallet.id)),
    }),
    [pallets],
  );
  useMapLayer(
    useMemo(() => ({ filter, route: walk.route }), [filter, walk.route]),
  );
  return (
    <PanelPage
      title={trade.nameOf(shipment)}
      facts={
        <>
          <DueDay day={shipment.leavesOn} late={shipment.late} />
          {` · ${words.line(
            shipment.reference ?? shipment.number,
            words.pallets(pallets.length),
            words.pieces(shipment.pieces),
          )}`}
        </>
      }
      side={
        <>
          <Person
            name={shipment.by.name}
            said={t("plannedBy", {
              name: shipment.by.name,
              when: words.moment(shipment.createdAt),
            })}
          />
          {pallets.length ? (
            <Ring share={loaded / pallets.length}>
              {`${loaded}/${pallets.length}`}
            </Ring>
          ) : null}
        </>
      }
      parent={GOING_OUT}
      foot={
        <>
          {mayPlan ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => open({ at: "ship", id })}
            >
              {t("change")}
            </Button>
          ) : null}
          {mayHandle && pallets.length ? (
            <Button type="button" onClick={() => open({ at: "load", id })}>
              {t(loaded ? "goOn" : "load")}
            </Button>
          ) : null}
        </>
      }
    >
      <Short shipment={shipment} />
      {loaded ? (
        <p className="sr-only">
          {t("loaded", { count: loaded, total: pallets.length })}
        </p>
      ) : null}
      <StopList walk={walk} />
      <SentParts shipment={shipment} />
      <ShipmentTiles
        shipment={shipment}
        walk={walk}
        more={
          mayPlan && {
            icon: Trash2,
            label: t("cancelShort"),
            said: t("cancel"),
            danger: true,
            onPress: onCancel,
          }
        }
      />
    </PanelPage>
  );
}

/** What it misses, and one press to add it once there is some. */
function Short({ shipment }: { readonly shipment: Shipment }) {
  const t = useTranslations("StockMap.shipment");
  const trade = useTradeWords();
  const { warehouseId, board, today } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const fill = useStockTask(shipmentRefs.fill);
  const { short, id, pallets } = shipment;
  const parts = pallets.flatMap(({ part, byHand, product }) =>
    part && !byHand ? [product.productId] : [],
  );
  const canAdd = canFill(
    board.stock,
    { id, short, parts },
    today,
    shipment.to?.kind === "BUILDING" ? [] : board.rules.nextSigns,
  );
  if (!short.length) return null;
  return (
    <>
      <Notice
        tone="warning"
        title={t("short", { what: trade.lines(short) })}
        action={
          mayPlan && canAdd ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              pending={fill.busy}
              onClick={() =>
                fill.act(
                  { warehouseId, shipmentId: id },
                  t("filled", { name: trade.nameOf(shipment) }),
                )
              }
            >
              {t("fill")}
            </Button>
          ) : null
        }
      />
      <ErrorNotice message={fill.failure?.message ?? null} />
    </>
  );
}

/** What of it left before. */
function SentParts({ shipment }: { readonly shipment: Shipment }) {
  const t = useTranslations("StockTrade.shipment");
  const words = useWords();
  const { open } = useDesk();
  return (
    <Group
      title={t("sentParts")}
      items={shipment.sent}
      keyOf={(part) => part.id}
    >
      {(part) => (
        <ListRow
          title={part.number}
          facts={words.line(
            words.moment(part.sentAt),
            words.pieces(part.pieces),
          )}
          value={words.pallets(part.pallets)}
          onOpen={() => open({ at: "sent", id: part.id })}
        />
      )}
    </Group>
  );
}

/** One with stops is a truck that is planned and filled on its own pages. */
export const isPlannedHere = ({ status, hasStops }: Shipment) =>
  status === "PLANNED" && !hasStops;

/** It left, was cancelled or was not planned here. */
export function ShipmentClosed({ shipment }: { readonly shipment: Shipment }) {
  const t = useTranslations("StockTrade.shipment");
  const words = useWords();
  const trade = useTradeWords();
  return (
    <PanelPage
      title={trade.nameOf(shipment)}
      facts={words.line(
        words.day(shipment.leavesOn),
        shipment.reference ?? shipment.number,
      )}
      parent={GOING_OUT}
    >
      {shipment.status === "LOADING" || shipment.status === "PLANNED" ? (
        // It is filled on a page of its own.
        <Notice
          tone="accent"
          title={t(shipment.hasStops ? "hasStops" : "isLoading")}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={palletLoadPath(shipment.id)}>
                {t(shipment.status === "LOADING" ? "goOn" : "openTruck")}
              </Link>
            </Button>
          }
        />
      ) : (
        <Notice
          tone={shipment.status === "SENT" ? "success" : "neutral"}
          title={t(shipment.status === "SENT" ? "hasLeft" : "wasCancelled")}
        />
      )}
      <SentParts shipment={shipment} />
    </PanelPage>
  );
}
