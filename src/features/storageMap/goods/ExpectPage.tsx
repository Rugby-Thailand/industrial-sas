"use client";

import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormSelect } from "@/components/ui/FormSelect";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { useQuery } from "@/lib/convex/react";
import { deliveryRefs, type DeliveryPage } from "@/lib/convex/stockApi";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import { addDays } from "../../../../convex/model/hr/calendar";
import { palletCount } from "../../../../convex/model/stock/receiving";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { NumberBox } from "../parts/NumberBox";
import { ProductPicker } from "../parts/ProductPicker";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { useHeld } from "../parts/useHeld";
import { DayField, PAIR, TextLine } from "../parts/fields";
import { FormEnd } from "./FormEnd";
import { COMING_IN } from "../parts/address";
import {
  SupplierField,
  supplierFrom,
  useSupplier,
  type Supplier,
} from "./supplier";

const MOST_PRODUCTS = 20;
const MOST = 9_999_999;
const MAX_NOTE = 500;

interface Line {
  readonly key: number;
  readonly productId: string | null;
  readonly quantity: number | null;
}
interface Draft {
  readonly supplier: Supplier;
  readonly expectedOn: string;
  readonly reference: string;
  readonly orderId: string;
  readonly note: string;
  readonly lines: readonly Line[];
  /** The version it began with. */
  readonly rev?: number;
}

const draftOf = (delivery: DeliveryPage): Draft => ({
  supplier: supplierFrom(delivery),
  expectedOn: delivery.expectedOn,
  reference: delivery.reference ?? "",
  orderId: delivery.purchaseOrderId ?? "",
  note: delivery.note ?? "",
  lines: delivery.lines.map(({ product, quantity }, key) => ({
    key,
    productId: product.productId,
    quantity,
  })),
  rev: delivery.rev,
});

/**
 * What a supplier will bring: new, changed, or a request that is ordered now.
 * An untouched form follows what somebody else changes meanwhile.
 */
