"use client";

import { Fragment } from "react";
import { useQuery } from "@/lib/convex/react";
import { QueryGate } from "@/components/system/QueryGate";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { Button } from "@/components/ui/button";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { useEffectiveWarehouse } from "@/lib/workspace/useEffectiveWarehouse";
import { api } from "../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import { ProductBatches } from "./ProductBatches";
import { ProductForm, type ProductDraft } from "./ProductForm";
import { Loading, Missing, Status, useDraftKey, useFGText } from "./shared";

export function ProductScreen({
  productId,
  resumePalletId,
  requestedWarehouseId,
}: {
  productId: string;
  resumePalletId?: string;
  requestedWarehouseId?: string;
}) {
  const draftScope = useDraftKey("fg-product");
  if (!draftScope) return <Loading />;
  return (
    <QueryGate scope="WAREHOUSE">
      {(activeWarehouseId) => (
        <ProductWarehouseView
          draftScope={draftScope}
          activeWarehouseId={activeWarehouseId}
          productId={productId}
          {...(resumePalletId ? { resumePalletId } : {})}
          {...(requestedWarehouseId ? { requestedWarehouseId } : {})}
        />
      )}
    </QueryGate>
  );
}

function ProductWarehouseView({
  draftScope,
  activeWarehouseId,
  productId,
  resumePalletId,
  requestedWarehouseId,
}: {
  draftScope: string;
  activeWarehouseId: string;
  productId: string;
  resumePalletId?: string;
  requestedWarehouseId?: string;
}) {
  const { warehouseId, crossWarehouseId } = useEffectiveWarehouse(
    activeWarehouseId,
    requestedWarehouseId,
  );
  return (
    <ProductLoader
      key={`${draftScope}:${warehouseId}:${productId}`}
      draftScope={draftScope}
      warehouseId={warehouseId}
      productId={productId}
      {...(crossWarehouseId ? { crossWarehouseId } : {})}
      {...(resumePalletId ? { resumePalletId } : {})}
    />
  );
}

function ProductLoader({
  draftScope,
  warehouseId,
  crossWarehouseId,
  productId,
  resumePalletId,
}: {
  draftScope: string;
  warehouseId: string;
  crossWarehouseId?: string;
  productId: string;
  resumePalletId?: string;
}) {
  const result = useQuery(fgRefs.getProduct, { warehouseId, productId });
  const resume = useQuery(
    fgRefs.getPallet,
    resumePalletId
      ? { warehouseId, palletId: resumePalletId, includeMoveHistory: false }
      : "skip",
  );
  if (!result || (resumePalletId && !resume)) return <Loading />;
  if (!result.ok) {
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: result.requestId }}
      />
    );
  }
  if (!result.value) return <Missing />;
  if (resumePalletId) {
    if (!resume) return <Loading />;
    if (!resume.ok) {
      return (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: resume.requestId }}
        />
      );
    }
    if (
      !resume.value ||
      resume.value.pallet.productId !== productId ||
      resume.value.pallet.warehouseId !== warehouseId ||
      !["AWAITING_MEASUREMENT", "AWAITING_PLACEMENT"].includes(
        resume.value.pallet.status,
      )
    ) {
      return <Missing />;
    }
  }
  return (
    <Fragment
      key={`${draftScope}:${warehouseId}:${productId}:${resumePalletId ?? "new-pallet"}`}
    >
      <ProductForm
        draftScope={draftScope}
        warehouseId={warehouseId}
        {...(crossWarehouseId ? { crossWarehouseId } : {})}
        product={result.value}
        {...(resumePalletId ? { resumePalletId } : {})}
        headingStatus={<Status value={result.value.status} />}
        renderConflict={(props) => <ProductDetailConflict {...props} />}
      />
      <ProductBatches warehouseId={warehouseId} product={result.value} />
    </Fragment>
  );
}

