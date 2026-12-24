"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import { useQueries } from "@/lib/convex/react";
import { palletRefs } from "@/lib/convex/stockApi";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { blockedBy, isExpired } from "../../../../convex/model/stock/leave";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { TaskFoot } from "../parts/TaskFoot";
import { useWords } from "../parts/useWords";
import { noOutInput, outContent, OutFields, type OutInput } from "./OutFields";
import { NoneTicked, usePicked, usePickedFacts } from "./picked";
import { inParts } from "../parts/inParts";
import { Hint, TaskState, useSaid } from "../parts/TaskParts";
import { useSpotsOnMap } from "./usePallet";
import { useHeldDesk, useParts } from "../parts/useParts";

/** Each kind of goods is asked for on its own; for more, no money is shown. */
const MOST_KINDS = 12;

/** What the pallets are worth; undefined when unknown or not for this person. */
function useWorth(pallets: readonly BoardPallet[]) {
  const seesCosts = useCan("stock", "seeCosts");
  const { warehouseId } = useDesk();
  const { requests, pieces } = useMemo(() => {
    // Pallets of one product and lot have one price.
    const kinds = new Map<string, { readonly id: string; pieces: number }>();
    for (const { id, productId, lot, pieces: own } of pallets) {
      const kind = `${productId}|${lot}`;
      const known = kinds.get(kind);
      if (known) known.pieces += own;
      else kinds.set(kind, { id, pieces: own });
    }
    const asked =
      seesCosts && kinds.size <= MOST_KINDS ? [...kinds.values()] : [];
    return {
      pieces: asked.map((kind) => kind.pieces),
      requests: Object.fromEntries(
        asked.map(({ id }, i) => [
          String(i),
          { query: palletRefs.pallet, args: { warehouseId, palletId: id } },
        ]),
      ),
    };
  }, [pallets, seesCosts, warehouseId]);
  const answers: Record<
    string,
    (typeof palletRefs.pallet)["_returnType"] | Error | undefined
  > = useQueries(requests);
  let worth = 0;
  for (const [i, count] of pieces.entries()) {
    const answer = answers[String(i)];
    const cost =
      answer && !(answer instanceof Error) && answer.ok
        ? answer.value?.unitCost
        : undefined;
    if (cost === undefined) return undefined;
    worth += cost * count;
  }
  return worth || undefined;
}

/** Whole pallets leave the stock without a shipment, with the reason. */
export function TakeOutPage() {
  const t = useTranslations("StockPlacing.takeOut");
  const said = useSaid();
  const words = useWords();
  const { errorText, eventText } = useStockTexts();
  const { building, warehouseId, today } = useDesk();
  const [typed, setTyped] = useState<OutInput | null>(null);
  const [tried, setTried] = useState(false);
  const task = useParts(palletRefs.takeOut, {
    dirty: typed !== null,
    reset: () => setTyped(null),
  });
  const { board, picked } = useHeldDesk(task.held);
  const pallets = usePicked(board, picked);
  useSpotsOnMap(pallets);
  const factsOf = usePickedFacts();
  const worth = useWorth(pallets);
  if (!pallets.length) return <NoneTicked title={t("titleNone")} />;

  const suppliers = new Set(
    pallets.map(({ productId }) => board.products.get(productId)?.supplier),
  );
  const [supplier] = suppliers;
  const input =
    typed ??
    noOutInput(
      pallets.every((pallet) => isExpired(pallet, today)) ? "EXPIRED" : null,
      suppliers.size === 1 ? supplier : "",
    );
  const booked = pallets.filter((pallet) => pallet.shipmentId).length;
  const places = new Set(
    pallets.flatMap(({ id }) => board.stock.pallets.get(id)?.at ?? []),
  );
  const onTop = blockedBy(places, new Set(pallets.map((pallet) => pallet.id)));
  const counted = [...places].find((state) => state.counting)?.place.code;
  const oneProduct = new Set(pallets.map((one) => one.productId)).size === 1;
  const total = pallets.reduce((sum, pallet) => sum + pallet.pieces, 0);
  const amount = oneProduct
    ? words.pieces(total, pallets[0]!.productId)
    : words.pallets(pallets.length);

  const save = () => {
    setTried(true);
    if (input.reason === null || onTop || counted) return;
    task.run(
      inParts(pallets.map((pallet) => pallet.id)).map((palletIds) => ({
        ids: palletIds,
        content: {
          warehouseId,
          buildingId: building.id,
          palletIds,
          ...outContent(input),
        },
      })),
      eventText({ key: "pallets.takenOut", values: said(pallets) }),
    );
  };
  return (
    <PanelPage
      title={t("title", { count: pallets.length })}
      facts={factsOf(pallets)}
      parent={HOME}
      onSubmit={save}
      foot={
        <TaskFoot
          task={task}
          danger
          disabled={onTop !== null || counted !== undefined}
          label={t("save", { count: pallets.length })}
        />
      }
    >
      {onTop ? (
        <Hint
          text={errorText("ON_TOP", {
            pallet: onTop.pallet.code,
            top: onTop.top.code,
          })}
        />
      ) : null}
      {counted === undefined ? null : (
        <Hint text={errorText("PLACE_BEING_COUNTED", { place: counted })} />
      )}
      {booked ? (
        <Notice tone="warning" title={t("booked", { count: booked })} />
      ) : null}
      <OutFields
        value={input}
        onChange={setTyped}
        tried={tried}
        errorOf={task.errorOf}
      />
      <p className="text-sm">
        {worth === undefined
          ? t("leaves", { amount })
          : t("leavesWorth", { amount, worth: words.money(worth) })}
      </p>
      <TaskState task={task} />
    </PanelPage>
  );
}
