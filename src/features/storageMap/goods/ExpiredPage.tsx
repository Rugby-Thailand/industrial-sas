"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { lotRefs, palletRefs } from "@/lib/convex/stockApi";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { blockedBy } from "../../../../convex/model/stock/leave";
import {
  isExpired,
  roundPieces,
} from "../../../../convex/model/stock/shipping";
import type { Board } from "../data/useBoard";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { Group } from "../parts/Group";
import { TickRow } from "../parts/TickRow";
import { useWords } from "../parts/useWords";
import { inParts } from "../parts/inParts";
import { TaskState, useSaid } from "../parts/TaskParts";
import { useHeldDesk, useParts } from "../parts/useParts";

interface ExpiredLot {
  /** The product and the lot. */
  readonly key: string;
  readonly productId: string;
  readonly code: string;
  readonly expires: string;
  readonly pallets: readonly BoardPallet[];
}
const NOTHING: ReadonlySet<string> = new Set();
const keyOf = (productId: string, lot: string) => `${productId}|${lot}`;

/** Pallets of this building past their date, by lot, the oldest first. */
function expiredLots(
  { stock, unplaced }: Board,
  today: string,
): readonly ExpiredLot[] {
  const lots = new Map<string, BoardPallet[]>();
  const all = [
    ...[...stock.pallets.values()].map(({ pallet }) => pallet),
    ...unplaced.waiting.filter(({ id }) => !stock.pallets.has(id)),
  ];
  for (const pallet of all) {
    if (!isExpired(pallet, today)) continue;
    const key = keyOf(pallet.productId, pallet.lot);
    lots.set(key, [...(lots.get(key) ?? []), pallet]);
  }
  return [...lots]
    .map(([key, pallets]) => ({
      key,
      productId: pallets[0]!.productId,
      code: pallets[0]!.lot,
      expires: pallets[0]!.expires!,
      pallets,
    }))
    .sort((a, b) => (a.expires < b.expires ? -1 : 1));
}

