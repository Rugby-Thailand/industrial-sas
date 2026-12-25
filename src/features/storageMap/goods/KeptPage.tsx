"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { useQuery } from "@/lib/convex/react";
import type { RefValue } from "@/lib/convex/clientRef";
import { deliveryRefs } from "@/lib/convex/stockApi";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import { palletCount } from "../../../../convex/model/stock/receiving";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Choices } from "../parts/Choices";
import { NumberBox } from "../parts/NumberBox";
import { TaskFoot } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { TextLine } from "../parts/fields";
import { FormEnd } from "./FormEnd";
import { COMING_IN } from "../parts/address";
import { MOST_AT_ONCE } from "../parts/inParts";

type Kept = NonNullable<
  RefValue<typeof deliveryRefs.keptApart>
>["items"][number];
type Decision = "keep" | "sendBack";

/** Goods beside the stock, until somebody keeps them or sends them back. */
export function KeptPage({ id }: { readonly id: string | undefined }) {
  const t = useTranslations("StockGoods.kept");
  const { warehouseId, building } = useDesk();
  const outcome = useQuery(deliveryRefs.keptApart, {
    warehouseId,
    buildingId: building.id,
  });
  const live = outcome?.ok
    ? outcome.value?.items.find((item) => item.id === id)
    : undefined;
  // They leave the list with the answer of the change that decided it.
  const [seen, setSeen] = useState(live);
  if (live && seen !== live) setSeen(live);
  if (seen) return <Decide kept={seen} gone={outcome?.ok === true && !live} />;
  return (
    <PanelPage title={t("title")} parent={COMING_IN}>
      <DataGate outcome={outcome}>
        {() => <EmptyState title={t("gone")} />}
      </DataGate>
    </PanelPage>
  );
}

function Decide({
  kept,
  gone,
}: {
  readonly kept: Kept;
  readonly gone: boolean;
}) {
  const t = useTranslations("StockGoods.kept");
  const words = useWords();
  const { errorText, eventText, reasonText } = useStockTexts();
  const { warehouseId, board } = useDesk();
  const { product, pieces, supplierName: from } = kept;
  const usual = board.products.get(product.productId)?.perPallet ?? pieces;
  const unit = words.unitOf([product.productId]);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [each, setEach] = useState<number | null | undefined>(undefined);
  const [reference, setReference] = useState("");
  const [tried, setTried] = useState(false);
  const reset = () => {
    setDecision(null);
    setEach(undefined);
    setReference("");
  };
  const task = useStockTask(deliveryRefs.decide, {
    dirty: decision !== null,
    reset,
  });
  const perPallet = each === undefined ? usual : each;
  const pallets = perPallet ? palletCount(pieces, perPallet) : 0;
  const amount = words.pieces(pieces, product.productId);
  const title = t("titleOf", { product: product.name });
  if (gone && !task.busy)
    return (
      <PanelPage title={title} parent={COMING_IN}>
        <EmptyState title={t("gone")} />
      </PanelPage>
    );

  function save() {
    setTried(true);
    if (decision === "keep") {
      if (!perPallet || pallets > MOST_AT_ONCE) return;
      task.send(
        {
          warehouseId,
          keptId: kept.id,
          keep: true,
          piecesPerPallet: perPallet,
        },
        eventText({
          key: "flows.kept",
          values: { pieces, unit, from, pallets },
        }),
      );
    } else if (decision === "sendBack") {
      const typed = reference.trim();
      task.send(
        {
          warehouseId,
          keptId: kept.id,
          keep: false,
          ...(typed ? { reference: typed } : {}),
        },
        eventText({
          key: "flows.sentBack",
          values: { pieces, unit, from, reference: typed || kept.number },
        }),
      );
    }
  }
  return (
    <PanelPage
      title={title}
      facts={kept.number}
      parent={COMING_IN}
      onSubmit={save}
      foot={
        <TaskFoot
          task={task}
          label={t(decision === "sendBack" ? "saveBack" : "saveKeep")}
        />
      }
    >
      <DescriptionList
        layout="columns"
        items={[
          { label: t("amount"), value: amount },
          { label: t("lot"), value: kept.lot },
          { label: t("from"), value: from },
          { label: t("why"), value: reasonText(kept.reason) },
          {
            label: t("since"),
            value: words.line(words.moment(kept.at), kept.by.name),
          },
        ]}
      />
      <Choices<Decision>
        label={t("what")}
        value={decision}
        options={[
          { value: "keep", label: t("keep"), help: t("keepHelp") },
          { value: "sendBack", label: t("sendBack"), help: t("backHelp") },
        ]}
        onValueChange={(next) => {
          setDecision(next);
          task.clear();
        }}
        error={tried && decision === null ? t("choose") : undefined}
      />
      {decision === "keep" ? (
        <NumberBox
          label={t("perPallet")}
          value={perPallet}
          whole={countsWhole(product.unit)}
          max={9_999_999}
          unit={product.unit}
          {...(pallets > 0 && pallets <= MOST_AT_ONCE
            ? { hint: t("becomes", { count: pallets }) }
            : {})}
          onChange={(next) => {
            setEach(next);
            task.clear();
          }}
          error={
            pallets > MOST_AT_ONCE
              ? errorText("TOO_MANY_PALLETS", { most: MOST_AT_ONCE })
              : tried && !perPallet
                ? errorText("PER_PALLET_INVALID", { product: product.name })
                : task.errorOf("piecesPerPallet")
          }
          disabled={task.busy}
        />
      ) : null}
      {decision === "sendBack" ? (
        <>
          <Notice title={t("neverIn")} />
          <TextLine
            label={t("reference")}
            value={reference}
            onValueChange={(next) => {
              setReference(next);
              task.clear();
            }}
            error={task.errorOf("reference")}
          />
        </>
      ) : null}
      <FormEnd task={task} />
    </PanelPage>
  );
}
