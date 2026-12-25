"use client";

import { Download } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { stockReportRefs } from "@/lib/convex/stockApi";
import { downloadCsv, toCsv } from "@/lib/csv";
import { useDesk } from "../desk/DeskContext";
import { Group } from "../parts/Group";
import { useWords } from "../parts/useWords";
import { Figure } from "../parts/Meter";
import { SplitBar } from "../parts/SplitBar";
import { useRights } from "../parts/useRights";
import { CutOff } from "./CutOff";

type Value = NonNullable<RefValue<typeof stockReportRefs.value>>;

export function ValueReport() {
  const { warehouseId, building } = useDesk();
  return (
    <DataGate
      outcome={useQuery(stockReportRefs.value, {
        warehouseId,
        buildingId: building.id,
      })}
    >
      {(value) => (value ? <ValueOf value={value} /> : null)}
    </DataGate>
  );
}

function ValueOf({ value: report }: { readonly value: Value }) {
  const t = useTranslations("StockOffice.value");
  const format = useFormatter();
  const { building, open, today } = useDesk();
  const words = useWords();
  const { approve } = useRights();
  const { value, old, expired, oldDays, coming, products, lots, more } = report;
  const road = [
    coming.value > 0 && t("coming", { value: words.money(coming.value) }),
    coming.free > 0 && t("comingFree", { count: coming.free }),
  ].filter((line) => line !== false);
  if (lots.length === 0)
    return (
      <EmptyState
        compact
        title={t("nothing", { building: building.name })}
        {...(road.length ? { body: words.line(...road) } : {})}
      />
    );
  const free = lots.filter(({ unitCost }) => unitCost === undefined);
  const amount = (pieces: number, unit: string) =>
    words.line(`${format.number(pieces)} ${unit}`);
  const share = (part: number) =>
    part > 0 && part < 0.01
      ? t("underOne")
      : format.number(part, { style: "percent", maximumFractionDigits: 0 });
  const lotName = (lot: string) => (lot ? t("lot", { lot }) : t("noLot"));
  const exported = () =>
    downloadCsv(
      `value-${building.code}-${today}.csv`,
      toCsv(
        (["product", "lot", "pallets", "pieces", "cost", "value"] as const).map(
          (name) => t(`columns.${name}`),
        ),
        lots.map((lot) => [
          lot.product,
          lot.lot,
          lot.pallets,
          lot.pieces,
          lot.unitCost,
          lot.unitCost === undefined ? undefined : lot.value,
        ]),
      ),
    );
  return (
    <>
      {more ? <CutOff /> : null}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-2xl leading-8 font-semibold tabular-nums">
            {words.money(value)}
          </p>
          <p className="text-xs leading-4 text-muted">
            {words.line(t("atCost"), ...road)}
          </p>
        </div>
        <IconButton
          variant="ghost"
          label={t("export")}
          className="shrink-0"
          onClick={exported}
        >
          <Download aria-hidden="true" />
        </IconButton>
      </div>
      {free.length ? (
        <Notice tone="warning" title={t("without", { count: free.length })} />
      ) : null}
      <SplitBar
        parts={[
          {
            key: "fresh",
            label: t("fresh"),
            share: value - old - expired,
            figure: words.money(value - old - expired),
            tone: "one",
          },
          {
            key: "old",
            label: t("old", { count: oldDays }),
            share: old,
            figure: words.money(old),
            tone: "warning",
          },
          {
            key: "expired",
            label: t("expired"),
            share: expired,
            figure: words.money(expired),
            tone: "danger",
            onOpen: () => open({ at: "expired" }),
          },
        ]}
      />
      <Group
        title={t("byProduct")}
        items={products}
        keyOf={({ productId }) => productId}
      >
        {(line) => (
          <ListRow
            arrow={false}
            title={line.product}
            value={
              <Figure
                wide
                share={line.share}
                said={words.line(
                  words.money(line.value),
                  t("share", { share: share(line.share) }),
                  amount(line.pieces, line.unit),
                )}
              >
                {words.money(line.value)}
              </Figure>
            }
            onOpen={() => open({ at: "product", id: line.productId })}
          />
        )}
      </Group>
      <Group
        title={t("freeLots")}
        items={free}
        keyOf={({ productId, lot }) => `${productId}/${lot}`}
      >
        {({ productId, product, lot, lotId, pieces, unit }) => (
          <ListRow
            title={product}
            facts={words.line(lotName(lot), amount(pieces, unit))}
            {...(lotId
              ? { onOpen: () => open({ at: "lot", id: lotId }) }
              : { onOpen: () => open({ at: "product", id: productId }) })}
            actions={
              lotId && approve ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => open({ at: "lotEdit", id: lotId })}
                >
                  {t("addCost")}
                </Button>
              ) : undefined
            }
          />
        )}
      </Group>
    </>
  );
}
