"use client";
import { useForm, useStore } from "@tanstack/react-form";
import { writeFailure } from "@/lib/convex/mutationOutcome";
import { useUnansweredCommand } from "@/hooks/useUnansweredCommand";
import { completeTask, returnFromTask } from "@/lib/taskNavigation";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { drafts } from "@/lib/browser/storage";

import { useMutation, useQuery } from "convex/react";
import { useRef, useState, type FormEvent } from "react";
import { PackagePlus } from "lucide-react";
import { QueryGate } from "@/components/system/QueryGate";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { Button } from "@/components/ui/button";
import { SelectControl } from "@/components/ui/SelectControl";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Link, useRouter } from "@/i18n/navigation";
import { api } from "../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import { CustomerPicker } from "@/features/customers/CustomerPicker";
import { fgRefs, type Product } from "@/lib/convex/finishedGoodsApi";
import { useEffectiveWarehouse } from "@/lib/workspace/useEffectiveWarehouse";
import { ProductBatches } from "./ProductBatches";
import { optimisticProductDetails } from "./optimisticProductDetails";
import {
  ErrorNotice,
  FG_PATH,
  Field,
  Heading,
  useFGCrumb,
  Loading,
  Missing,
  Status,
  Steps,
  measurePath,
  productPackingPath,
  productPath,
  useFGText,
  useDraftKey,
  useCanManage,
  ViewOnlyNotice,
  useOperation,
  useUnsavedWarning,
  written,
} from "./shared";

