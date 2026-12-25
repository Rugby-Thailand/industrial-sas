"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { TextLink } from "@/components/ui/TextLink";
import { stockProductRefs, type ProductPage } from "@/lib/convex/stockApi";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { INLINE } from "../parts/fields";
import { NumberBox } from "../parts/NumberBox";
import { TaskFoot } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import {
  metresOf,
  sizeMm,
  SizeFields,
  type SizeInput,
} from "../parts/SizeFields";
import { useHeld } from "../parts/useHeld";
import { FormEnd } from "./FormEnd";
import {
  sameSupplier,
  SupplierField,
  supplierFrom,
  useSupplier,
  type Supplier,
} from "./supplier";

const MOST = 9_999_999;
const A_YEAR = 365;
/** The server takes up to ten years. */
const MOST_DAYS = 3_650;
const MOST_COST = 10_000_000;

interface Draft {
  readonly each: number | null;
  readonly size: SizeInput;
  readonly supplier: Supplier;
  readonly dated: boolean;
  readonly days: number | null;
  readonly cost: number | null;
}

/** What the stock has to know about a product to receive and place it. */
export function ProductSettings({ live }: { readonly live: ProductPage }) {
  const t = useTranslations("StockGoods.settings");
  const { errorText, eventText } = useStockTexts();
  const { warehouseId, building, back } = useDesk();
  const [draft, setDraft] = useState<Draft | null>(null);
  /** The settings the draft began with: only what differs is saved. */
  const [from, setFrom] = useState(live.settings);
  const [tried, setTried] = useState(false);
  const was = draft ? from : live.settings;
  const initial: Draft = {
    each: was.piecesPerPallet,
    size: metresOf({
      w: was.size?.widthMm ?? null,
      d: was.size?.depthMm ?? null,
      h: was.size?.heightMm ?? null,
    }),
    supplier: supplierFrom(was),
    dated: was.shelfLifeDays !== null,
    days: was.shelfLifeDays ?? A_YEAR,
    cost: was.unitCost ?? null,
  };
  const form = draft ?? initial;
  const supplier = useSupplier(form.supplier, initial.supplier);
  const seesCost = was.unitCost !== undefined;
  const { w, d, h } = form.size;
  const noSize = w === null && d === null && h === null;
  const size = noSize ? null : sizeMm(form.size);
  const days = form.dated ? form.days : null;
  const changed = {
    ...(form.each !== null && form.each !== was.piecesPerPallet
      ? { piecesPerPallet: form.each }
      : {}),
    ...(size?.widthMm !== was.size?.widthMm ||
    size?.depthMm !== was.size?.depthMm ||
    size?.heightMm !== was.size?.heightMm
      ? { size }
      : {}),
    ...(days === was.shelfLifeDays ? {} : { shelfLifeDays: days }),
    ...(sameSupplier(form.supplier, initial.supplier) ? {} : supplier.args),
    ...(seesCost && form.cost !== was.unitCost ? { unitCost: form.cost } : {}),
  };
  const unclear =
    (form.each === null && was.piecesPerPallet !== null) ||
    (!noSize && size === null) ||
    (form.dated && !form.days);
  const task = useStockTask(stockProductRefs.save, {
    dirty: Object.keys(changed).length > 0 || unclear,
    reset: () => setDraft(null),
  });
  const { product, settings } = useHeld(live, task.busy);
  const change = (part: Partial<Draft>) => {
    if (!draft) setFrom(settings);
    setDraft({ ...form, ...part });
    task.clear();
  };
  const parent = { at: "product", id: product.productId } as const;

  function save() {
    setTried(true);
    const wrong =
      (form.each === null && was.piecesPerPallet !== null) ||
      form.each === 0 ||
      (!noSize && size === null) ||
      (form.dated && !(form.days && form.days <= MOST_DAYS)) ||
      (form.cost !== null && form.cost > MOST_COST);
    if (wrong || task.busy) return;
    // Nothing to save: it is as it was.
    if (!Object.keys(changed).length) {
      setDraft(null);
      return back(parent);
    }
    task.send(
      {
        warehouseId,
        productId: product.productId,
        buildingId: building.id,
        ...changed,
      },
      eventText({
        key: "flows.productSaved",
        values: { product: product.name },
      }),
    );
  }
  return (
    <PanelPage
      title={t("title")}
      facts={product.name}
      parent={parent}
      onSubmit={save}
      foot={<TaskFoot task={task} label={t("save")} />}
    >
      <NumberBox
        className={INLINE}
        label={t("each")}
        value={form.each}
        whole={countsWhole(product.unit)}
        max={MOST}
        unit={product.unit}
        onChange={(each) => change({ each })}
        error={
          tried &&
          (form.each === 0 ||
            (form.each === null && was.piecesPerPallet !== null))
            ? t("enterNumber")
            : task.errorOf("piecesPerPallet")
        }
        disabled={task.busy}
      />
      <section className="space-y-1.5">
        <h3 className="text-sm font-semibold">{t("size")}</h3>
        <SizeFields
          value={form.size}
          onChange={(next) => change({ size: next })}
          tried={tried && !noSize}
          error={task.errorOf("size")}
        />
      </section>
      <SupplierField
        label={t("supplier")}
        value={form.supplier}
        known={supplier}
        onValueChange={(next) => change({ supplier: next })}
        error={task.errorOf("supplierName") ?? task.errorOf("supplierId")}
      />
      <div>
        <CheckboxField
          label={t("dated")}
          checked={form.dated}
          disabled={task.busy}
          onChange={(event) => change({ dated: event.target.checked })}
        />
        {form.dated ? (
          <NumberBox
            className={INLINE}
            label={t("keeps")}
            value={form.days}
            min={1}
            max={MOST_DAYS}
            unit={t("days")}
            onChange={(days) => change({ days })}
            error={
              tried && !form.days
                ? errorText("SHELF_LIFE_INVALID", { most: MOST_DAYS })
                : task.errorOf("shelfLifeDays")
            }
            disabled={task.busy}
          />
        ) : null}
      </div>
      {seesCost ? (
        <NumberBox
          className={INLINE}
          label={t("cost")}
          value={form.cost}
          whole={false}
          max={MOST_COST}
          unit={t("baht")}
          onChange={(cost) => change({ cost })}
          error={task.errorOf("unitCost")}
          disabled={task.busy}
        />
      ) : null}
      <FormEnd task={task} />
      <div className="text-xs text-muted">
        <TextLink href={`/finished-goods/products/${product.productId}`}>
          {t("openProduct")}
        </TextLink>
      </div>
    </PanelPage>
  );
}
