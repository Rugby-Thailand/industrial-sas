"use client";

import {
  ClipboardCheck,
  Layers,
  Package,
  Settings,
  TriangleAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { useQuery } from "@/lib/convex/react";
import { palletRefs, type PlacePage } from "@/lib/convex/stockApi";
import {
  conditionAt,
  type PlaceState,
  type SeatedPallet,
} from "../../../../convex/model/stock/board";
import {
  fitOf,
  freeSeats,
  hasBoards,
  loadOf,
  positionsOf,
} from "../../../../convex/model/stock/fit";
import type { PlacedPallet } from "../data/boardStock";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { daysInStock } from "../engine";
import type { MapLayer } from "../desk/mapLayers";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { HistoryFold } from "../parts/History";
import { PalletRow } from "../parts/PalletRow";
import { usePalletWords } from "../parts/usePalletWords";
import { useWords } from "../parts/useWords";
import { Levels } from "./Levels";
import { SpotDrawing } from "./SpotDrawing";
import { PickedBar, PickedFoot } from "./PickedBar";
import { pickAll, pickProblem, togglePicked } from "./picking";
import { SpotNotes } from "./SpotNotes";
import { StockLoading } from "./StockLoading";
import { spotFacts } from "./stockRows";
import { useMarked } from "./useMarked";
import { useRights } from "../parts/useRights";
import { useStartCount } from "../parts/useStartCount";
import { useSteps } from "./useSteps";
import { useDayOf } from "../parts/useDayOf";
import { groupBy } from "../parts/groupBy";

export function SpotPage({ id }: { readonly id: string }) {
  const t = useTranslations("StockWork.spot");
  const { board } = useDesk();
  const state = board.stock.byId.get(id);
  const { loading } = board.stock;
  useMarked(loading ? state?.place.code : undefined);
  if (state && !loading) return <Spot state={state} />;
  return (
    <PanelPage title={state?.place.code ?? t("title")}>
      {state ? (
        <StockLoading />
      ) : (
        <EmptyState title={t("gone")} body={t("goneHint")} />
      )}
    </PanelPage>
  );
}

function Spot({ state }: { readonly state: PlaceState }) {
  const t = useTranslations("StockWork.spot");
  const { board, open, picked, now, today, warehouseId } = useDesk();
  const { place, settings } = state;
  const words = useWords();
  const rights = useRights();
  const steps = useSteps();
  const count = useStartCount();
  const answer = useQuery(palletRefs.place, {
    warehouseId,
    locationId: place.id,
  });
  const page = answer?.ok ? answer.value : null;
  const line = board.marks.counting.find(({ placeId }) => placeId === place.id);
  // Whoever counts without knowing the numbers must not read them here.
  const hidden =
    line !== undefined &&
    line.status !== "COUNTED" &&
    (line.blind || board.rules.blindCounts) &&
    rights.count &&
    !rights.approve;
  useSpotLayer(state, hidden);

  const facts = spotFacts(state, now);
  const free = freeSeats(state).length;
  const condition = conditionAt(state);
  const here = [...picked].flatMap((id): PlacedPallet[] => {
    const placed = board.stock.pallets.get(id);
    return placed?.at === state ? [placed] : [];
  });
  const full =
    settings.closed !== undefined
      ? "closed"
      : state.counting
        ? "counting"
        : free === 0
          ? "full"
          : null;
  return (
    <PanelPage
      title={place.code}
      parent={{ at: "stock", tab: "spots" }}
      facts={words.line(
        t("size", {
          w: words.metres(place.w),
          d: words.metres(place.d),
          h: words.metres(place.h),
        }),
        condition && words.condition(condition),
      )}
      side={
        <div className="-mr-1 flex">
          {Object.values(rights).some(Boolean) ? (
            <IconButton
              variant="ghost"
              label={t("report")}
              onClick={() => open({ at: "problem", id: place.id, tab: "spot" })}
            >
              <TriangleAlert aria-hidden="true" />
            </IconButton>
          ) : null}
          {rights.places ? (
            <IconButton
              variant="ghost"
              label={t("settingsFor", { spot: place.code })}
              onClick={() => open({ at: "limits", id: place.id })}
            >
              <Settings aria-hidden="true" />
            </IconButton>
          ) : null}
        </div>
      }
      foot={
        here.length ? (
          <PickedFoot picked={here} rights={rights} today={today} />
        ) : (
          <>
            {rights.count ? (
              <Button
                type="button"
                variant="outline"
                disabled={count.busy}
                onClick={() => count.start(place.id)}
              >
                {line ? t("continueCount") : t("count")}
              </Button>
            ) : null}
            {rights.move ? (
              <Button
                type="button"
                disabled={full !== null}
                onClick={() => open({ at: "fill", id: place.id })}
              >
                {t("put")}
              </Button>
            ) : null}
          </>
        )
      }
    >
      <PickedBar picked={here} rights={rights} steps={steps} />
      <Levels state={state} />
      {hidden ? (
        <p className="text-sm text-muted">{t("hidden")}</p>
      ) : (
        <div className="flex items-center gap-3">
          <SpotDrawing state={state} picked={picked} />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="flex flex-wrap justify-between gap-x-3 text-sm">
              <strong className="font-semibold tabular-nums">
                {t("usedOf", { used: facts.used, room: facts.room })}
              </strong>
              <span className="text-muted">
                {settings.closed !== undefined
                  ? t("closed")
                  : free
                    ? t("roomFor", { count: free })
                    : t("noRoom")}
              </span>
            </p>
            <div className="flex flex-wrap gap-x-3 text-xs leading-5 text-muted [&_svg]:mr-1 [&_svg]:inline [&_svg]:size-3.5 [&_svg]:align-[-2px]">
              <Fits state={state} />
              <LastCount state={state} />
            </div>
          </div>
        </div>
      )}
      <SpotNotes state={state} page={page} rights={rights} steps={steps} />
      {hidden ? null : <Pallets state={state} />}
      {answer && !answer.ok ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: answer.requestId }}
        />
      ) : null}
      {page && !hidden ? (
        <>
          {page.tickets ? (
            <Tickets items={page.tickets.items} more={page.tickets.more} />
          ) : null}
          <HistoryFold title={t("latest")} paged={{ items: page.history }} />
        </>
      ) : null}
    </PanelPage>
  );
}