type ProductDraft = {
  sku: string;
  name: string;
  unit: string;
  storageCondition: string;
  notes: string;
  customerId: string;
  customerReference: string;
  productReference: string;
  savedProductId?: string;
  expectedUpdatedAt?: number;
  baseValues?: Record<string, string>;
};
function initialDraft(
  product?: Product,
  locale: "th" | "en" = "th",
): ProductDraft {
  return {
    sku: product?.sku ?? "",
    name: product?.name ?? "",
    unit: product?.unit ?? (locale === "th" ? "ชิ้น" : "pieces"),
    storageCondition: product?.storageCondition ?? "ANY",
    notes: product?.notes ?? "",
    customerId: product?.customerId ?? "",
    customerReference: product?.customerReference ?? "",
    productReference: product?.productReference ?? "",
    ...(product
      ? {
          savedProductId: product._id,
          expectedUpdatedAt: product.updatedAt,
          baseValues: {
            sku: product.sku,
            name: product.name,
            unit: product.unit,
            storageCondition: product.storageCondition,
            notes: product.notes ?? "",
            customerId: product.customerId ?? "",
            customerReference: product.customerReference ?? "",
            productReference: product.productReference ?? "",
          },
        }
      : {}),
  };
}
function readDraft(key: string, fallback: ProductDraft): ProductDraft {
  return drafts.read(
    key,
    (value) => {
      if (typeof value !== "object" || value === null) return fallback;
      const candidate = value as Record<string, unknown>;
      if (
        typeof candidate.sku !== "string" ||
        typeof candidate.name !== "string"
      )
        return fallback;
      const clean = { ...fallback };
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
        if (typeof candidate[field] === "string")
          clean[field] = candidate[field];
      }
      if (typeof candidate.expectedUpdatedAt === "number")
        clean.expectedUpdatedAt = candidate.expectedUpdatedAt;
      else if (fallback.savedProductId) delete clean.expectedUpdatedAt;
      if (
        typeof candidate.baseValues === "object" &&
        candidate.baseValues !== null &&
        Object.values(candidate.baseValues).every(
          (value) => typeof value === "string",
        )
      )
        clean.baseValues = candidate.baseValues as Record<string, string>;
      if (typeof candidate.savedProductId === "string")
        clean.savedProductId = candidate.savedProductId;
      return clean;
    },
    fallback,
  );
}
export function ProductScreen({
  productId,
  resumePalletId,
  requestedWarehouseId,
}: {
  productId?: string;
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
          {...(productId ? { productId } : {})}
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
  productId?: string;
  resumePalletId?: string;
  requestedWarehouseId?: string;
}) {
  const canManage = useCanManage();
  const { t } = useFGText();
  const fgCrumb = useFGCrumb();
  const { warehouseId, crossWarehouseId } = useEffectiveWarehouse(
    activeWarehouseId,
    requestedWarehouseId,
  );
  return productId ? (
    <ProductLoader
      key={`${draftScope}:${warehouseId}:${productId}`}
      draftScope={draftScope}
      warehouseId={warehouseId}
      productId={productId}
      {...(crossWarehouseId ? { crossWarehouseId } : {})}
      {...(resumePalletId ? { resumePalletId } : {})}
    />
  ) : canManage ? (
    <ProductForm
      key={`${draftScope}:${warehouseId}`}
      draftScope={draftScope}
      warehouseId={warehouseId}
      {...(crossWarehouseId ? { crossWarehouseId } : {})}
    />
  ) : (
    <>
      <Heading title={t("copy.create-finished-good")} breadcrumbs={[fgCrumb]} />
      <ViewOnlyNotice />
    </>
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
    <ProductForm
      key={`${draftScope}:${warehouseId}:${productId}:${resumePalletId ?? "new-pallet"}`}
      draftScope={draftScope}
      warehouseId={warehouseId}
      {...(crossWarehouseId ? { crossWarehouseId } : {})}
      product={result.value}
      {...(resumePalletId ? { resumePalletId } : {})}
    />
  );
}
function ProductForm({
  draftScope,
  warehouseId,
  crossWarehouseId,
  product,
  resumePalletId,
}: {
  draftScope: string;
  warehouseId: string;
  crossWarehouseId?: string;
  product?: Product;
  resumePalletId?: string;
}) {
  const fgCrumb = useFGCrumb();
  const { t, tr, locale } = useFGText();
  const { navigationPermissions } = useWorkspace();
  const canReadCustomers = navigationPermissions.includes(
    NAVIGATION_PERMISSION.customers,
  );
  const canManage = useCanManage();
  const router = useRouter();
  const saveProduct = useMutation(fgRefs.saveProduct).withOptimisticUpdate(
    optimisticProductDetails,
  );
  const key = `${draftScope}:${warehouseId}:${product?._id ?? "new"}`;
  const op = useOperation(`fg-product:${warehouseId}:${product?._id ?? "new"}`);
  const [defaultValues, setDefaultValues] = useState(() =>
    canManage
      ? readDraft(key, initialDraft(product, locale))
      : initialDraft(product, locale),
  );
  const [confirmedValues, setConfirmedValues] = useState(() =>
    initialDraft(product, locale),
  );
  const [storageWarning, setStorageWarning] = useState(false);
  const productForm = useForm({
    defaultValues,
    onSubmitMeta: { next: false, packing: false },
    listeners: {
      onChange: ({ formApi }) => {
        if (canManage)
          setStorageWarning(!drafts.write(key, formApi.state.values));
      },
    },
    onSubmit: async ({ value, meta }) => {
      await saveValues(value, meta.next, meta.packing);
    },
  });
  const form = useStore(productForm.store, (state) => state.values);
  const dirty = useStore(
    productForm.store,
    (state) =>
      state.isDirty ||
      JSON.stringify(state.values) !== JSON.stringify(confirmedValues),
  );
  const busy =
    useStore(productForm.store, (state) => state.isSubmitting) || op.busy;
  const storageConditions = [
    { value: "ANY", label: t("copy.no-special-condition") },
    { value: "AMBIENT", label: t("copy.ambient") },
    { value: "DRY", label: t("copy.dry-area") },
    { value: "COOL", label: t("copy.cool-area") },
  ];
  // Keep imported/custom conditions available when editing other product details.
  for (const value of [product?.storageCondition, form.storageCondition]) {
    if (value && !storageConditions.some((option) => option.value === value)) {
      storageConditions.push({ value, label: value });
    }
  }
  const [cancel, setCancel] = useState(false);
  const duplicateCatalogue = useQuery(
    fgRefs.productBySku,
    op.errorCode === "DUPLICATE_KEY" && op.error
      ? { warehouseId, sku: form.sku }
      : "skip",
  );
  const duplicateProduct =
    duplicateCatalogue?.ok && duplicateCatalogue.value?._id !== product?._id
      ? duplicateCatalogue.value
      : undefined;
  const productId = useRef(product?._id ?? form.savedProductId);
  const send = useUnansweredCommand<{
    requestKey: string;
    recovered: boolean;
    args: Parameters<typeof saveProduct>[0];
  }>();
  const navigationDraft = useNavigationDraft({
    dirty: dirty && storageWarning,
    pending: busy,
    discard: () => {
      drafts.remove(key);
      productForm.reset(initialDraft(product, locale));
      setStorageWarning(false);
    },
  });
  useUnsavedWarning((dirty && storageWarning) || busy);
  async function saveValues(
    form: ProductDraft,
    next: boolean,
    packing: boolean,
  ) {
    await op.run(
      async () => {
        if (!canManage) throw new Error("ACCESS_DENIED");
        // The server replays an accepted request before checking its version.
        // A live query can advance after a lost response, so an unchanged
        // retry must still send the frozen command (including customerLink
        // and requestId) instead of recomputing from live subscription state.
        if (
          next &&
          (!form.sku.trim() || !form.name.trim() || !form.unit.trim())
        )
          throw new Error("INVALID_INPUT");
        const initialCustomerId = form.baseValues?.customerId ?? "";
        const customerLink =
          form.customerId === initialCustomerId
            ? undefined
            : form.customerId
              ? ({ action: "SET", customerId: form.customerId } as const)
              : ({ action: "CLEAR" } as const);
        const draftFlag = !next && product?.status !== "ACTIVE";
        const payload = {
          warehouseId,
          ...(productId.current ? { productId: productId.current } : {}),
          ...(productId.current
            ? { expectedUpdatedAt: form.expectedUpdatedAt }
            : {}),
          sku: form.sku,
          name: form.name,
          unit: form.unit,
          storageCondition: form.storageCondition,
          notes: form.notes,
          customerReference: form.customerReference,
          productReference: form.productReference,
          ...(customerLink === undefined ? {} : { customerLink }),
          draft: draftFlag,
        };
        const formKey = JSON.stringify({
          sku: form.sku,
          name: form.name,
          unit: form.unit,
          storageCondition: form.storageCondition,
          notes: form.notes,
          customerId: form.customerId,
          customerReference: form.customerReference,
          productReference: form.productReference,
          expectedUpdatedAt: form.expectedUpdatedAt,
          next,
          packing,
        });
        const result = await send(
          formKey,
          () => {
            const requestKey = `product:${JSON.stringify(payload)}`;
            const preceding = op.pendingRequests();
            return {
              requestKey,
              recovered:
                preceding === undefined || Object.hasOwn(preceding, requestKey),
              args: {
                ...payload,
                requestId: op.request(requestKey, "durable"),
              },
            };
          },
          async ({ requestKey, args, recovered }, retry) => {
            const response = await saveProduct(args);
            const failure = writeFailure(response);
            // A gate denial precedes receipt lookup. An earlier send may have
            // committed; keep its identity until the server can resolve it.
            if (
              failure &&
              ((failure.kind === "denial" && (retry || recovered)) ||
                failure.code === "REPLAY_RESULT_UNVERIFIABLE" ||
                failure.code === "REQUEST_ARGUMENT_CONFLICT")
            )
              throw failure;
            op.retireRequests(requestKey);
            return response;
          },
        );
        return written(result);
      },
      (id) => {
        productId.current = id;
        drafts.write(key, { ...form, savedProductId: id });
        setConfirmedValues(form);
        productForm.reset(form);
        op.clearRequests();
        drafts.remove(key);
        op.complete(() =>
          navigationDraft.settle(() =>
            completeTask(
              next && packing
                ? productPackingPath(id, {
                    ...(product ? { draft: crypto.randomUUID() } : {}),
                    ...(crossWarehouseId
                      ? { warehouseId: crossWarehouseId }
                      : {}),
                  })
                : next && resumePalletId
                  ? measurePath(resumePalletId)
                  : FG_PATH,
              router.replace,
            ),
          ),
        );
      },
    );
  }
  const conflict = Boolean(
    product && form.expectedUpdatedAt !== product.updatedAt,
  );
  const latestValues = initialDraft(product, locale);
  function resolveConflict(merge: boolean) {
    const latest = initialDraft(product, locale);
    const resolved = { ...latest };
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
    setDefaultValues(resolved);
    productForm.reset(resolved);
    setConfirmedValues(latest);
    setStorageWarning(!drafts.write(key, resolved));
    op.setError("");
  }
  function save(next: boolean, packing = false) {
    return productForm.handleSubmit({ next, packing });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void save(resumePalletId ? true : !product, !product);
  }
  return (
    <>
      <Heading
        breadcrumbs={[fgCrumb]}
        title={
          product
            ? t("copy.finished-good-details")
            : t("copy.create-finished-good")
        }
        helpText={t(
          "copy.define-the-product-then-prepare-a-batch-with-its-quantities-packaging-an",
        )}
      >
        {product ? <Status value={product.status} /> : null}
      </Heading>
      {conflict && (
        <div
          role="alert"
          className="space-y-3 rounded-lg border border-border p-4"
        >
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
      )}
      {canManage ? (
        <Steps step={1} packing={!resumePalletId} />
      ) : (
        <div className="mb-5">
          <ViewOnlyNotice />
        </div>
      )}
      <form onSubmit={submit} className="max-w-3xl space-y-4">
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          <ErrorNotice message={op.error} />
          {op.errorCode === "DUPLICATE_KEY" && op.error && duplicateProduct ? (
            <Button asChild variant="outline">
              <Link href={productPath(duplicateProduct._id, crossWarehouseId)}>
                {t("copy.open-existing-product")}
              </Link>
            </Button>
          ) : null}
          <div className="space-y-6">
            <fieldset disabled={!canManage} className="min-w-0 space-y-4">
              <section className="border-b border-border pb-4">
                <h2 className="mb-4 text-base leading-6 font-semibold">
                  {t("copy.product-details")}
                </h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <productForm.Field name="sku">
                    {(field) => (
                      <Field
                        label={t("copy.sku")}
                        value={field.state.value}
                        onChange={(v) => {
                          op.setError("");
                          field.handleChange(v);
                        }}
                        required
                        maxLength={64}
                      />
                    )}
                  </productForm.Field>
                  <productForm.Field name="name">
                    {(field) => (
                      <Field
                        label={t("copy.product-name")}
                        value={field.state.value}
                        onChange={(v) => {
                          op.setError("");
                          field.handleChange(v);
                        }}
                        required
                        maxLength={200}
                      />
                    )}
                  </productForm.Field>
                  <productForm.Field name="unit">
                    {(field) => (
                      <Field
                        label={t("copy.counting-unit-78d38c")}
                        value={field.state.value}
                        onChange={(v) => {
                          op.setError("");
                          field.handleChange(v);
                        }}
                        required
                        maxLength={32}
                      />
                    )}
                  </productForm.Field>
                </div>
              </section>
              <section className="border-b border-border pb-4">
                <h2 className="mb-4 text-base leading-6 font-semibold">
                  {t("copy.storage-requirements")}
                </h2>
                <productForm.Field name="storageCondition">
                  {(field) => (
                    <SelectControl
                      label={t("copy.storage-condition")}
                      value={field.state.value}
                      onValueChange={(v) => {
                        op.setError("");
                        field.handleChange(v);
                      }}
                      options={storageConditions}
                      placeholder=""
                      emptyLabel=""
                    />
                  )}
                </productForm.Field>
                <div className="mt-4">
                  <productForm.Field name="notes">
                    {(field) => (
                      <Field
                        label={t("copy.storage-notes")}
                        value={field.state.value}
                        onChange={(v) => {
                          op.setError("");
                          field.handleChange(v);
                        }}
                        maxLength={1000}
                      />
                    )}
                  </productForm.Field>
                </div>
              </section>
              <details className="border-b border-border pb-3">
                <summary className="flex min-h-11 cursor-pointer items-center font-medium">
                  {t("copy.references-optional")}
                </summary>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <productForm.Field name="customerId">
                    {(field) => (
                      <div className="sm:col-span-2">
                        <CustomerPicker
                          label={t("copy.linked-customer")}
                          value={field.state.value}
                          onChange={(v) => {
                            op.setError("");
                            field.handleChange(v);
                          }}
                          unlinkedLabel={t("copy.no-linked-customer")}
                          searchPlaceholder={t("copy.search-customer")}
                          disabled={!canManage || busy}
                          testId="product-customer-picker"
                        />
                      </div>
                    )}
                  </productForm.Field>
                  <productForm.Field name="customerReference">
                    {(field) => (
                      <Field
                        label={t("copy.customer-reference")}
                        value={field.state.value}
                        onChange={(v) => {
                          op.setError("");
                          field.handleChange(v);
                        }}
                        maxLength={200}
                      />
                    )}
                  </productForm.Field>
                  <productForm.Field name="productReference">
                    {(field) => (
                      <Field
                        label={t("copy.product-reference")}
                        value={field.state.value}
                        onChange={(v) => {
                          op.setError("");
                          field.handleChange(v);
                        }}
                        maxLength={200}
                      />
                    )}
                  </productForm.Field>
                </div>
              </details>
            </fieldset>
            <aside className="border-t border-border py-3">
              <h2 className="text-base leading-6 font-semibold">
                {t("copy.product-information-only")}
              </h2>
              <p className="mt-3 text-sm text-muted">
                {t(
                  "copy.quantities-packaging-and-actual-outer-dimensions-belong-to-each-preparat",
                )}
              </p>
            </aside>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border py-3">
            <p className="max-w-xl text-xs text-muted">
              {t(
                "copy.saving-product-details-does-not-add-storage-units-prepare-more-goods-to-",
              )}
            </p>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  dirty
                    ? setCancel(true)
                    : returnFromTask(FG_PATH, router.replace)
                }
              >
                {t("copy.cancel")}
              </Button>
              {canManage && (!product || resumePalletId) && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void save(false)}
                >
                  {product?.status === "ACTIVE"
                    ? t("copy.save-product-details")
                    : t("copy.save-draft")}
                </Button>
              )}
              {canManage && product && !resumePalletId && (
                <Button
                  type="button"
                  variant={dirty ? "outline" : "default"}
                  disabled={busy}
                  onClick={() => void save(true, true)}
                >
                  <PackagePlus className="size-4" aria-hidden="true" />
                  {t("copy.prepare-more-goods")}
                </Button>
              )}
              {canManage && (
                <Button
                  type="submit"
                  variant={
                    product && !resumePalletId && !dirty ? "outline" : "default"
                  }
                  disabled={busy}
                >
                  <PackagePlus className="size-4" aria-hidden="true" />
                  {busy
                    ? t("copy.saving")
                    : resumePalletId
                      ? t("copy.return-to-measurement")
                      : product
                        ? t("copy.save-product-details")
                        : t("copy.next-packing")}
                </Button>
              )}
            </div>
          </div>
        </fieldset>
      </form>
      <Dialog open={cancel} onOpenChange={setCancel}>
        <DialogContent closeLabel={t("copy.close")}>
          <DialogHeader>
            <DialogTitle>{t("copy.discard-unsaved-changes")}</DialogTitle>
            <DialogDescription>
              {t("copy.your-last-server-saved-version-will-remain-available")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancel(false)}>
              {t("copy.continue-editing")}
            </Button>
            <Button
              onClick={() => {
                drafts.remove(key);
                setConfirmedValues(productForm.state.values);
                productForm.reset(productForm.state.values);
                setCancel(false);
                navigationDraft.settle(() =>
                  returnFromTask(FG_PATH, router.replace),
                );
              }}
            >
              {t("copy.discard-changes-d093b0")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {dirty ? (
        <p className="mt-3 text-xs text-muted">
          {t(
            "copy.draft-changes-are-kept-on-this-device-until-you-save-or-discard-them",
          )}
        </p>
      ) : null}
      {product ? (
        <ProductBatches warehouseId={warehouseId} product={product} />
      ) : null}
    </>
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
