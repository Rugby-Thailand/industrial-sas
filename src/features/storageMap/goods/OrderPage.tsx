"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { deliveryRefs, type ProductPage } from "@/lib/convex/stockApi";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import { addDays } from "../../../../convex/model/hr/calendar";
import { palletCount } from "../../../../convex/model/stock/receiving";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { NumberBox } from "../parts/NumberBox";
import { TaskFoot } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { useHeld } from "../parts/useHeld";
import { DayField, PAIR, TextLine } from "../parts/fields";
import { FormEnd } from "./FormEnd";
import {
  SupplierField,
  supplierFrom,
  useSupplier,
  type Supplier,
} from "./supplier";

const MOST = 9_999_999;
/** Days until goods are needed, when nobody says. */
const WITHIN = 7;

interface Draft {
  readonly quantity: number | null;
  readonly neededBy: string;
  readonly supplier: Supplier;
  readonly note: string;
}

/** Asks for more of a product. Somebody still has to order it. */
export function OrderPage({ live }: { readonly live: ProductPage }) {
  const t = useTranslations("StockGoods.order");
  const words = useWords();
  const { warehouseId, building, today } = useDesk();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tried, setTried] = useState(false);
  const task = useStockTask(deliveryRefs.save, {
    dirty: draft !== null,
    reset: () => setDraft(null),
  });
  const page = useHeld(live, task.busy);
  const { product, settings, here, minimum, coming, wanted, usePerDay } = page;
  const usual = supplierFrom(settings);
  const form = draft ?? {
    quantity: wanted || settings.piecesPerPallet,
    neededBy: addDays(today, WITHIN),
    supplier: usual,
    note: "",
  };
  const change = (part: Partial<Draft>) => {
    setDraft({ ...form, ...part });
    task.clear();
  };
  const supplier = useSupplier(form.supplier);
  const amount = (pieces: number) => words.pieces(pieces, product.productId);
  const { quantity } = form;
  const pallets =
    settings.piecesPerPallet && quantity
      ? palletCount(quantity, settings.piecesPerPallet)
      : 0;

  function send() {
    setTried(true);
    if (!quantity || !form.neededBy) return;
    const note = form.note.trim();
    task.send(
      {
        warehouseId,
        buildingId: building.id,
        asked: true,
        ...supplier.args,
        expectedOn: form.neededBy,
        ...(note ? { note } : {}),
        lines: [{ productId: product.productId, quantity }],
      },
      t("sent", { amount: amount(quantity), product: product.name }),
    );
  }
  return (
    <PanelPage
      title={t("title")}
      facts={product.name}
      parent={{ at: "product", id: product.productId }}
      onSubmit={send}
      foot={<TaskFoot task={task} label={t("save")} />}
    >
      <DescriptionList
        layout="columns"
        items={[
          { label: t("here"), value: amount(here.pieces) },
          { label: t("coming"), value: amount(coming) },
          {
            label: t("minimum"),
            value: minimum ? amount(minimum.least) : t("noMinimum"),
          },
          {
            label: t("use"),
            value:
              usePerDay < 0.5
                ? t("hardlyUsed")
                : t("perDay", { amount: amount(Math.round(usePerDay)) }),
          },
        ]}
      />
      <div className={PAIR}>
        <NumberBox
          label={t("pieces")}
          value={quantity}
          whole={countsWhole(product.unit)}
          max={MOST}
          unit={product.unit}
          {...(pallets ? { hint: t("isPallets", { count: pallets }) } : {})}
          onChange={(next) => change({ quantity: next })}
          error={tried && !quantity ? t("howMany") : task.errorOf("lines")}
          disabled={task.busy}
        />
        <DayField
          label={t("neededBy")}
          value={form.neededBy}
          min={today}
          onValueChange={(neededBy) => change({ neededBy })}
          error={
            tried && !form.neededBy
              ? t("chooseDay")
              : task.errorOf("expectedOn")
          }
        />
      </div>
      <SupplierField
        label={t("from")}
        value={form.supplier}
        known={supplier}
        onValueChange={(next) => change({ supplier: next })}
        error={task.errorOf("supplierName") ?? task.errorOf("supplierId")}
      />
      <TextLine
        label={t("note")}
        value={form.note}
        maxLength={500}
        onValueChange={(note) => change({ note })}
        error={task.errorOf("note")}
      />
      <FormEnd task={task} />
    </PanelPage>
  );
}