/** A click on a pallet of the open spot ticks it, by the rules of a stack. */
function useSpotLayer(state: PlaceState, hidden: boolean) {
  const t = useTranslations("StockWork.spot");
  const { picked, setPicked, tell } = useDesk();
  const { move, plan, approve } = useRights();
  const ticks = move || plan || approve;
  useMapLayer(
    useMemo((): MapLayer => {
      const { code } = state.place;
      return {
        ...(hidden ? { hidden: new Set([code]) } : {}),
        onPick(clicked, { additive, palletId }) {
          if (clicked !== code || additive || palletId === undefined)
            return false;
          if (!ticks || hidden) return true;
          const next = togglePicked(state, palletId, picked);
          if (next !== picked) setPicked(next);
          else {
            const seat = state.seats.find(
              ({ pallet }) => pallet.id === palletId,
            );
            const problem = seat && pickProblem(state, seat, picked);
            if (problem?.code === "UNDER")
              tell({ text: t("takeFirst", { pallet: problem.pallet.code }) });
          }
          return true;
        },
      };
    }, [state, hidden, ticks, picked, setPicked, tell, t]),
  );
}

/** What stands here, by product, to tick from the top of each stack. */
function Pallets({ state }: { readonly state: PlaceState }) {
  const t = useTranslations("StockWork.spot");
  const { board, picked, setPicked, now } = useDesk();
  const { move, plan, approve } = useRights();
  const words = useWords();
  const { oldDays } = board.rules;
  const ticks = move || plan || approve;
  const products = useMemo(
    () => [
      ...groupBy(
        state.seats
          .filter((seat) => seat.state !== "target")
          .sort((a, b) => a.pallet.since - b.pallet.since || b.l - a.l),
        ({ pallet }) => pallet.productId,
      ),
    ],
    [state],
  );
  if (state.seats.length === 0)
    return <EmptyState compact title={t("empty")} />;
  return products.map(([productId, seats]) => {
    const all = pickAll(
      state,
      picked,
      (pallet) => pallet.productId === productId,
    );
    const ticked = seats.filter(({ pallet }) => picked.has(pallet.id));
    const old = seats.filter(
      ({ pallet }) => daysInStock(pallet.since, now) >= oldDays,
    );
    return (
      <Group
        key={productId}
        title={words.product(productId)}
        meta={words.line(
          words.pallets(seats.length),
          old.length > 0 && t("over", { count: old.length, days: oldDays }),
        )}
        items={seats}
        keyOf={({ pallet }) => pallet.id}
        first={12}
        actions={
          ticks && all.size > picked.size && seats.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t("pickAllOf", { product: words.product(productId) })}
              onClick={() => setPicked(all)}
            >
              {t("pickAll")}
            </Button>
          ) : ticked.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                setPicked(
                  ticked.reduce(
                    (left, { pallet }) => togglePicked(state, pallet.id, left),
                    picked,
                  ),
                )
              }
            >
              {t("clear")}
            </Button>
          ) : null
        }
      >
        {(seat) => <SeatRow state={state} seat={seat} ticks={ticks} />}
      </Group>
    );
  });
}

