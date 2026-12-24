"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import type { DeliveryNote } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage } from "../desk/pages";
import { Group } from "../parts/Group";
import { useWords } from "../parts/useWords";
import { GOING_OUT, shipAgain } from "../parts/address";
import { canComeBack } from "./comeBack";
import { WithDispatch } from "./records";
import { SentPapers } from "./Papers";
import { useTradeWords } from "./useTradeWords";

/** Something that left: what was on it, its paper, and what can follow. */
export function SentPage({ id }: { readonly id: string | undefined }) {
  const t = useTranslations("StockTrade.sent");
  return (
    <WithDispatch id={id} title={t("title")}>
      {(dispatch) => <Sent key={dispatch.id} dispatch={dispatch} />}
    </WithDispatch>
  );
}

function Sent({ dispatch }: { readonly dispatch: DeliveryNote }) {
  const t = useTranslations("StockTrade.sent");
  const words = useWords();
  const trade = useTradeWords();
  const { building, open } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const mayHandle = useCan("stock", "handleGoods");
  /** In the building it left from: its stock is needed there. */
  const go = (page: DeskPage) =>
    open(
      page,
      dispatch.building.id === building.id
        ? {}
        : { buildingId: dispatch.building.id },
    );
  return (
    <PanelPage
      title={trade.nameOf(dispatch)}
      facts={words.line(
        t("shippedBy", {
          when: words.moment(dispatch.sentAt),
          name: dispatch.by.name,
        }),
        dispatch.reference ?? dispatch.number,
        words.pallets(dispatch.pallets.length),
        words.pieces(dispatch.pieces),
      )}
      parent={GOING_OUT}
      foot={
        <>
          {mayHandle && canComeBack(dispatch) ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => open({ at: "comeBack", id: dispatch.id })}
            >
              {t("cameBack")}
            </Button>
          ) : null}
          {mayPlan ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => go(shipAgain(dispatch.id))}
            >
              {t("again")}
            </Button>
          ) : null}
        </>
      }
    >
      {dispatch.undone ? <Notice title={t("undone")} /> : null}
      <Group
        title={t("pallets")}
        items={dispatch.pallets}
        keyOf={(pallet) => pallet.id}
        first={20}
      >
        {(pallet) => (
          <ListRow
            title={pallet.code}
            facts={words.line(
              pallet.product.name,
              pallet.lot,
              pallet.returned > 0 &&
                t("returned", {
                  amount: words.pieces(
                    pallet.returned,
                    pallet.product.productId,
                  ),
                }),
            )}
            value={words.pieces(pallet.pieces, pallet.product.productId)}
            onOpen={() => open({ at: "pallet", id: pallet.id })}
          />
        )}
      </Group>
      <SentPapers dispatch={dispatch} />
    </PanelPage>
  );
}
