"use client";

import { Factory, Repeat, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import type { DeliveryNote } from "@/lib/convex/stockApi";
import { palletRoadPath } from "@/lib/storageMapPaths";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage } from "../desk/pages";
import { Group } from "../parts/Group";
import { Person } from "../parts/Person";
import { useWords } from "../parts/useWords";
import { GOING_OUT, shipAgain } from "../parts/address";
import { canComeBack } from "./comeBack";
import { WithDispatch } from "./records";
import { SentTiles } from "./Papers";
import { useTradeWords } from "../parts/useTradeWords";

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
      side={
        <Person
          name={dispatch.by.name}
          said={t("shippedBy", {
            when: words.moment(dispatch.sentAt),
            name: dispatch.by.name,
          })}
        />
      }
      facts={words.line(
        words.moment(dispatch.sentAt),
        dispatch.reference ?? dispatch.number,
        words.pallets(dispatch.pallets.length),
        words.pieces(dispatch.pieces),
      )}
      parent={GOING_OUT}
    >
      {dispatch.undone ? <Notice title={t("undone")} /> : null}
      <Arrived dispatch={dispatch} />
      <Group
        title={t("pallets")}
        items={dispatch.pallets}
        keyOf={(pallet) => pallet.id}
        first={20}
      >
        {(pallet) => (
          <ListRow
            arrow={false}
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
              pallet.missing > 0 &&
                t("missing", {
                  amount: words.pieces(
                    pallet.missing,
                    pallet.product.productId,
                  ),
                }),
            )}
            value={words.pieces(pallet.pieces, pallet.product.productId)}
            onOpen={() => open({ at: "pallet", id: pallet.id })}
          />
        )}
      </Group>
      <SentTiles
        dispatch={dispatch}
        more={[
          mayPlan && {
            icon: Repeat,
            label: t("againShort"),
            said: t("again"),
            onPress: () => go(shipAgain(dispatch.id)),
          },
          !dispatch.undone &&
            (dispatch.can || dispatch.said !== null) && {
              icon: Factory,
              label: t("arrivalShort"),
              said: t("arrival"),
              href: palletRoadPath({ sendingId: dispatch.id }),
            },
          mayHandle &&
            canComeBack(dispatch) && {
              icon: Undo2,
              label: t("cameBackShort"),
              said: t("cameBack"),
              onPress: () => open({ at: "comeBack", id: dispatch.id }),
            },
        ]}
      />
    </PanelPage>
  );
}

/** What the customer got, once somebody said it. */
function Arrived({ dispatch }: { readonly dispatch: DeliveryNote }) {
  const t = useTranslations("StockTrade.sent");
  const words = useWords();
  const { said, undone } = dispatch;
  if (!said || undone) return null;
  const { at, by, pieces, missing } = said;
  return (
    <Notice
      tone={missing ? "danger" : "success"}
      title={t("arrived", { amount: words.pieces(pieces) })}
      body={words.line(
        missing > 0 && t("missing", { amount: words.pieces(missing) }),
        words.moment(at),
        by.name,
      )}
    />
  );
}