function ProductDetailConflict({
  current: form,
  latest: latestValues,
  busy,
  reset,
}: {
  current: ProductDraft;
  latest: ProductDraft;
  busy: boolean;
  reset: (resolved: ProductDraft, latest: ProductDraft) => void;
}) {
  const { t, tr } = useFGText();
  const { navigationPermissions } = useWorkspace();
  const canReadCustomers = navigationPermissions.includes(
    NAVIGATION_PERMISSION.customers,
  );
  if (form.expectedUpdatedAt === latestValues.expectedUpdatedAt) return null;

  function resolveConflict(merge: boolean) {
    const resolved = { ...latestValues };
    if (merge) {
      for (const field of [
        "sku",
        "name",
        "unit",
        "storageCondition",
        "notes",
        "customerId",
        "customerReference",
        "productReference",
      ] as const) {
        if (form[field] !== form.baseValues?.[field])
          resolved[field] = form[field];
      }
    }
    reset(resolved, latestValues);
  }

  return (
    <div role="alert" className="space-y-3 rounded-lg border border-border p-4">
      <p className="font-semibold">
        {tr(
          "This product changed while you were editing.",
          "สินค้านี้ถูกแก้ไขระหว่างที่คุณกำลังแก้ไข",
        )}
      </p>
      <p className="text-sm text-muted">
        {tr(
          "Your draft is retained. Review the current values before merging your edits or loading the saved product.",
          "ฉบับร่างยังอยู่ ตรวจค่าปัจจุบันก่อนรวมการแก้ไขหรือโหลดข้อมูลที่บันทึก",
        )}
      </p>
      <dl className="space-y-2 text-sm">
        {(
          [
            "sku",
            "name",
            "unit",
            "storageCondition",
            "notes",
            "customerId",
            "customerReference",
            "productReference",
          ] as const
        )
          .filter(
            (field) =>
              (field !== "customerId" || canReadCustomers) &&
              latestValues[field] !== form.baseValues?.[field],
          )
          .map((field) => (
            <div key={field}>
              <dt className="font-medium">
                {
                  {
                    sku: t("copy.sku"),
                    name: t("copy.product-name"),
                    unit: t("copy.counting-unit-78d38c"),
                    storageCondition: t("copy.storage-condition"),
                    notes: t("copy.storage-notes"),
                    customerId: t("copy.linked-customer"),
                    customerReference: t("copy.customer-reference"),
                    productReference: t("copy.product-reference"),
                  }[field]
                }
              </dt>
              <dd className="break-words">
                {field === "customerId" ? (
                  <>
                    <ProductCustomerConflictValue
                      customerId={form.baseValues?.customerId}
                      unlinkedLabel={t("copy.no-linked-customer")}
                    />{" "}
                    →{" "}
                    <ProductCustomerConflictValue
                      customerId={latestValues.customerId}
                      unlinkedLabel={t("copy.no-linked-customer")}
                    />
                    {form.customerId !== latestValues.customerId && (
                      <span className="block text-muted">
                        {tr("Your draft", "ฉบับร่างของคุณ")}:{" "}
                        <ProductCustomerConflictValue
                          customerId={form.customerId}
                          unlinkedLabel={t("copy.no-linked-customer")}
                        />
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    {form.baseValues?.[field] || "—"} →{" "}
                    {latestValues[field] || "—"}
                    {form[field] !== latestValues[field] && (
                      <span className="block text-muted">
                        {tr("Your draft", "ฉบับร่างของคุณ")}:{" "}
                        {form[field] || "—"}
                      </span>
                    )}
                  </>
                )}
              </dd>
            </div>
          ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => resolveConflict(false)}
        >
          {tr("Load saved product", "โหลดสินค้าที่บันทึก")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => resolveConflict(true)}
        >
          {tr("Merge my changed fields", "รวมฟิลด์ที่ฉันแก้ไข")}
        </Button>
      </div>
    </div>
  );
}

function ProductCustomerConflictValue({
  customerId,
  unlinkedLabel,
}: {
  readonly customerId: string | undefined;
  readonly unlinkedLabel: string;
}) {
  const outcome = useQuery(
    api.customers.catalogue.getCustomer,
    customerId ? { customerId } : "skip",
  );
  if (!customerId) return <>{unlinkedLabel}</>;
  const customer = outcome?.ok ? outcome.value : null;
  if (
    customer &&
    typeof customer.name === "string" &&
    typeof customer.code === "string"
  ) {
    return <>{`${customer.name} (${customer.code})`}</>;
  }
  return <>{customerId}</>;
}
