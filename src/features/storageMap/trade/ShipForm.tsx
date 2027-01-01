"use client";

import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useMemo, useState } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import { shipmentRefs, type ShipmentPage } from "@/lib/convex/stockApi";
import {
  DayField,
  type StockDone,
  TextLine,
  useStockTexts,
} from "@/features/storageKit";
import { roundPieces } from "../../../../convex/model/stock/shipping";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage } from "../desk/pages";
import { Group } from "../parts/Group";
import { TaskFailure } from "../parts/TaskFoot";
import { usePalletWords } from "../parts/usePalletWords";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { GOING_OUT } from "../parts/address";
import {
  lacksAmount,
  newLine,
  partyOf,
  wantedLines,
  type DraftLine,
  type ShipDraft,
} from "./shipDraft";
import { ShipLine, useStoredHere } from "./ShipLine";
import { ShipTo } from "./ShipTo";
import { StopList } from "./StopList";
import { useByHandPick } from "./useByHandPick";
import { useHeld } from "../parts/useHeld";
import { useByHand, useShipPick } from "./useShipPick";
import { useTradeWords } from "../parts/useTradeWords";
import { useShowOnce } from "../parts/useShowOnce";
import { useWalk } from "./useWalk";

const MOST_PRODUCTS = 20;
const NOBODY: ReadonlySet<string> = new Set();
const NO_CODES: readonly string[] = [];
const NO_SIGNS: readonly never[] = [];

/**
 * What leaves, for whom and when. The pallets are picked while it is filled
 * in, and the map shows them with the way to walk. An untouched form follows
 * what somebody else changes meanwhile.
 */