function SeatRow({
  state,
  seat,
  ticks,
}: {
  readonly state: PlaceState;
  readonly seat: SeatedPallet;
  readonly ticks: boolean;
}) {
  const t = useTranslations("StockWork.spot");
  const { board, picked, setPicked } = useDesk();
  const { markOf } = usePalletWords();
  const { pallet } = seat;
  const problem = pickProblem(state, seat, picked);
  const own = markOf(pallet, board.stock.pallets.get(pallet.id));
  // Its own state says more than what stands on it.
  const mark =
    problem?.code === "UNDER" && !own ? (
      <span className="text-xs text-muted">
        {t("under", { pallet: problem.pallet.code })}
      </span>
    ) : undefined;
  return (
    <PalletRow
      pallet={pallet}
      {...(mark ? { mark } : {})}
      {...(ticks
        ? {
            checked: picked.has(pallet.id),
            disabled: problem !== null && !picked.has(pallet.id),
            onCheckedChange: () =>
              setPicked(togglePicked(state, pallet.id, picked)),
          }
        : {})}
    />
  );
}

function LastCount({ state }: { readonly state: PlaceState }) {
  const t = useTranslations("StockWork.spot");
  const { board, today } = useDesk();
  const words = useWords();
  const dayOf = useDayOf();
  const { countedAt } = state.settings;
  if (countedAt === undefined)
    return state.seats.length ? (
      <span>
        <ClipboardCheck aria-hidden="true" />
        {t("neverCounted")}
      </span>
    ) : null;
  const day = dayOf(countedAt);
  const ago = -words.daysTo(day);
  return (
    <span
      className={ago >= board.rules.countEveryDays ? "text-warning" : undefined}
    >
      <ClipboardCheck aria-hidden="true" />
      {day === today
        ? t("countedToday", { time: words.moment(countedAt) })
        : t("countedAgo", { days: ago })}
    </span>
  );
}

/** The largest pallet that fits and how many stand on each other. */
function Fits({ state }: { readonly state: PlaceState }) {
  const t = useTranslations("StockWork.spot");
  const words = useWords();
  const { place, settings } = state;
  const { w, d, h } = loadOf(place, settings);
  const fit = fitOf(place, settings);
  const values = {
    w: words.metres(w),
    d: words.metres(d),
    h: words.metres(h),
    high: fit.up,
  };
  if (positionsOf(fit) === 0)
    return (
      <span className="text-warning">
        <Package aria-hidden="true" />
        {t("fitsNothing", values)}
      </span>
    );
  const said = hasBoards(place)
    ? t("fitsBoards", values)
    : fit.up > 1
      ? t("fitsStacked", values)
      : t("fitsSingle", values);
  return (
    <span title={said}>
      <span className="sr-only">{said}</span>
      <span aria-hidden="true">
        <Package />
        {words.size(w, d, h)}
        <Layers className="ml-3" />
        {`×${fit.up}`}
      </span>
    </span>
  );
}

/** Job tickets scanned here, for people who may read them. */
function Tickets({ items, more }: NonNullable<PlacePage["tickets"]>) {
  const t = useTranslations("StockWork.spot");
  const words = useWords();
  return (
    <Group
      title={t("tickets")}
      meta={more ? t("atLeast", { count: items.length }) : items.length}
      items={items}
      keyOf={({ id }) => id}
      first={3}
    >
      {({ order, part, customer, quantity, deliveryOn, at }) => (
        <ListRow
          title={order}
          facts={words.line(
            part,
            customer,
            deliveryOn && t("deliverOn", { day: words.day(deliveryOn) }),
            t("scanned", { when: words.moment(at) }),
          )}
          value={quantity === undefined ? null : words.pieces(quantity)}
        />
      )}
    </Group>
  );
}
