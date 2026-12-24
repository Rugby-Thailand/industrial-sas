"use client";

import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { ListRow } from "@/components/ui/ListRow";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useCan } from "@/hooks/useCan";
import {
  shipmentRefs,
  type ShipmentPage as Shipment,
} from "@/lib/convex/stockApi";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { GOING_OUT } from "./address";
import { WithShipment } from "./OnePage";
import { ShipmentPapers } from "./Papers";
import { whatCanLeave } from "./shipDraft";
import { StopList } from "./StopList";
import { useHeld } from "./useHeld";
import { useTradeWords } from "./useTradeWords";
import { useShowOnce, useWalk } from "./useWalk";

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
  const planned = shipment.status === "PLANNED";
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
      facts={words.line(
        words.day(shipment.leavesOn),
        shipment.reference ?? shipment.number,
        words.pallets(pallets.length),
        words.pieces(shipment.pieces),
      )}
      side={
        shipment.late ? (
          <StatusBadge
            compact
            tone="warning"
            label={trade.late(shipment.leavesOn)}
          />
        ) : null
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
        <p className="text-sm">
          {t("loaded", { count: loaded, total: pallets.length })}
        </p>
      ) : null}
      <StopList walk={walk} />
      <SentParts shipment={shipment} />
      <ShipmentPapers shipment={shipment} walk={walk} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-xs leading-4 text-muted">
          {t("plannedBy", {
            name: shipment.by.name,
            when: words.moment(shipment.createdAt),
          })}
        </p>
        {mayPlan ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-mr-2 text-danger"
            onClick={onCancel}
          >
            {t("cancel")}
          </Button>
        ) : null}
      </div>
    </PanelPage>
  );
}

/** What it misses, and one press to add it once there is some. */
function Short({ shipment }: { readonly shipment: Shipment }) {
  const t = useTranslations("StockTrade.out");
  const trade = useTradeWords();
  const { warehouseId, board, today } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const fill = useStockTask(shipmentRefs.fill);
  const { short, id, pallets } = shipment;
  const { places } = board.stock;
  const canFill = useMemo(() => {
    const taken = new Set<string>(pallets.map((pallet) => pallet.id));
    return short.some(
      ({ product, unit }) =>
        whatCanLeave(places, {
          productId: product.productId,
          shipmentId: id,
          today,
          taken,
        }).pallets > 0 ||
        // The rest of a pallet that leaves only in part.
        (unit === "PIECES" &&
          pallets.some(
            (pallet) =>
              pallet.part &&
              !pallet.byHand &&
              pallet.product.productId === product.productId,
          )),
    );
  }, [short, places, pallets, id, today]);
  if (!short.length) return null;
  return (
    <>
      <Notice
        tone="warning"
        title={t("short", { what: trade.lines(short) })}
        action={
          mayPlan && canFill ? (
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

/** It left or was cancelled, perhaps while somebody had it open. */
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
      <Notice
        tone={shipment.status === "SENT" ? "success" : "neutral"}
        title={t(shipment.status === "SENT" ? "hasLeft" : "wasCancelled")}
      />
      <SentParts shipment={shipment} />
    </PanelPage>
  );
}
