"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Notice } from "@/components/ui/Notice";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { ListRow } from "@/components/ui/ListRow";
import { SearchField } from "@/components/ui/SearchField";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { returnRefs, type DeliveryNote } from "@/lib/convex/stockApi";
import { NumberBox, usePaged } from "@/features/storageKit";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import { RETURN_REASONS } from "../../../../convex/model/stock/reasons";
import { roundPieces } from "../../../../convex/model/stock/shipping";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { PagedGroup } from "../parts/PagedGroup";
import { ReasonChoices } from "../parts/ReasonChoices";
import { TaskFailure, TaskFoot } from "../parts/TaskFoot";
import { TickRow } from "../parts/TickRow";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { COMING_IN } from "../parts/address";
import { arrivedLeft, canComeBack, leftOf } from "./comeBack";
import { MayDo, WithDispatch } from "./records";
import { useHeld } from "../parts/useHeld";
import { useTradeWords } from "../parts/useTradeWords";

/** Goods a customer sends back: first which shipment, then what of it. */
export function ComeBackPage({ id }: { readonly id: string | undefined }) {
  const t = useTranslations("StockTrade.comeBack");
  return (
    <MayDo right="handleGoods" title={t("title")} parent={COMING_IN}>
      {id === undefined ? (
        <FindShipment />
      ) : (
        <WithDispatch id={id} title={t("title")}>
          {(dispatch) => <TakeBack key={dispatch.id} dispatch={dispatch} />}
        </WithDispatch>
      )}
    </MayDo>
  );
}

const FOUND = 20;

function FindShipment() {
  const t = useTranslations("StockTrade.comeBack");
  const words = useWords();
  const trade = useTradeWords();
  const { warehouseId, building, today, open } = useDesk();
  const [text, setText] = useState("");
  const asked = useDebouncedSearch(text.trim());
  const found = usePaged(
    returnRefs.returnable,
    {
      warehouseId,
      buildingId: building.id,
      today,
      ...(asked ? { text: asked } : {}),
    },
    FOUND,
  );
  return (
    <PanelPage title={t("title")} facts={t("which")} parent={COMING_IN}>
      <SearchField
        value={text}
        onValueChange={setText}
        label={t("find")}
        placeholder={t("find")}
        clearLabel={t("clearFind")}
      />
      <PagedGroup
        title={t("shipped")}
        paged={found}
        keyOf={(dispatch) => dispatch.id}
        empty={
          // A page can be empty while an older one is not.
          found.more ? t("notOnThisPage") : t(asked ? "noMatch" : "noneSent")
        }
      >
        {(dispatch) => (
          <ListRow
            title={trade.nameOf(dispatch)}
            facts={words.line(
              words.moment(dispatch.sentAt),
              dispatch.reference ?? dispatch.number,
              trade.list([
                ...new Set(dispatch.pallets.map(({ product }) => product.name)),
              ]),
            )}
            value={words.pallets(dispatch.pallets.length)}
            onOpen={() => open({ at: "comeBack", id: dispatch.id })}
          />
        )}
      </PagedGroup>
    </PanelPage>
  );
}

const NOTHING: ReadonlyMap<string, number | null> = new Map();

