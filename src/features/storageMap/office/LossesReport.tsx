"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { Segmented } from "@/components/ui/Segmented";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { stockReportRefs } from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { Group } from "../parts/Group";
import { Figure } from "../parts/Meter";
import { useWords } from "../parts/useWords";
import { ColumnChart } from "./ColumnChart";
import { CutOff } from "./CutOff";

type Losses = NonNullable<RefValue<typeof stockReportRefs.losses>>;
type By = "pieces" | "money";

export function LossesReport() {
  const { warehouseId, building } = useDesk();
  return (
    <DataGate
      outcome={useQuery(stockReportRefs.losses, {
        warehouseId,
        buildingId: building.id,
      })}
    >
      {(losses) => (losses ? <LossesOf losses={losses} /> : null)}
    </DataGate>
  );
}

function LossesOf({ losses }: { readonly losses: Losses }) {
  const t = useTranslations("StockOffice.losses");
  const format = useFormatter();
  const { open } = useDesk();
  const { reasonText } = useStockTexts();
  const words = useWords();
  const [chosen, setBy] = useState<By>("pieces");
  const { since, lost, foundAgain, months, reasons, products, more } = losses;
  const { unpriced = 0 } = losses;
  /** Only who may see costs gets values from the server. */
  const priced = "value" in lost;
  const by = priced ? chosen : "pieces";
  const figure = (sum: { readonly pieces: number; readonly value?: number }) =>
    by === "money" ? (sum.value ?? 0) : sum.pieces;
  const partOf = (sum: Parameters<typeof figure>[0]) =>
    figure(lost) > 0 ? figure(sum) / figure(lost) : 0;
  const say = (value: number) =>
    by === "money" ? words.money(value) : words.pieces(value);
  const most = <T extends Parameters<typeof figure>[0]>(lines: readonly T[]) =>
    [...lines].sort((a, b) => figure(b) - figure(a));
  const monthOf = (month: string, length: "short" | "long") =>
    format.dateTime(new Date(`${month.slice(0, 7)}-01T00:00:00Z`), {
      timeZone: "UTC",
      month: length,
      ...(length === "long" ? { year: "numeric" } : {}),
    });
  const again =
    foundAgain.pieces > 0 ? (
      <p className="text-sm text-muted">
        {t("foundAgain", { amount: say(figure(foundAgain)) })}
      </p>
    ) : null;
  if (lost.pieces === 0)
    return (
      <>
        {more ? <CutOff of="days" /> : null}
        <EmptyState
          compact
          title={t("nothing")}
          body={t("since", { month: monthOf(since, "long") })}
        />
        {again}
      </>
    );
  return (
    <>
      {more ? <CutOff of="days" /> : null}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-2xl leading-8 font-semibold tabular-nums">
            {say(figure(lost))}
          </p>
          <p className="text-xs leading-4 text-muted">
            {t("lostSince", { month: monthOf(since, "long") })}
          </p>
        </div>
        {priced ? (
          <Segmented
            label={t("countIn")}
            value={by}
            className="shrink-0"
            options={[
              { value: "pieces", label: t("pieces") },
              { value: "money", label: t("money") },
            ]}
            onValueChange={setBy}
          />
        ) : null}
      </div>
      {by === "money" && unpriced > 0 ? (
        <Notice
          tone="warning"
          title={t("unpriced", { amount: words.pieces(unpriced) })}
        />
      ) : null}
      <ColumnChart
        title={t("byMonth")}
        head={t("month")}
        columns={months.map(({ month }) => ({
          id: month,
          label: monthOf(month, "short"),
          name: monthOf(month, "long"),
        }))}
        series={[{ name: t("lost"), values: months.map(figure) }]}
        say={say}
      />
      <Group
        title={t("byReason")}
        items={most(reasons)}
        keyOf={(line) => line.reasons.join()}
      >
        {(line) => (
          <ListRow
            title={
              line.reasons.length
                ? reasonText(line.reasons.join())
                : t("noReason")
            }
            value={
              <Figure wide share={partOf(line)}>
                {say(figure(line))}
              </Figure>
            }
          />
        )}
      </Group>
      <Group
        title={t("byProduct")}
        items={most(products)}
        keyOf={({ productId }) => productId}
      >
        {(line) => (
          <ListRow
            arrow={false}
            title={line.product}
            value={
              <Figure wide share={partOf(line)}>
                {by === "money"
                  ? say(figure(line))
                  : `${format.number(line.pieces)} ${line.unit}`}
              </Figure>
            }
            onOpen={() => open({ at: "product", id: line.productId })}
          />
        )}
      </Group>
      {again}
    </>
  );
}
