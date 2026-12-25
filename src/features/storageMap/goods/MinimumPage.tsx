"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { stockProductRefs, type ProductPage } from "@/lib/convex/stockApi";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { INLINE } from "../parts/fields";
import { NumberBox } from "../parts/NumberBox";
import { useStockTask } from "../parts/useStockTask";
import { useHeld } from "../parts/useHeld";
import { FormEnd } from "./FormEnd";

const MOST = 9_999_999;

interface Draft {
  readonly least: number | null;
  readonly orderUpTo: number | null;
}

/** How much of a product should always be in this building. */
export function MinimumPage({ live }: { readonly live: ProductPage }) {
  const t = useTranslations("StockGoods.minimum");
  const { errorText, eventText } = useStockTexts();
  const { warehouseId, building, back } = useDesk();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tried, setTried] = useState(false);
  const task = useStockTask(stockProductRefs.setMinimum, {
    dirty: draft !== null,
    reset: () => setDraft(null),
  });
  const { product, minimum } = useHeld(live, task.busy);
  const { least, orderUpTo } = draft ?? {
    least: minimum?.least ?? null,
    orderUpTo: minimum?.orderUpTo ?? null,
  };
  const change = (part: Partial<Draft>) => {
    setDraft({ least, orderUpTo, ...part });
    task.clear();
  };
  const tooLow = least !== null && orderUpTo !== null && orderUpTo < least;
  const at = {
    warehouseId,
    buildingId: building.id,
    productId: product.productId,
  };
  const parent = { at: "product", id: product.productId } as const;
  return (
    <PanelPage
      title={t("title")}
      facts={t("of", { product: product.name, building: building.name })}
      parent={parent}
      onSubmit={() => {
        setTried(true);
        if (!least || tooLow) return;
        // Nothing to save: it is as it was.
        if (!draft) return back(parent);
        task.send(
          { ...at, least, orderUpTo },
          eventText({
            key: "flows.minimumSet",
            values: {
              product: product.name,
              pieces: least,
              unit: product.unit,
            },
          }),
        );
      }}
      foot={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={task.busy}
            onClick={() =>
              minimum
                ? task.send(
                    { ...at, least: null },
                    eventText({
                      key: "flows.minimumRemoved",
                      values: { product: product.name },
                    }),
                  )
                : back(parent)
            }
          >
            {t(minimum ? "remove" : "cancel")}
          </Button>
          <Button type="submit" pending={task.busy}>
            {t("save")}
          </Button>
        </>
      }
    >
      <NumberBox
        className={INLINE}
        label={t("least")}
        value={least}
        whole={countsWhole(product.unit)}
        max={MOST}
        unit={product.unit}
        onChange={(next) => change({ least: next })}
        error={tried && !least ? t("enterNumber") : task.errorOf("least")}
        disabled={task.busy}
      />
      <NumberBox
        className={INLINE}
        label={t("orderUpTo")}
        value={orderUpTo}
        whole={countsWhole(product.unit)}
        max={MOST}
        unit={product.unit}
        hint={t("orderUpToHelp")}
        onChange={(next) => change({ orderUpTo: next })}
        error={
          tooLow
            ? errorText("ORDER_LEVEL_TOO_LOW", {
                pieces: least,
                unit: product.unit,
              })
            : task.errorOf("orderUpTo")
        }
        disabled={task.busy}
      />
      <FormEnd task={task} />
    </PanelPage>
  );
}