function TakeBack({ dispatch: live }: { readonly dispatch: DeliveryNote }) {
  const t = useTranslations("StockTrade.comeBack");
  const words = useWords();
  const trade = useTradeWords();
  const { warehouseId, back } = useDesk();
  /** Ticked pallets, and how many pieces of each. */
  const [amounts, setAmounts] = useState(NOTHING);
  const [reason, setReason] = useState<string | null>(null);
  const [hold, setHold] = useState(true);
  const [tried, setTried] = useState(false);
  const task = useStockTask(returnRefs.comeBack, {
    dirty:
      live.pallets.some((one) => amounts.has(one.id) && leftOf(one) > 0) ||
      reason !== null ||
      !hold,
    reset: () => {
      setAmounts(NOTHING);
      setReason(null);
      setHold(true);
    },
  });
  const dispatch = useHeld(live, task.busy);
  const parent = { at: "sent", id: dispatch.id } as const;
  const setAmount = (palletId: string, pieces: number | null | undefined) => {
    task.clear();
    setAmounts((before) => {
      const next = new Map(before);
      if (pieces === undefined) next.delete(palletId);
      else next.set(palletId, pieces);
      return next;
    });
  };
  const name = trade.nameOf(dispatch);
  if (!canComeBack(dispatch))
    return (
      <PanelPage title={t("title")} facts={name} parent={parent}>
        <p className="text-sm text-muted">{t("nothingLeft")}</p>
      </PanelPage>
    );
  // Somebody else may have taken a ticked one back meanwhile.
  const here = dispatch.pallets.filter((pallet) => leftOf(pallet) > 0);
  const ticked = here.filter(({ id }) => amounts.has(id));
  const gone = amounts.size - ticked.length;
  const lines = ticked.flatMap(({ id: palletId }) => {
    const pieces = roundPieces(amounts.get(palletId) ?? 0);
    return pieces > 0 ? [{ palletId, pieces }] : [];
  });
  const total = roundPieces(lines.reduce((sum, { pieces }) => sum + pieces, 0));
  // In the unit of the product, unless different ones came back.
  const products = new Set(ticked.map(({ product }) => product.productId));
  const amount = words.pieces(
    total,
    products.size === 1 ? [...products][0] : undefined,
  );
  const wrongFor = (
    pallet: DeliveryNote["pallets"][number],
  ): string | undefined => {
    const typed = amounts.get(pallet.id);
    if (typed === undefined) return undefined;
    const pieces = roundPieces(typed ?? 0);
    const left = leftOf(pallet);
    if (pieces <= 0) return t("enterPieces");
    return pieces > left
      ? t("tooMany", { left: words.pieces(left, pallet.product.productId) })
      : undefined;
  };
  const wrong = ticked.some((pallet) => wrongFor(pallet));
  function takeBack() {
    setTried(true);
    if (!lines.length || wrong || reason === null) return;
    task.send(
      { warehouseId, dispatchId: dispatch.id, lines, reason, hold },
      t("done", { pieces: amount, name }),
      () => back(parent),
    );
  }
  return (
    <PanelPage
      title={t("title")}
      facts={words.line(name, dispatch.reference ?? dispatch.number)}
      parent={parent}
      onSubmit={takeBack}
      foot={
        <TaskFoot
          task={task}
          label={total ? t("takeAmount", { pieces: amount }) : t("take")}
        />
      }
    >
      <Group
        title={t("what")}
        meta={null}
        items={here}
        keyOf={(pallet) => pallet.id}
        first={20}
      >
        {(pallet) => {
          const pieces = amounts.get(pallet.id);
          const left = leftOf(pallet);
          return (
            <TickRow
              title={pallet.code}
              facts={words.line(pallet.product.name, pallet.lot)}
              value={words.pieces(left, pallet.product.productId)}
              checked={pieces !== undefined}
              onCheckedChange={(on) =>
                // What never came does not come back. More can be typed.
                setAmount(
                  pallet.id,
                  on ? arrivedLeft(pallet) || left : undefined,
                )
              }
              footer={
                pieces === undefined ? null : (
                  <NumberBox
                    label={t("howMany")}
                    value={pieces}
                    whole={countsWhole(pallet.product.unit)}
                    unit={pallet.product.unit}
                    // Nothing yet is only wrong once somebody pressed.
                    error={
                      tried || (pieces ?? 0) > left
                        ? wrongFor(pallet)
                        : undefined
                    }
                    onChange={(next) => setAmount(pallet.id, next)}
                  />
                )
              }
            />
          );
        }}
      </Group>
      {gone > 0 && !task.busy ? (
        <Notice tone="warning" title={t("backMeanwhile", { count: gone })} />
      ) : null}
      {tried && ticked.length === 0 ? (
        <p role="alert" className="text-xs text-danger">
          {t("tickSomething")}
        </p>
      ) : null}
      <ReasonChoices
        label={t("why")}
        reasons={RETURN_REASONS}
        value={reason}
        onValueChange={setReason}
        error={
          tried && reason === null ? t("chooseWhy") : task.errorOf("reason")
        }
      />
      <CheckboxField
        checked={hold}
        onChange={(event) => setHold(event.target.checked)}
        label={t("hold")}
        description={t("holdHelp")}
      />
      <TaskFailure task={task} />
    </PanelPage>
  );
}
