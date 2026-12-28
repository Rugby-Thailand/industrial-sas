"use client";

import { ListFilter } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useCallback, useMemo, useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { stockReportRefs } from "@/lib/convex/stockApi";
import { intlLocale } from "@/lib/dateFormat";
import type { BoardProduct } from "../../../../convex/model/stock/board";
import { useDesk } from "../desk/DeskContext";
import { Group } from "../parts/Group";
import { Figure } from "../parts/Meter";
import { ProductPicker } from "../parts/ProductPicker";
import { useWords } from "../parts/useWords";
import { ColumnChart } from "./ColumnChart";
import { CutOff } from "./CutOff";

type Flow = NonNullable<RefValue<typeof stockReportRefs.flow>>;
/** Longer than this says nothing: what leaves will have changed by then. */
const LONG_DAYS = 730;
/** Days that fill the bar. */
const A_YEAR = 365;

export function FlowReport() {
  const { warehouseId, building } = useDesk();
  const [productId, setProductId] = useState<string | null>(null);
  return (
    <>
      <ProductChoice value={productId} onValueChange={setProductId} />
      <DataGate
        outcome={useQuery(stockReportRefs.flow, {
          warehouseId,
          buildingId: building.id,
          ...(productId === null ? {} : { productId }),
        })}
      >
        {(flow) => (flow ? <FlowOf flow={flow} productId={productId} /> : null)}
      </DataGate>
    </>
  );
}

/** One line for "all products"; the search opens when somebody wants one. */
function ProductChoice({
  value,
  onValueChange,
}: {
  readonly value: string | null;
  readonly onValueChange: (productId: string | null) => void;
}) {
  const t = useTranslations("StockOffice.flow");
  const { board } = useDesk();
  const [choosing, setChoosing] = useState(false);
  const { pallets } = board.stock;
  const here = useMemo(
    () => new Set([...pallets.values()].map(({ pallet }) => pallet.productId)),
    [pallets],
  );
  const { loading } = board.stock;
  // While the pallets are coming in every product may be here.
  const only = useCallback(
    ({ id }: BoardProduct) => loading || here.has(id),
    [loading, here],
  );
  if (choosing)
    return (
      <div className="space-y-1">
        <ProductPicker
          label={t("product")}
          value={null}
          only={only}
          onValueChange={(next) => {
            setChoosing(false);
            onValueChange(next);
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setChoosing(false);
            onValueChange(null);
          }}
        >
          {t("all")}
        </Button>
      </div>
    );
  return (
    <RowList>
      <ListRow
        title={
          value === null
            ? t("all")
            : (board.products.get(value)?.name ?? t("product"))
        }
        actions={
          <>
            {value === null ? null : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onValueChange(null)}
              >
                {t("showAll")}
              </Button>
            )}
            <IconButton
              variant="ghost"
              label={t("choose")}
              onClick={() => setChoosing(true)}
            >
              <ListFilter aria-hidden="true" />
            </IconButton>
          </>
        }
      />
    </RowList>
  );
}

function FlowOf({
  flow: { weeks, fromSheets, lasting, more, moreDays },
  productId,
}: {
  readonly flow: Flow;
  readonly productId: string | null;
}) {
  const t = useTranslations("StockOffice.flow");
  const format = useFormatter();
  const locale = useLocale();
  const { open } = useDesk();
  const words = useWords();
  // Day first in English too, as everywhere beside the map.
  const dayOf = (iso: string, month: "short" | "long") =>
    new Intl.DateTimeFormat(intlLocale(locale), {
      timeZone: "UTC",
      day: "numeric",
      month,
    }).format(new Date(`${iso}T00:00:00Z`));
  const quiet = weeks.every((week) => week.in === 0 && week.out === 0);
  return (
    <>
      {more ? <CutOff /> : null}
      {moreDays ? <CutOff of="days" /> : null}
      {quiet ? (
        <p role="status" className="text-sm text-muted">
          {t("quiet")}
        </p>
      ) : (
        <ColumnChart
          title={t("aWeek")}
          head={t("week")}
          columns={weeks.map(({ from }) => ({
            id: from,
            label: dayOf(from, "short"),
            name: t("weekFrom", { date: dayOf(from, "long") }),
          }))}
          series={[
            { name: t("cameIn"), values: weeks.map((week) => week.in) },
            { name: t("wentOut"), values: weeks.map(({ out }) => out) },
          ]}
          say={(value) => words.pieces(value, productId ?? undefined)}
          cell={words.number}
        />
      )}
      {fromSheets > 0 ? (
        <p className="text-xs text-muted">
          {t("fromSheets", {
            amount: words.pieces(fromSheets, productId ?? undefined),
          })}
        </p>
      ) : null}
      <Group
        title={t("lasting")}
        helpText={t("lastingHelp")}
        items={lasting}
        keyOf={(line) => line.productId}
      >
        {({ productId: id, product, unit, pieces, perDay, days }) => (
          <ListRow
            arrow={false}
            title={product}
            value={
              days === null ? (
                <span title={t("stands")} className="font-normal text-muted">
                  <span aria-hidden="true">–</span>
                  <span className="sr-only">{t("stands")}</span>
                </span>
              ) : (
                <Figure
                  share={days / A_YEAR}
                  said={words.line(
                    days > LONG_DAYS
                      ? t("long")
                      : t("lasts", { count: Math.floor(days) }),
                    t("here", { amount: `${format.number(pieces)} ${unit}` }),
                    t("perDay", {
                      amount: `${format.number(perDay, { maximumFractionDigits: 1 })} ${unit}`,
                    }),
                  )}
                >
                  {days > LONG_DAYS
                    ? t("long")
                    : words.daysShort(Math.floor(days))}
                </Figure>
              )
            }
            onOpen={() => open({ at: "product", id })}
          />
        )}
      </Group>
    </>
  );
}
