"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DescriptionList,
  type DescriptionItem,
} from "@/components/ui/DescriptionList";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import {
  historyRefs,
  lotRefs,
  type HistoryLine,
  type LotPage as Lot,
} from "@/lib/convex/stockApi";
import { usePaged, type Paged } from "../data/usePaged";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { PagedGroup } from "../parts/PagedGroup";
import { useWords } from "../parts/useWords";
import { inParts } from "../parts/inParts";
import { TaskState } from "../parts/TaskParts";
import { useParts } from "../parts/useParts";
import { palletsBehind } from "./lotDates";
import { useHeld } from "../parts/useHeld";
import { SpotList } from "./SpotList";
import { useSpots } from "./useSpots";

const LATEST = 20;

/** One lot: its dates, what is left of it and what happened to it. */
export function LotPage({ live }: { readonly live: Lot }) {
  const t = useTranslations("StockGoods.lot");
  const words = useWords();
  const { eventText } = useStockTexts();
  const { warehouseId, building, buildings, board, open } = useDesk();
  const mayApprove = useCan("stock", "approveStock");
  const task = useParts(lotRefs.hold);
  const lot = useHeld(live, task.busy);
  const { product, expiresOn, code, expired } = lot;
  const spots = useSpots(product.productId, code);
  // The type of the items gets lost in `usePaged` for answers with a refusal.
  const history: Paged<HistoryLine> = usePaged(
    historyRefs.about,
    { warehouseId, subject: lot.subject },
    LATEST,
  );
  const amount = (pieces: number) => words.pieces(pieces, product.productId);
  const here = lot.pallets.filter((one) => one.building?.id === building.id);
  const held = here.filter(({ hold }) => hold !== null);
  const behind = palletsBehind(lot).length;
  const left = expiresOn === null ? null : words.daysTo(expiresOn);
  const soon =
    left !== null &&
    !expired &&
    left <= board.rules.expirySoonDays &&
    lot.pallets.length > 0;
  const facts: (DescriptionItem | false)[] = [
    { label: t("left"), value: amount(lot.left) },
    expiresOn !== null && {
      label: t("bestBefore"),
      value: words.day(expiresOn),
    },
    { label: t("arrived"), value: words.day(lot.receivedOn) },
    lot.supplierName !== null && {
      label: t("from"),
      value: lot.supplierName,
    },
    lot.supplierLot !== null && {
      label: t("supplierLot"),
      value: lot.supplierLot,
    },
    lot.unitCost !== undefined && {
      label: t("cost"),
      value: lot.unitCost === null ? t("notKnown") : words.money(lot.unitCost),
    },
    lot.value !== undefined &&
      lot.value !== null && {
        label: t("value"),
        value: words.money(lot.value),
      },
  ];
  /** Pallets in our other buildings, building by building. */
  const others = buildings.flatMap((other) => {
    const there = lot.pallets.filter((one) => one.building?.id === other.id);
    return other.id !== building.id && there.length
      ? [{ id: other.id, name: other.name, there }]
      : [];
  });
  const onTheWay = lot.pallets.filter((one) => one.onTheWay).length;
  return (
    <PanelPage
      title={t("title", { lot: code })}
      facts={
        <button
          type="button"
          className="cursor-pointer rounded-sm text-left font-medium text-link underline-offset-4 focus-ring hover:underline"
          onClick={() => open({ at: "product", id: product.productId })}
        >
          {product.name}
        </button>
      }
      parent={{ at: "product", id: product.productId }}
      foot={
        mayApprove ? (
          <>
            {held.length ? (
              <Button
                type="button"
                variant="outline"
                pending={task.busy}
                onClick={() =>
                  task.run(
                    // The server takes the pallets of a part itself.
                    inParts(held.map(({ id }) => id)).map((ids) => ({
                      ids,
                      content: {
                        warehouseId,
                        lotId: lot.id,
                        buildingId: building.id,
                        on: false,
                        reason: "",
                      },
                    })),
                    eventText({
                      key: "flows.lotReleased",
                      values: { pallets: held.length, lot: code },
                    }),
                    { stay: true },
                  )
                }
              >
                {t("endHold")}
              </Button>
            ) : null}
            {held.length < here.length ? (
              <Button
                type="button"
                variant="outline"
                disabled={task.busy}
                onClick={() => open({ at: "hold", id: lot.id, tab: "lot" })}
              >
                {t("hold")}
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={task.busy}
              onClick={() => open({ at: "lotEdit", id: lot.id })}
            >
              {t("correct")}
            </Button>
          </>
        ) : null
      }
    >
      {expired && lot.pallets.length ? (
        <Notice
          tone="danger"
          title={t("expired")}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => open({ at: "expired" })}
            >
              {t("checkExpired")}
            </Button>
          }
        />
      ) : null}
      {soon ? (
        <Notice tone="warning" title={t("soon", { days: left })} />
      ) : null}
      {held.length ? (
        <Notice tone="warning" title={t("held", { count: held.length })} />
      ) : null}
      <DescriptionList
        layout="dense"
        items={facts.filter((fact) => fact !== false)}
      />
      {lot.more ? <Notice title={t("more")} /> : null}
      {behind ? (
        <Notice tone="warning" title={t("behind", { count: behind })} />
      ) : null}
      <SpotList
        title={t("spots")}
        empty={t(lot.pallets.length ? "noSpots" : "nothingLeft")}
        legend={t("lit", { lot: code })}
        spots={spots}
      />
      <Group title={t("others")} items={others} keyOf={({ id }) => id}>
        {({ id, name, there }) => (
          <ListRow
            title={name}
            facts={words.line(
              words.pallets(there.length),
              amount(there.reduce((sum, { pieces }) => sum + pieces, 0)),
            )}
            onOpen={() => open({ at: "lot", id: lot.id }, { buildingId: id })}
          />
        )}
      </Group>
      {onTheWay ? (
        <p className="text-sm text-muted">
          {t("onTheWay", { count: onTheWay })}
        </p>
      ) : null}
      <PagedGroup
        title={t("history")}
        paged={history}
        keyOf={({ id }) => id}
        empty={t("noHistory")}
      >
        {(entry) => <HistoryRow entry={entry} />}
      </PagedGroup>
      <TaskState task={task} />
    </PanelPage>
  );
}

/** One change of the past: what, when, who, and whether it was undone. */
function HistoryRow({ entry }: { readonly entry: HistoryLine }) {
  const t = useTranslations("StockGoods.lot");
  const words = useWords();
  const { eventText, reasonText } = useStockTexts();
  const { open } = useDesk();
  return (
    <ListRow
      title={<span className="font-normal">{eventText(entry.text)}</span>}
      facts={words.line(
        words.moment(entry.at),
        entry.by.name,
        entry.reason && reasonText(entry.reason),
        entry.undone && t("undone"),
      )}
      onOpen={() => open({ at: "entry", id: entry.id })}
    />
  );
}
