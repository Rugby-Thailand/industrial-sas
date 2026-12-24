"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { useCan } from "@/hooks/useCan";
import { shipmentRefs, type ShipmentPage } from "@/lib/convex/stockApi";
import {
  blockedBy,
  roundPieces,
} from "../../../../convex/model/stock/shipping";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { ScanField, type ScanAnswer } from "../parts/ScanField";
import { TaskFailure } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { GOING_OUT } from "../parts/address";
import { TextLine } from "../parts/fields";
import { LoadRow, type LoadPallet, type Ticks } from "./LoadRow";
import { MayDo, WithShipment } from "./records";
import { palletIn } from "./scanned";
import { ShipmentClosed } from "./ShipmentPage";
import { StopRows } from "./StopList";
import { useHeld } from "../parts/useHeld";
import { useTradeWords } from "./useTradeWords";
import { useShowOnce, useWalk } from "./useWalk";
import { WaitingArea } from "./WaitingArea";

/** Loading the truck. It can be left and continued, also by somebody else. */
export function LoadPage({ id }: { readonly id: string | undefined }) {
  const t = useTranslations("StockTrade.load");
  return (
    <MayDo right="handleGoods" title={t("title")} parent={GOING_OUT}>
      <WithShipment id={id} title={t("title")}>
        {(shipment) => <Loading key={shipment.id} shipment={shipment} />}
      </WithShipment>
    </MayDo>
  );
}

const NOTHING_ASKED: ReadonlyMap<string, boolean> = new Map();

function Loading({ shipment: live }: { readonly shipment: ShipmentPage }) {
  /** Null: as it was planned. */
  const [reference, setReference] = useState<string | null>(null);
  const task = useStockTask(shipmentRefs.send, {
    dirty: reference !== null && reference.trim() !== (live.reference ?? ""),
    reset: () => setReference(null),
  });
  // Once it has left it is closed; until the page is, it stays as it was.
  const shipment = useHeld(live, task.busy);
  return shipment.status === "PLANNED" ? (
    <LoadForm
      shipment={shipment}
      task={task}
      reference={reference ?? shipment.reference ?? ""}
      onReference={setReference}
    />
  ) : (
    <ShipmentClosed shipment={shipment} />
  );
}