export function ShipForm({
  initial,
  shipment,
}: {
  readonly initial: ShipDraft;
  /** The one that is changed. */
  readonly shipment?: ShipmentPage;
}) {
  const t = useTranslations("StockTrade.ship");
  const words = useWords();
  const trade = useTradeWords();
  const { errorText } = useStockTexts();
  const { warehouseId, building, board, today, open, back, setPicked } =
    useDesk();
  const mayLoad = useCan("stock", "handleGoods");
  const [draft, setDraft] = useState<ShipDraft | null>(null);
  const [tried, setTried] = useState(false);
  const startAgain = () => setDraft(null);
  const task = useStockTask(shipmentRefs.save, {
    dirty: draft !== null,
    reset: startAgain,
  });
  const form = draft ?? initial;
  const edit = useCallback(
    (part: Partial<ShipDraft>) =>
      setDraft((now) => ({ ...(now ?? initial), ...part })),
    [initial],
  );
  const change = (part: Partial<ShipDraft>) => {
    edit(part);
    task.clear();
  };
  const shipmentId = shipment?.id;

  const wanted = useMemo(() => wantedLines(form.lines), [form.lines]);
  const hand = useHeld(useByHand(form.byHand, shipmentId), task.busy);
  const byHand = hand.asked;
  const live = useShipPick({
    lines: wanted,
    byHand,
    shipmentId,
    toBuilding: form.to?.kind === "BUILDING",
    customerId: form.to?.kind === "CUSTOMER" ? form.to.customerId : undefined,
  });
  const pick = useHeld(live, task.busy);
  const { pallets, short } = pick;
  const blocked = short.length > 0 && board.rules.shortShipments === "BLOCK";

  const walk = useWalk(pallets);
  // Another product is somewhere else. A pallet picked on the map is not.
  const about = wanted.map(({ productId }) => productId).join();
  useShowOnce(
    pick.waits || (!about && !initial.byHand.length)
      ? NO_CODES
      : walk.route.stops,
    about,
  );
  const filter = useMemo(
    () =>
      pallets.length
        ? {
            places: new Set(pallets.map(({ place }) => place)),
            pallets: new Set<string>(pallets.map(({ id }) => id)),
          }
        : undefined,
    [pallets],
  );
  const picking = useByHandPick({
    byHand: form.byHand,
    onByHand: useCallback((next) => edit({ byHand: next }), [edit]),
    booked: filter?.pallets ?? NOBODY,
    shipmentId,
  });
  const { onPick, onCode } = picking;
  const legend = t("mapHelp");
  useMapLayer(
    useMemo(
      () => ({ filter, route: walk.route, legend, onPick, onCode }),
      [filter, walk.route, legend, onPick, onCode],
    ),
  );

  const stored = useStoredHere();
  const taken = useMemo<ReadonlySet<string>>(() => new Set(byHand), [byHand]);
  const setLine = (next: DraftLine) =>
    change({
      lines: form.lines.map((line) => (line.key === next.key ? next : line)),
    });
  const addLine = () =>
    change({
      lines: [
        ...form.lines,
        newLine(Math.max(-1, ...form.lines.map(({ key }) => key)) + 1, null),
      ],
    });
  /** What the system picked for a product, without what somebody picked. */
  const bookedOf = (productId: string | null) => {
    const mine = pallets.filter(
      (pallet) => !pallet.byHand && pallet.product.productId === productId,
    );
    return {
      pallets: mine.length,
      pieces: roundPieces(mine.reduce((sum, { pieces }) => sum + pieces, 0)),
    };
  };

  const nothing = wanted.length === 0 && byHand.length === 0;
  const emptyAmount = form.lines.some(lacksAmount);
  const ready = !nothing && !emptyAmount && form.leavesOn !== "";
  function save(then?: (done: StockDone) => void) {
    setTried(true);
    if (!ready || task.busy) return;
    const to = partyOf(form.to);
    const reference = form.reference.trim();
    task.send(
      {
        warehouseId,
        buildingId: building.id,
        ...(shipmentId === undefined ? {} : { shipmentId }),
        ...(to ? { to } : {}),
        leavesOn: form.leavesOn,
        ...(reference ? { reference } : {}),
        lines: wanted,
        byHand,
        // The page says what is missing, so saving means that is all right.
        // While it still looks, the server answers with what is missing.
        acceptShort: short.length > 0 && !pick.waits,
        ...(form.rev === undefined ? {} : { rev: form.rev }),
      },
      t(shipment ? "changed" : "planned", {
        count: pick.waits ? 0 : pallets.length,
      }),
      (done) => {
        setPicked(NOBODY);
        if (then) then(done);
        else back(GOING_OUT);
      },
    );
  }
  const load = (id: string): DeskPage => ({ at: "load", id });
  const startLoading = () => {
    // Nothing to save: only go on.
    if (shipment && !draft) open(load(shipment.id), { replace: true });
    else save(({ documentId }) => open(load(documentId), { replace: true }));
  };
  const leavesNow = form.leavesOn !== "" && form.leavesOn <= today;

  return (
    <PanelPage
      title={t(shipment ? "changeTitle" : "title")}
      facts={
        pallets.length
          ? words.line(
              shipment && (shipment.reference ?? shipment.number),
              words.pallets(pallets.length),
              words.pieces(
                roundPieces(
                  pallets.reduce((sum, { pieces }) => sum + pieces, 0),
                ),
              ),
            )
          : (shipment?.reference ?? shipment?.number)
      }
      parent={shipment ? { at: "shipment", id: shipment.id } : GOING_OUT}
      onSubmit={() => save()}
      foot={
        <>
          <Button
            type="submit"
            variant={mayLoad && leavesNow ? "outline" : "default"}
            pending={task.busy}
          >
            {t(shipment ? "save" : "saveForLater")}
          </Button>
          {mayLoad ? (
            <Button
              type="button"
              variant={leavesNow ? "default" : "outline"}
              disabled={task.busy}
              onClick={startLoading}
            >
              {t("startLoading")}
            </Button>
          ) : null}
        </>
      }
    >
      {form.lines.map((line) => (
        <ShipLine
          key={line.key}
          line={line}
          onChange={setLine}
          onRemove={
            form.lines.length > 1 || byHand.length
              ? () =>
                  change({
                    lines: form.lines.filter(({ key }) => key !== line.key),
                  })
              : undefined
          }
          stored={stored}
          used={new Set(form.lines.flatMap(({ productId }) => productId ?? []))}
          taken={taken}
          shipmentId={shipmentId}
          unfinished={
            form.to?.kind === "BUILDING" ? NO_SIGNS : board.rules.nextSigns
          }
          booked={bookedOf(line.productId)}
          hold={task.busy}
          productError={
            tried && nothing && line === form.lines[0]
              ? t("chooseProduct")
              : undefined
          }
          error={tried && lacksAmount(line) ? t("howMany") : undefined}
        />
      ))}
      <ByHand
        hand={hand}
        onRemove={(id) =>
          change({ byHand: form.byHand.filter((one) => one !== id) })
        }
      />
      {form.lines.length < MOST_PRODUCTS &&
      form.lines.every(({ productId }) => productId !== null) ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-3 dense:-ml-2"
          onClick={addLine}
        >
          <Plus aria-hidden="true" />
          {t(form.lines.length ? "addAnother" : "addProduct")}
        </Button>
      ) : null}

      <ShipTo
        value={form.to}
        onValueChange={(to) => change({ to })}
        error={task.errorOf("to")}
      />
      <div className="grid grid-cols-2 items-start gap-3">
        <DayField
          label={t("leavesOn")}
          value={form.leavesOn}
          min={initial.leavesOn < today ? initial.leavesOn : today}
          onValueChange={(leavesOn) => change({ leavesOn })}
          error={
            tried && form.leavesOn === ""
              ? t("chooseDay")
              : task.errorOf("leavesOn")
          }
        />
        <TextLine
          label={t("reference")}
          value={form.reference}
          onValueChange={(reference) => change({ reference })}
          error={task.errorOf("reference")}
        />
      </div>

      {pick.denied === undefined ? null : (
        <LedgerPanelStatus state={{ kind: "DENIED", requestId: pick.denied }} />
      )}
      {short.length ? (
        <Notice
          tone="warning"
          title={t("short", { what: trade.lines(short) })}
          body={
            blocked
              ? errorText("SHORT_BLOCKED", { products: short.length })
              : t("shortHelp")
          }
        />
      ) : null}
      {pick.refusal && !hand.coming ? (
        <Notice
          tone="danger"
          title={errorText(pick.refusal.code, pick.refusal.values)}
        />
      ) : null}
      <div
        aria-busy={pick.waits}
        className={pick.waits ? "opacity-60" : undefined}
      >
        <StopList walk={walk} />
      </div>
      {pick.cut ? (
        <p className="text-xs leading-4 text-muted">{t("cut")}</p>
      ) : null}
      {task.failure?.code === "PLAN_CHANGED_MEANWHILE" ? (
        <Notice
          tone="danger"
          role="alert"
          title={task.failure.message}
          action={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                task.clear();
                startAgain();
              }}
            >
              {t("loadNewest")}
            </Button>
          }
        />
      ) : (
        <TaskFailure task={task} />
      )}
    </PanelPage>
  );
}

