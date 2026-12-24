"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/useCan";
import { moveRefs, palletRefs } from "@/lib/convex/stockApi";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { blockedBy } from "../../../../convex/model/stock/leave";
import type { PlacedPallet } from "../data/boardStock";
import type { Board } from "../data/useBoard";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { NothingHere } from "./NothingHere";
import { topFirst, withAllAbove } from "./plan";
import { inParts } from "../parts/inParts";
import { PlaceChoice, useChoiceFacts } from "./PlaceChoice";
import { Hint, MainButton, TaskState, useSaid } from "../parts/TaskParts";
import { useHeldDesk, useParts } from "../parts/useParts";
import { usePlaceChoice } from "./usePlaceChoice";

/** The ticked pallets, by what can happen to them. */
function usePicks(board: Board, picked: ReadonlySet<string>) {
  return useMemo(() => {
    const stored: PlacedPallet[] = [];
    const waiting: BoardPallet[] = [];
    const unplaced = new Map(
      board.unplaced.waiting.map((pallet) => [pallet.id as string, pallet]),
    );
    for (const id of picked) {
      const placed = board.stock.pallets.get(id);
      if (placed?.seat.state === "stored") stored.push(placed);
      else {
        const pallet = placed?.pallet ?? unplaced.get(id);
        if (pallet) waiting.push(pallet);
      }
    }
    const hasSize = ({ w, d, h }: BoardPallet) =>
      w !== null && d !== null && h !== null;
    return {
      stored: topFirst(stored),
      waiting,
      measured: {
        stored: topFirst(stored.filter(({ pallet }) => hasSize(pallet))),
        waiting: waiting.filter(hasSize),
      },
    };
  }, [board, picked]);
}

/** Pallets that wait, or that a spot is kept for, are put on one. */
export function PutPage({ start }: { readonly start?: string | undefined }) {
  const t = useTranslations("StockPlacing.put");
  const { eventText } = useStockTexts();
  const { building, warehouseId, open } = useDesk();
  const task = useParts(palletRefs.putAway);
  const { board, picked } = useHeldDesk(task.held);
  const { stored, waiting, measured } = usePicks(board, picked);
  const said = useSaid();
  const factsOf = useChoiceFacts();
  const all = measured.waiting;
  const [wanted, setWanted] = useState<number | null>(null);
  const count = Math.min(wanted ?? all.length, all.length);
  const pallets = useMemo(() => all.slice(0, count), [all, count]);
  const choice = usePlaceChoice({ board, pallets, start });
  const { chosen, fits, scanned } = choice;
  const scan = board.rules.scanLabels;
  const unmeasured = waiting.length - all.length;

  function put(how: "PLACE" | "RESERVE") {
    if (!chosen || (how === "PLACE" && scan && !scanned)) return;
    const { id, code } = chosen.state.place;
    const going = pallets.slice(0, fits);
    const rest = all.length - fits;
    task.run(
      inParts(going.map((pallet) => pallet.id)).map((ids) => ({
        ids,
        content: {
          warehouseId,
          buildingId: building.id,
          locationId: id,
          palletIds: ids,
          how,
          ...(how === "PLACE" && scanned ? { scanned } : {}),
        },
      })),
      rest
        ? t("toGo", { done: fits, rest, spot: code })
        : eventText({
            key: how === "PLACE" ? "pallets.placed" : "pallets.reserved",
            values: { ...said(going), places: 1, place: code },
          }),
      rest
        ? {
            stay: true,
            then: () => {
              setWanted(null);
              choice.reset();
            },
          }
        : {},
    );
  }

  if (!all.length)
    return (
      <PanelPage title={t("titleNone")} parent={HOME}>
        {unmeasured ? (
          <NothingHere
            title={t("noSize", { count: unmeasured })}
            body={t("noSizeHint")}
            action={{
              label: t("addSize"),
              onClick: () => open({ at: "size" }, { replace: true }),
            }}
          />
        ) : stored.length ? (
          <NothingHere
            title={t("stored", { count: stored.length })}
            body={t("storedHint")}
            action={{
              label: t("move"),
              onClick: () => open({ at: "move" }, { replace: true }),
            }}
          />
        ) : (
          <NothingHere title={t("none")} body={t("noneHint")} />
        )}
      </PanelPage>
    );
  return (
    <PanelPage
      title={t("title", { count: all.length })}
      facts={factsOf(pallets)}
      parent={HOME}
      onSubmit={() => put("PLACE")}
      foot={
        chosen ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={task.busy}
              onClick={() => put("RESERVE")}
            >
              {t("reserve")}
            </Button>
            <MainButton busy={task.busy} disabled={scan && !scanned}>
              {t("done", { count: fits })}
            </MainButton>
          </>
        ) : null
      }
    >
      {unmeasured ? (
        <Hint
          text={t("noSize", { count: unmeasured })}
          action={t("addSize")}
          onAction={() => open({ at: "size" })}
        />
      ) : null}
      <PlaceChoice
        choice={choice}
        board={board}
        pallets={pallets}
        total={all.length}
        onCountChange={setWanted}
        scanFor={scan ? "placed" : undefined}
      />
      {chosen ? (
        <p className="text-xs leading-4 text-muted">{t("reserveHint")}</p>
      ) : null}
      <TaskState task={task} />
    </PanelPage>
  );
}