export function ExpectPage({
  live,
  productId,
}: {
  /** The one that is changed. */
  readonly live?: DeliveryPage;
  /** A new one starts with this product. */
  readonly productId?: string | undefined;
}) {
  const t = useTranslations("StockGoods.expect");
  const words = useWords();
  const { errorText, eventText } = useStockTexts();
  const { warehouseId, building, board, today, back } = useDesk();
  const { products } = board;
  const [draft, setDraft] = useState<Draft | null>(null);
  /** What the button that was pressed saves. */
  const as = useRef<"asked" | "expected">("expected");
  const [tried, setTried] = useState<"asked" | "expected" | null>(null);
  const task = useStockTask(deliveryRefs.save, {
    dirty: draft !== null,
    reset: () => setDraft(null),
  });
  const delivery = useHeld(live, task.busy);
  const asked = delivery?.status === "REQUESTED";
  const initial = useMemo<Draft>(() => {
    if (delivery) return draftOf(delivery);
    const product =
      productId === undefined ? undefined : products.get(productId);
    return {
      supplier: { name: product?.supplier ?? "" },
      expectedOn: addDays(today, 1),
      reference: "",
      orderId: "",
      note: "",
      lines: [
        {
          key: 0,
          productId: product?.id ?? null,
          quantity: product?.perPallet ?? null,
        },
      ],
    };
  }, [delivery, productId, products, today]);
  const form = draft ?? initial;
  const change = (part: Partial<Draft>) => {
    setDraft({ ...form, ...part });
    task.clear();
  };
  const setLine = (next: Line) =>
    change({
      lines: form.lines.map((line) => (line.key === next.key ? next : line)),
    });
  const supplier = useSupplier(form.supplier, initial.supplier);
  const cameOf = (id: string | null) => {
    const line = delivery?.lines.find(
      ({ product }) => product.productId === id,
    );
    return line && (line.received > 0 || line.refused > 0)
      ? line.received
      : null;
  };
  const chosen = form.lines.filter(({ productId: id }) => id !== null);
  const used = new Set(chosen.map(({ productId: id }) => id));
  const problemOf = ({ productId: id, quantity }: Line) => {
    if (id === null) return null;
    if (!quantity) return t("howMany");
    const came = cameOf(id);
    return came !== null && quantity < came
      ? errorText("BELOW_RECEIVED", {
          pieces: came,
          unit: words.unitOf([id]),
          product: words.product(id),
        })
      : null;
  };

  function save(as: "asked" | "expected") {
    setTried(as);
    const { supplierName } = supplier.args;
    if (
      task.busy ||
      !chosen.length ||
      form.lines.some((line) => problemOf(line)) ||
      form.expectedOn === "" ||
      (as === "expected" && !supplierName)
    )
      return;
    const reference = form.reference.trim();
    const note = form.note.trim();
    const event =
      as === "asked"
        ? "requestChanged"
        : asked
          ? "ordered"
          : delivery
            ? "deliveryChanged"
            : null;
    task.send(
      {
        warehouseId,
        buildingId: building.id,
        ...(delivery ? { deliveryId: delivery.id } : {}),
        ...(form.rev === undefined ? {} : { rev: form.rev }),
        asked: as === "asked",
        ...supplier.args,
        expectedOn: form.expectedOn,
        ...(reference ? { reference } : {}),
        ...(form.orderId ? { purchaseOrderId: form.orderId } : {}),
        ...(note ? { note } : {}),
        lines: chosen.map((line) => ({
          productId: line.productId!,
          quantity: line.quantity!,
        })),
      },
      event && delivery
        ? eventText({
            key: `flows.${event}`,
            values: {
              number: delivery.number,
              from: supplierName,
              day: form.expectedOn,
            },
          })
        : t("expected", {
            from: supplierName,
            day: words.day(form.expectedOn),
          }),
      () => back(COMING_IN),
    );
  }

  const title = t(asked ? "titleOrder" : delivery ? "titleChange" : "title");
  const parent = delivery
    ? ({ at: "delivery", id: delivery.id } as const)
    : COMING_IN;
  if (delivery?.status === "DONE" || delivery?.status === "CANCELLED")
    return (
      <PanelPage title={title} parent={parent}>
        <Notice
          title={errorText(`DELIVERY_${delivery.status}`, {
            number: delivery.number,
          })}
        />
      </PanelPage>
    );
  return (
    <PanelPage
      title={title}
      facts={delivery?.number}
      parent={parent}
      onSubmit={() => save(as.current)}
      foot={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={task.busy}
            onClick={({ currentTarget }) => {
              if (!asked) return back(parent);
              as.current = "asked";
              currentTarget.form?.requestSubmit();
            }}
          >
            {t(asked ? "saveRequest" : "cancel")}
          </Button>
          <Button
            type="submit"
            pending={task.busy}
            onClick={() => (as.current = "expected")}
          >
            {t(asked ? "saveOrdered" : delivery ? "saveChange" : "save")}
          </Button>
        </>
      }
    >
      {asked ? <p className="text-sm text-muted">{t("orderHelp")}</p> : null}
      <SupplierField
        label={t("from")}
        value={form.supplier}
        known={supplier}
        onValueChange={(next) => change({ supplier: next })}
        error={
          tried === "expected" && !supplier.args.supplierName
            ? errorText("SUPPLIER_NEEDED")
            : (task.errorOf("supplierName") ?? task.errorOf("supplierId"))
        }
      />
      <div className={PAIR}>
        <DayField
          label={t("arrives")}
          value={form.expectedOn}
          min={initial.expectedOn < today ? initial.expectedOn : today}
          onValueChange={(expectedOn) => change({ expectedOn })}
          error={
            tried !== null && !form.expectedOn
              ? t("chooseDay")
              : task.errorOf("expectedOn")
          }
        />
        <TextLine
          label={t("reference")}
          value={form.reference}
          onValueChange={(reference) => change({ reference })}
          error={task.errorOf("reference")}
        />
      </div>
      <OrderField
        value={form.orderId}
        linked={delivery?.purchaseOrderId ?? null}
        error={task.errorOf("purchaseOrderId")}
        disabled={task.busy}
        onChange={(orderId, from) =>
          change({
            orderId,
            ...(from && !form.supplier.name.trim() ? { supplier: from } : {}),
          })
        }
      />
      <div className="space-y-3">
        {form.lines.map((line) => {
          const came = cameOf(line.productId);
          const product =
            line.productId === null ? undefined : products.get(line.productId);
          const full =
            product?.perPallet && line.quantity
              ? palletCount(line.quantity, product.perPallet)
              : 0;
          const problem = problemOf(line);
          return (
            <div key={line.key} className="flex items-start gap-1">
              <div className="min-w-0 flex-1 space-y-2">
                <ProductPicker
                  label={t("product")}
                  value={line.productId}
                  only={({ id }) => id === line.productId || !used.has(id)}
                  disabled={task.busy || came !== null}
                  onValueChange={(id) =>
                    setLine({
                      ...line,
                      productId: id,
                      quantity:
                        id === null
                          ? null
                          : (products.get(id)?.perPallet ?? null),
                    })
                  }
                  error={
                    tried !== null && !chosen.length
                      ? t("chooseProduct")
                      : undefined
                  }
                />
                {line.productId === null ? null : (
                  <NumberBox
                    label={t("pieces")}
                    value={line.quantity}
                    whole={countsWhole(product?.unit ?? "")}
                    max={MOST}
                    {...(product ? { unit: product.unit } : {})}
                    hint={words.line(
                      product?.perPallet
                        ? t("onFull", {
                            amount: words.number(product.perPallet),
                          })
                        : null,
                      full > 1 && words.pallets(full),
                      came !== null &&
                        t("cameAlready", { amount: words.number(came) }),
                    )}
                    onChange={(quantity) => setLine({ ...line, quantity })}
                    error={
                      problem && (tried !== null || line.quantity)
                        ? problem
                        : undefined
                    }
                    disabled={task.busy}
                  />
                )}
              </div>
              {form.lines.length > 1 && came === null ? (
                <IconButton
                  variant="ghost"
                  label={
                    line.productId === null
                      ? t("removeLine")
                      : t("remove", { product: words.product(line.productId) })
                  }
                  className="mt-5 text-muted [--button-height:2.25rem]"
                  disabled={task.busy}
                  onClick={() =>
                    change({
                      lines: form.lines.filter(({ key }) => key !== line.key),
                    })
                  }
                >
                  <X aria-hidden="true" />
                </IconButton>
              ) : null}
            </div>
          );
        })}
      </div>
      {form.lines.length < MOST_PRODUCTS &&
      chosen.length === form.lines.length ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={task.busy}
          onClick={() =>
            change({
              lines: [
                ...form.lines,
                {
                  key: Math.max(-1, ...form.lines.map(({ key }) => key)) + 1,
                  productId: null,
                  quantity: null,
                },
              ],
            })
          }
        >
          <Plus aria-hidden="true" />
          {t("addAnother")}
        </Button>
      ) : null}
      <TextLine
        label={t("note")}
        value={form.note}
        maxLength={MAX_NOTE}
        onValueChange={(note) => change({ note })}
        error={task.errorOf("note")}
      />
      <FormEnd task={task} onNewest={() => setDraft(null)} />
    </PanelPage>
  );
}