function ByHand({
  hand,
  onRemove,
}: {
  readonly hand: ReturnType<typeof useByHand>;
  readonly onRemove: (palletId: string) => void;
}) {
  const t = useTranslations("StockTrade.ship");
  const { factsOf } = usePalletWords();
  const { leaving, leftOut, coming } = hand;
  return (
    <>
      {coming ? (
        <p role="status" className="text-xs leading-4 text-muted">
          {t("byHandComing", { count: coming })}
        </p>
      ) : null}
      <Group
        title={t("byHand")}
        items={leaving}
        keyOf={({ pallet }) => pallet.id}
      >
        {({ pallet, at }) => (
          <ListRow
            title={pallet.code}
            facts={factsOf(pallet, { product: true, place: at.place.code })}
            actions={
              <IconButton
                variant="ghost"
                label={t("leaveOut", { pallet: pallet.code })}
                className="text-muted [--button-height:2.25rem]"
                onClick={() => onRemove(pallet.id)}
              >
                <X aria-hidden="true" />
              </IconButton>
            }
          />
        )}
      </Group>
      {leftOut.length ? (
        <Notice
          tone="warning"
          title={t("leftOut", { count: leftOut.length })}
          layout="panel"
        >
          <ul>
            {leftOut.map(({ id, why }) => (
              <li key={id}>{why}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
    </>
  );
}
