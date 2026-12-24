"use client";

import { useTranslations } from "next-intl";
import { useDeferredValue, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow } from "@/components/ui/ListRow";
import { moveRefs } from "@/lib/convex/stockApi";
import {
  tidyMoves,
  type TidyMove,
} from "../../../../convex/model/stock/suggest";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import type { MapLayer } from "../desk/mapLayers";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { Group } from "../parts/Group";
import { TaskFoot } from "../parts/TaskFoot";
import { useWords } from "../parts/useWords";
import { inParts } from "../parts/inParts";
import { TaskState, useSaid } from "../parts/TaskParts";
import { useHeldDesk, useParts } from "../parts/useParts";
import { conditionReader } from "./usePlaceChoice";

/** Moves that empty a spot, because another one takes what is left on it. */
export function TidyPage() {
  const t = useTranslations("StockPlacing.tidy");
  const words = useWords();
  const said = useSaid();
  const { eventText } = useStockTexts();
  const { building, warehouseId } = useDesk();
  const task = useParts(moveRefs.plan);
  const { board } = useHeldDesk(task.held);
  // Every half empty spot is held against every other one: not while typing.
  const places = useDeferredValue(board.stock.places);
  const { products, rules } = board;
  const moves = useMemo(
    () => tidyMoves(places, conditionReader(products), rules.suggest),
    [places, products, rules.suggest],
  );
  const layer = useMemo((): MapLayer | null => {
    if (!moves.length) return null;
    const codes = moves.flatMap(({ from, to }) => [
      from.place.code,
      to.place.code,
    ]);
    return {
      filter: { places: new Set(codes) },
      selected: codes,
      legend: t("legend"),
      arrows: moves.map(({ from, to }) => ({
        from: from.place.code,
        to: to.place.code,
        kind: "planning",
      })),
    };
  }, [moves, t]);
  useMapLayer(layer);

  const same = rules.suggest === "SAME";
  if (!moves.length)
    return (
      <PanelPage title={t("title")} parent={HOME}>
        <EmptyState
          title={t("none")}
          body={t(same ? "noneSame" : "noneOther")}
        />
        {same ? <p className="text-xs text-muted">{t("allowOther")}</p> : null}
      </PanelPage>
    );
  const plan = (those: readonly TidyMove[], stay: boolean) => {
    const wanted = those.flatMap(({ to, pallets }) =>
      pallets.map((pallet) => ({
        palletId: pallet.id,
        locationId: to.place.id,
      })),
    );
    task.run(
      inParts(wanted).map((part) => ({
        ids: part.map((move) => move.palletId),
        content: { warehouseId, buildingId: building.id, moves: part },
      })),
      eventText({
        key: "pallets.planned",
        values: {
          ...said(those.flatMap(({ pallets }) => pallets)),
          froms: those.length,
          from: those[0]!.from.place.code,
          places: new Set(those.map(({ to }) => to)).size,
          place: those[0]!.to.place.code,
        },
      }),
      { stay },
    );
  };
  return (
    <PanelPage
      title={t("title")}
      facts={t("facts", { count: moves.length })}
      parent={HOME}
      onSubmit={() => plan(moves, false)}
      foot={
        <TaskFoot task={task} label={t("planAll", { count: moves.length })} />
      }
    >
      <p className="text-sm text-muted">{t(same ? "whySame" : "whyOther")}</p>
      <Group
        title={t("moves")}
        meta={null}
        items={moves}
        first={12}
        keyOf={({ from }) => from.place.id}
      >
        {(move: TidyMove) => {
          const { from, to, pallets, frees } = move;
          const products = new Set(pallets.map((pallet) => pallet.productId));
          const title = t("move", {
            from: from.place.code,
            to: to.place.code,
          });
          return (
            <ListRow
              title={title}
              facts={words.line(
                products.size === 1
                  ? t("pallets", {
                      count: pallets.length,
                      product: words.product(pallets[0]!.productId),
                    })
                  : words.pallets(pallets.length),
                t("frees", { count: frees }),
              )}
              actions={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={task.busy}
                  aria-label={`${t("plan")}: ${title}`}
                  onClick={() => plan([move], true)}
                >
                  {t("plan")}
                </Button>
              }
            />
          );
        }}
      </Group>
      <TaskState task={task} />
    </PanelPage>
  );
}