/** Expired lots: correct a wrong date, or write them off. */
export function ExpiredPage() {
  const t = useTranslations("StockGoods.expired");
  const words = useWords();
  const said = useSaid();
  const { eventText, errorText } = useStockTexts();
  const { warehouseId, building, today, open } = useDesk();
  const mayApprove = useCan("stock", "approveStock");
  const [ticked, setTicked] = useState(NOTHING);
  const [asks, setAsks] = useState(false);
  const task = useParts(palletRefs.takeOut);
  const { board } = useHeldDesk(task.busy);
  const lots = useMemo(() => expiredLots(board, today), [board, today]);
  // Pallets only have the code of their lot; its page needs the record.
  const codes = lots.flatMap(({ code }) => code || []);
  const answer = useQuery(
    lotRefs.ids,
    codes.length ? { warehouseId, codes } : "skip",
  );
  const idOf = useMemo(
    () =>
      new Map(
        (answer?.ok ? answer.value : []).map(({ id, code, productId }) => [
          keyOf(productId, code),
          id,
        ]),
      ),
    [answer],
  );
  const legend = t("lit");
  useMapLayer(
    useMemo(() => {
      const ids = new Set(
        lots.flatMap(({ pallets }) => pallets.map(({ id }) => id)),
      );
      const places = new Set(
        [...ids].flatMap(
          (id) => board.stock.pallets.get(id)?.at.place.code ?? [],
        ),
      );
      return places.size && !board.stock.loading
        ? { filter: { places, pallets: ids }, legend }
        : null;
    }, [lots, board, legend]),
  );

  const chosen = lots.filter(({ key }) => ticked.has(key));
  const levelOf = ({ id }: BoardPallet) =>
    board.stock.pallets.get(id)?.seat.l ?? 0;
  // Taken from the top of the stacks, so no part leaves one without its foot.
  const pallets = chosen
    .flatMap((lot) => lot.pallets)
    .sort((a, b) => levelOf(b) - levelOf(a));
  /** Booked, kept a place for, or on their way to another spot. */
  const stuck = pallets.filter((pallet) => {
    const seat = board.stock.pallets.get(pallet.id)?.seat;
    return (
      pallet.shipmentId !== undefined ||
      seat?.move !== undefined ||
      seat?.state === "reserved"
    );
  });
  const under = pallets.length
    ? blockedBy(board.stock.places, new Set(pallets.map(({ id }) => id)))
    : null;
  const pieces = roundPieces(
    pallets.reduce((sum, pallet) => sum + pallet.pieces, 0),
  );
  const oneProduct = new Set(pallets.map(({ productId }) => productId));
  const amount = words.pieces(
    pieces,
    oneProduct.size === 1 ? [...oneProduct][0] : undefined,
  );
  if (board.stock.loading || board.unplacedLoading)
    return (
      <PanelPage title={t("title")} parent={HOME}>
        <LedgerPanelStatus state={{ kind: "LOADING" }} />
      </PanelPage>
    );

  function writeOff() {
    setAsks(false);
    task.run(
      inParts(pallets.map(({ id }) => id)).map((palletIds) => ({
        ids: palletIds,
        content: {
          warehouseId,
          buildingId: building.id,
          palletIds,
          reason: "EXPIRED",
        },
      })),
      eventText({
        key: "pallets.takenOut",
        values: { ...said(pallets), note: "" },
      }),
      { stay: true, then: () => setTicked(NOTHING) },
    );
  }
  return (
    <PanelPage
      title={t("title")}
      facts={building.name}
      parent={HOME}
      foot={
        mayApprove && lots.length ? (
          <Button
            type="button"
            variant="destructive"
            pending={task.busy}
            disabled={!pallets.length || stuck.length > 0 || under !== null}
            onClick={() => setAsks(true)}
          >
            {pallets.length
              ? t("writeOff", { count: pallets.length })
              : t("writeOffNone")}
          </Button>
        ) : null
      }
    >
      {lots.length ? (
        <>
          <p className="text-sm text-muted">{t("help")}</p>
          <Group
            title={t("lots")}
            items={lots}
            keyOf={({ key }) => key}
            first={30}
          >
            {(lot) => {
              const id = idOf.get(lot.key);
              const name = lot.code || t("noLot");
              return (
                <TickRow
                  title={words.product(lot.productId)}
                  facts={words.line(
                    lot.code ? t("lot", { lot: lot.code }) : t("noLot"),
                    t("expiredOn", { day: words.day(lot.expires) }),
                    words.pallets(lot.pallets.length),
                    words.pieces(
                      roundPieces(
                        lot.pallets.reduce((sum, one) => sum + one.pieces, 0),
                      ),
                      lot.productId,
                    ),
                  )}
                  checked={ticked.has(lot.key)}
                  disabled={!mayApprove || task.busy}
                  onCheckedChange={(on) => {
                    const next = new Set(ticked);
                    if (on) next.add(lot.key);
                    else next.delete(lot.key);
                    setTicked(next);
                    task.clear();
                  }}
                  {...(id === undefined
                    ? {}
                    : {
                        onOpen: () => open({ at: "lot", id }),
                        openLabel: t("open", { lot: name }),
                      })}
                  footer={
                    mayApprove && id !== undefined ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={t("correctOf", { lot: name })}
                        disabled={task.busy}
                        onClick={() => open({ at: "lotEdit", id })}
                      >
                        {t("correct")}
                      </Button>
                    ) : null
                  }
                />
              );
            }}
          </Group>
          {stuck.length ? (
            <Notice
              tone="warning"
              title={t("stuck", { count: stuck.length })}
            />
          ) : under ? (
            <Notice
              tone="warning"
              title={errorText("ON_TOP", {
                top: under.top.code,
                pallet: under.pallet.code,
              })}
            />
          ) : null}
        </>
      ) : (
        <EmptyState title={t("none")} />
      )}
      <TaskState task={task} />
      <ConfirmDialog
        open={asks}
        onOpenChange={setAsks}
        title={t("confirm", { amount })}
        description={t("confirmHelp", { count: pallets.length })}
        cancelLabel={t("goBack")}
        confirmLabel={t("writeOffNone")}
        pendingLabel={t("writeOffNone")}
        tone="destructive"
        onConfirm={writeOff}
      />
    </PanelPage>
  );
}
