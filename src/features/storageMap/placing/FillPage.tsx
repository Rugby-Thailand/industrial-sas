"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { EmptyState } from "@/components/ui/EmptyState";
import { useCan } from "@/hooks/useCan";
import {
  conditionAt,
  type PlaceState,
} from "../../../../convex/model/stock/board";
import { roomIn } from "../../../../convex/model/stock/fit";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import type { MapLayer } from "../desk/mapLayers";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { Group } from "../parts/Group";
import { useWords } from "../parts/useWords";
import { NothingHere } from "./NothingHere";
import { fittingHere, refusalError } from "./plan";
import { Hint } from "./TaskParts";
import { conditionReader } from "./usePlaceChoice";

/** What could be put on one spot: pallets that wait, or new ones. */
export function FillPage({ id }: { readonly id?: string | undefined }) {
  const t = useTranslations("StockPlacing.fill");
  const { board } = useDesk();
  const state = id === undefined ? undefined : board.stock.byId.get(id);
  if (state) return <Fill state={state} />;
  return (
    <PanelPage title={t("titleNone")} parent={HOME}>
      <NothingHere title={t("gone")} />
    </PanelPage>
  );
}

function Fill({ state }: { readonly state: PlaceState }) {
  const t = useTranslations("StockPlacing.fill");
  const words = useWords();
  const { errorText } = useStockTexts();
  const { board, open, setPicked } = useDesk();
  const mayAdd = useCan("stock", "handleGoods");
  const { place } = state;
  const { waiting, truncated } = board.unplaced;
  const conditionOf = useMemo(
    () => conditionReader(board.products),
    [board.products],
  );
  const groups = useMemo(
    () => fittingHere(state, waiting, conditionOf),
    [state, waiting, conditionOf],
  );
  const why = (refusal: Parameters<typeof refusalError>[0]) => {
    const { code, values } = refusalError(refusal, place.code);
    return errorText(code, values);
  };
  const room = roomIn(state, [], conditionOf);
  const unmeasured = waiting.filter((pallet) => pallet.h === null);
  const condition = conditionAt(state);
  const layer = useMemo(
    (): MapLayer => ({ selected: [place.code] }),
    [place.code],
  );
  useMapLayer(layer);

  const addSize = () => {
    setPicked(new Set(unmeasured.map((pallet) => pallet.id)));
    open({ at: "size" });
  };
  return (
    <PanelPage
      title={t("title", { spot: place.code })}
      facts={words.line(
        t("room", { count: room.free }),
        condition && words.condition(condition),
      )}
      parent={{ at: "spot", id: place.id }}
    >
      {room.refusal ? (
        <Notice tone="warning" title={why(room.refusal)} />
      ) : (
        <>
          <Group
            title={t("waiting")}
            meta={null}
            items={groups}
            keyOf={(group) => group.productId}
          >
            {({ productId, pallets, room: { free, refusal } }) => (
              <ListRow
                title={words.product(productId)}
                facts={
                  refusal
                    ? why(refusal)
                    : t("fit", {
                        count: pallets.length,
                        fits: Math.min(free, pallets.length),
                      })
                }
                actions={
                  refusal ? undefined : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={t("putProduct", {
                        product: words.product(productId),
                        spot: place.code,
                      })}
                      onClick={() => {
                        setPicked(new Set(pallets.map((pallet) => pallet.id)));
                        open({ at: "put", id: place.id });
                      }}
                    >
                      {t("put")}
                    </Button>
                  )
                }
              />
            )}
          </Group>
          {groups.length ? null : <EmptyState title={t("none")} />}
          {truncated ? (
            <p className="text-xs leading-4 text-muted">
              {t("truncated", { count: waiting.length })}
            </p>
          ) : null}
          {unmeasured.length ? (
            <Hint
              text={t("unmeasured", { count: unmeasured.length })}
              action={t("addSize")}
              onAction={addSize}
            />
          ) : null}
          {mayAdd ? (
            <section className="space-y-1.5">
              <h3 className="text-sm leading-5 font-semibold">{t("other")}</h3>
              <RowList>
                <ListRow
                  title={t("new")}
                  facts={t("newHint")}
                  actions={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => open({ at: "addPallets", tab: place.id })}
                    >
                      {t("add")}
                    </Button>
                  }
                />
              </RowList>
            </section>
          ) : null}
          <p className="text-xs leading-4 text-muted">{t("fromOther")}</p>
        </>
      )}
    </PanelPage>
  );
}
