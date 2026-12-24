"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { ListRow } from "@/components/ui/ListRow";
import { SearchField } from "@/components/ui/SearchField";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { returnRefs, type DeliveryNote } from "@/lib/convex/stockApi";
import { RETURN_REASONS } from "../../../../convex/model/stock/reasons";
import { roundPieces } from "../../../../convex/model/stock/shipping";
import { usePaged } from "../data/usePaged";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { NumberBox } from "../parts/NumberBox";
import { PagedGroup } from "../parts/PagedGroup";
import { ReasonChoices } from "../parts/ReasonChoices";
import { TaskFailure, TaskFoot } from "../parts/TaskFoot";
import { TickRow } from "../parts/TickRow";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { COMING_IN } from "./address";
import { canComeBack, leftOf } from "./comeBack";
import { MayDo, WithDispatch } from "./OnePage";
import { ShowProblem } from "./ShowProblem";
import { useHeld } from "./useHeld";
import { useTradeWords } from "./useTradeWords";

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
  const [tries, setTries] = useState(0);
  const tried = tries > 0;
  const task = useStockTask(returnRefs.comeBack, {
    dirty: amounts.size > 0 || reason !== null || !hold,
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
  const lines = [...amounts].flatMap(([palletId, pieces]) =>
    pieces ? [{ palletId, pieces }] : [],
  );
  const total = roundPieces(lines.reduce((sum, { pieces }) => sum + pieces, 0));
  // In the unit of the product, unless different ones came back.
  const products = new Set(
    dispatch.pallets.flatMap(({ id, product }) =>
      amounts.has(id) ? [product.productId] : [],
    ),
  );
  const amount = words.pieces(
    total,
    products.size === 1 ? [...products][0] : undefined,
  );
  const wrong = dispatch.pallets.some((pallet) => {
    const pieces = amounts.get(pallet.id);
    return pieces !== undefined && (!pieces || pieces > leftOf(pallet));
  });
  function takeBack() {
    setTries(tries + 1);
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
      <ShowProblem tries={tries} failure={task.failure} />
      <Group
        title={t("what")}
        meta={null}
        items={dispatch.pallets.filter((pallet) => leftOf(pallet) > 0)}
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
                setAmount(pallet.id, on ? left : undefined)
              }
              footer={
                pieces === undefined ? null : (
                  <NumberBox
                    label={t("howMany")}
                    value={pieces}
                    min={1}
                    max={left}
                    unit={pallet.product.unit}
                    error={
                      tried && pieces === null ? t("enterPieces") : undefined
                    }
                    onChange={(next) => setAmount(pallet.id, next)}
                  />
                )
              }
            />
          );
        }}
      </Group>
      {tried && amounts.size === 0 ? (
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