function LoadForm({
  shipment,
  task,
  reference,
  onReference,
}: {
  readonly shipment: ShipmentPage;
  readonly task: ReturnType<typeof useStockTask<typeof shipmentRefs.send>>;
  readonly reference: string;
  readonly onReference: (typed: string) => void;
}) {
  const t = useTranslations("StockTrade.load");
  const words = useWords();
  const trade = useTradeWords();
  const { errorText } = useStockTexts();
  const { warehouseId, board, today, open, back, tell } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const { scanLabels } = board.rules;
  const { stock } = board;
  const { pallets, short } = shipment;
  const [keep, setKeep] = useState(true);
  const [scanFirst, setScanFirst] = useState(false);
  const [ticks] = useState<Ticks>(() => new Map());
  const [asked, setAsked] = useState(NOTHING_ASKED);
  const onAsked = useCallback(
    (id: string, on: boolean | null) =>
      setAsked((before) => {
        if ((before.get(id) ?? null) === on) return before;
        const next = new Map(before);
        if (on === null) next.delete(id);
        else next.set(id, on);
        return next;
      }),
    [],
  );

  /** On the truck, with what is being saved. */
  const loaded = useMemo(
    () =>
      new Set<string>(
        pallets.flatMap(({ id, loadedAt }) =>
          (asked.get(id) ?? loadedAt !== null) ? [id] : [],
        ),
      ),
    [pallets, asked],
  );
  const staysFor = (pallet: LoadPallet): string | null => {
    const values = { pallet: pallet.code };
    if (pallet.move === "moving") return errorText("PALLET_IN_HAND", values);
    if (pallet.place === "") return errorText("PALLET_NOT_IN_A_SPOT", values);
    if (pallet.hold !== null) return errorText("PALLET_ON_HOLD", values);
    if (pallet.expiresOn !== null && pallet.expiresOn < today)
      return errorText("PALLET_EXPIRED", values);
    return pallet.onTop
      ? t("under", { ...values, top: pallet.onTop.code })
      : null;
  };
  const refusalOf = (pallet: LoadPallet): string | null => {
    const why = staysFor(pallet);
    if (why) return why;
    const placed = stock.pallets.get(pallet.id);
    const top = placed && blockedBy(placed.at, placed.seat, loaded);
    return top
      ? errorText("PALLET_ON_TOP", { pallet: pallet.code, top: top.code })
      : null;
  };
  const staying = pallets.filter((pallet) => staysFor(pallet) !== null);

  const readLabel = (text: string): ScanAnswer => {
    const pallet = palletIn(pallets, text);
    if (!pallet)
      return { text: errorText("PALLET_NOT_IN_SHIPMENT"), refused: true };
    if (loaded.has(pallet.id))
      return { text: t("alreadyLoaded", { pallet: pallet.code }) };
    const why = refusalOf(pallet);
    if (why) return { text: why, refused: true };
    setScanFirst(false);
    ticks.get(pallet.id)?.(true, "SCAN");
    return { text: t("nowLoaded", { pallet: pallet.code }) };
  };

  const walk = useWalk(pallets);
  useShowOnce(walk.route.stops);
  const filter = useMemo(
    () => ({
      places: new Set(pallets.map(({ place }) => place)),
      pallets: new Set<string>(pallets.map(({ id }) => id)),
    }),
    [pallets],
  );
  const route = useMemo(
    () => ({
      ...walk.route,
      done: new Set(
        walk.stops.flatMap(({ code, items }) =>
          items.every(({ id }) => loaded.has(id)) ? [code] : [],
        ),
      ),
    }),
    [walk, loaded],
  );
  const read = useRef(readLabel);
  useEffect(() => {
    read.current = readLabel;
  });
  useMapLayer(
    useMemo(
      () => ({
        filter,
        route,
        // A hand scanner types anywhere, so its answer is a message.
        onCode(text) {
          tell({ text: read.current(text).text });
          return true;
        },
      }),
      [filter, route, tell],
    ),
  );

  const count = loaded.size;
  const leaving = pallets.filter(({ id }) =>
    count ? loaded.has(id) : !staying.some((pallet) => pallet.id === id),
  );
  const others = pallets.length - leaving.length;
  const said = {
    count: leaving.length,
    pieces: words.pieces(
      roundPieces(leaving.reduce((sum, { pieces }) => sum + pieces, 0)),
    ),
  };
  function ship() {
    if (scanLabels && !count) {
      setScanFirst(true);
      return;
    }
    const note = reference.trim();
    task.send(
      {
        warehouseId,
        shipmentId: shipment.id,
        palletIds: leaving.map(({ id }) => id),
        rest: keep ? "KEEP" : "DROP",
        ...(note ? { reference: note } : {}),
      },
      shipment.to
        ? t(shipment.to.kind === "BUILDING" ? "sentTo" : "shippedTo", {
            ...said,
            name: shipment.to.name,
          })
        : t("shipped", said),
      // What follows is its delivery note.
      ({ dispatchId }) =>
        dispatchId
          ? open({ at: "sent", id: dispatchId }, { replace: true })
          : back(GOING_OUT),
    );
  }

  return (
    <PanelPage
      title={trade.nameOf(shipment)}
      facts={words.line(
        words.day(shipment.leavesOn),
        shipment.reference ?? shipment.number,
      )}
      side={
        mayPlan ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => open({ at: "ship", id: shipment.id })}
          >
            {t("change")}
          </Button>
        ) : null
      }
      parent={{ at: "shipment", id: shipment.id }}
      // Not a form: a scanner ends with Enter, and that must not send the truck.
      foot={
        <Button
          type="button"
          onClick={ship}
          pending={task.busy}
          disabled={asked.size > 0 || leaving.length === 0}
        >
          {t("ship", { count: leaving.length })}
        </Button>
      }
    >
      <p role="status" className="text-sm font-semibold tabular-nums">
        {count === pallets.length && count > 0
          ? t("allLoaded")
          : t("progress", { count, total: pallets.length })}
      </p>
      <ScanField
        label={t(scanLabels ? "scanEach" : "scanOrTick")}
        hint={t("scanHint")}
        onCode={readLabel}
        keepOpen
      />
      <WaitingArea shipment={shipment} />
      <StopRows walk={walk}>
        {(pallet) => (
          <LoadRow
            key={pallet.id}
            shipmentId={shipment.id}
            pallet={pallet}
            scanOnly={scanLabels}
            stays={staysFor(pallet)}
            refusalOf={refusalOf}
            ticks={ticks}
            onAsked={onAsked}
          />
        )}
      </StopRows>
      {short.length ? (
        <p className="text-sm text-warning">
          {t("stillShort", { what: trade.lines(short) })}
        </p>
      ) : null}
      {others > 0 || short.length ? (
        <CheckboxField
          checked={keep}
          onChange={(event) => setKeep(event.target.checked)}
          label={
            others > 0 ? t("keepOthers", { count: others }) : t("keepOpen")
          }
          description={t(others > 0 ? "othersFree" : "closedAfter")}
        />
      ) : null}
      <TextLine
        label={t("reference")}
        value={reference}
        onValueChange={onReference}
        error={task.errorOf("reference")}
      />
      {staying.length ? (
        <p className="text-xs leading-4 text-muted">
          {t("cannotLeave", { count: staying.length })}
        </p>
      ) : null}
      {scanFirst ? (
        <p role="alert" className="text-sm text-danger">
          {errorText("SCAN_THE_PALLETS")}
        </p>
      ) : null}
      <TaskFailure task={task} />
    </PanelPage>
  );
}