/** Pallets that stand somewhere go to another spot, now or later. */
export function MovePage({ start }: { readonly start?: string | undefined }) {
  const t = useTranslations("StockPlacing.move");
  const { errorText, eventText } = useStockTexts();
  const { building, warehouseId, open, setPicked, picked: ticked } = useDesk();
  const mayCorrect = useCan("stock", "approveStock");
  const now = useParts(moveRefs.moveNow);
  const later = useParts(moveRefs.plan);
  const task = later.busy || later.failure || later.held ? later : now;
  const busy = now.busy || later.busy;
  const { board, picked } = useHeldDesk(now.held || later.held);
  const { stored, waiting, measured } = usePicks(board, picked);
  const said = useSaid();
  const factsOf = useChoiceFacts();
  const all = measured.stored;
  const [wanted, setWanted] = useState<number | null>(null);
  const count = Math.min(wanted ?? all.length, all.length);
  const going = useMemo(() => all.slice(0, count), [all, count]);
  const pallets = useMemo(() => going.map(({ pallet }) => pallet), [going]);
  const choice = usePlaceChoice({ board, pallets, start });
  const { chosen, fits, scanned } = choice;
  const scan = board.rules.scanLabels;
  const change = all.length > 0 && all.every(({ seat }) => seat.move);

  const taken = new Set(pallets.map((pallet) => pallet.id));
  const places = new Set(going.map(({ at }) => at));
  const onTop = blockedBy(places, taken);
  const onTopLater = onTop && blockedBy(places, taken, true);
  const withTops = onTop && withAllAbove(going, board.stock.pallets);
  const counted = going.find(({ at }) => at.counting)?.at.place.code;
  const noSize = stored.find((item) => !all.includes(item))?.pallet;

  function move(when: "now" | "later") {
    if (!chosen) return;
    if (when === "now" ? onTop || counted || (scan && !scanned) : onTopLater)
      return;
    const { id, code } = chosen.state.place;
    const those = going.slice(0, fits);
    const parts = inParts(those.map(({ pallet }) => pallet.id));
    const rest = all.length - fits;
    const froms = new Set(those.map(({ at }) => at.place.code));
    const text = rest
      ? t(when === "now" ? "toGo" : "toPlan", { done: fits, rest, spot: code })
      : eventText({
          key: when === "now" ? "pallets.moved" : "pallets.planned",
          values: {
            ...said(those.map(({ pallet }) => pallet)),
            froms: froms.size,
            from: [...froms][0] ?? "",
            places: 1,
            place: code,
          },
        });
    const after = rest
      ? {
          stay: true,
          then: () => {
            setWanted(null);
            choice.reset();
          },
        }
      : {};
    const at = { warehouseId, buildingId: building.id };
    (when === "now" ? later : now).clear();
    if (when === "now")
      now.run(
        parts.map((ids) => ({
          ids,
          content: {
            ...at,
            locationId: id,
            palletIds: ids,
            ...(scanned ? { scanned } : {}),
          },
        })),
        text,
        after,
      );
    else
      later.run(
        parts.map((ids) => ({
          ids,
          content: {
            ...at,
            moves: ids.map((palletId) => ({ palletId, locationId: id })),
          },
        })),
        text,
        after,
      );
  }

  const putOthers = () => {
    setPicked(new Set(waiting.map((pallet) => pallet.id)));
    open({ at: "put" }, { replace: true });
  };
  const correct = noSize && (
    <Hint
      text={t(mayCorrect ? "noSize" : "noSizeAsk", { pallet: noSize.code })}
      action={t("addSize")}
      onAction={
        mayCorrect ? () => open({ at: "correct", id: noSize.id }) : undefined
      }
    />
  );
  if (!all.length)
    return (
      <PanelPage title={t("titleNone")} parent={HOME}>
        {correct ??
          (waiting.length ? (
            <NothingHere
              title={t("waiting", { count: waiting.length })}
              body={t("waitingHint")}
              action={{ label: t("putAway"), onClick: putOthers }}
            />
          ) : (
            <NothingHere title={t("none")} body={t("noneHint")} />
          ))}
      </PanelPage>
    );
  return (
    <PanelPage
      title={t(change ? "change" : "title", { count: all.length })}
      facts={factsOf(pallets)}
      parent={HOME}
      onSubmit={() => move("now")}
      foot={
        chosen ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={busy || onTopLater !== null}
              onClick={() => move("later")}
            >
              {t(change ? "changePlan" : "plan")}
            </Button>
            <MainButton
              busy={busy}
              disabled={
                onTop !== null || counted !== undefined || (scan && !scanned)
              }
            >
              {t("done", { count: fits })}
            </MainButton>
          </>
        ) : null
      }
    >
      {correct}
      {waiting.length ? (
        <Hint
          text={t("waiting", { count: waiting.length })}
          action={t("putAway")}
          onAction={putOthers}
        />
      ) : null}
      {onTop ? (
        <Hint
          text={t("onTop", { top: onTop.top.code, pallet: onTop.pallet.code })}
          action={withTops ? t("takeAlong") : undefined}
          onAction={
            withTops
              ? () =>
                  setPicked(
                    new Set([
                      ...ticked,
                      ...withTops.map(({ pallet }) => pallet.id),
                    ]),
                  )
              : undefined
          }
        />
      ) : null}
      {counted === undefined ? null : (
        <Hint text={errorText("PLACE_BEING_COUNTED", { place: counted })} />
      )}
      <PlaceChoice
        choice={choice}
        board={board}
        pallets={pallets}
        total={all.length}
        onCountChange={setWanted}
        scanFor={scan ? "moved" : undefined}
      />
      {chosen ? (
        <p className="text-xs leading-4 text-muted">
          {t(change ? "changePlanHint" : "planHint")}
        </p>
      ) : null}
      <TaskState task={task} />
    </PanelPage>
  );
}