/** The purchase order it belongs to, for people who may see those. */
function OrderField({
  value,
  linked,
  onChange,
  error,
  disabled,
}: {
  readonly value: string;
  /** The order it had, which may be finished and out of the list. */
  readonly linked: string | null;
  readonly onChange: (orderId: string, from: Supplier | undefined) => void;
  readonly error: string | undefined;
  readonly disabled: boolean;
}) {
  const t = useTranslations("StockGoods.expect");
  const { warehouseId } = useDesk();
  const outcome = useQuery(deliveryRefs.orders, { warehouseId });
  const orders = outcome?.ok ? outcome.value?.items : undefined;
  if (!orders || (!orders.length && linked === null)) return null;
  const listed = orders.some(({ id }) => id === linked);
  return (
    <FormSelect
      label={t("order")}
      value={value}
      placeholder={t("noOrder")}
      emptyLabel={t("noOrder")}
      size="compact"
      disabled={disabled}
      error={error}
      options={[
        { value: "", label: t("noOrder") },
        ...(linked !== null && !listed
          ? [{ value: linked, label: t("sameOrder") }]
          : []),
        ...orders.map(({ id, number, supplierName }) => ({
          value: id,
          label: `${number} · ${supplierName}`,
        })),
      ]}
      onValueChange={(id) => {
        const order = orders.find((one) => one.id === id);
        onChange(
          id,
          order && { name: order.supplierName, id: order.supplierId },
        );
      }}
    />
  );
}
