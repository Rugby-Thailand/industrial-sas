"use client";
import { useForm, useStore } from "@tanstack/react-form";
import { completeTask, returnFromTask } from "@/lib/taskNavigation";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { drafts } from "@/lib/browser/storage";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { PackagePlus } from "lucide-react";
import { ScopedWarehouseGate } from "@/components/system/ScopedWarehouseGate";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { Button } from "@/components/ui/button";
import { SelectControl } from "@/components/ui/SelectControl";
import { ErrorSummary } from "@/components/ui/ErrorSummary";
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
import { IntakeStages } from "./IntakeStages";
import { CustomerPicker } from "@/features/customers/CustomerPicker";
import { fgRefs, type Product } from "@/lib/convex/finishedGoodsApi";
import { WriteOutcomeError } from "@/lib/convex/mutationOutcome";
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
const productFields = [
  "sku",
  "name",
  "unit",
  "storageCondition",
  "notes",
  "customerId",
  "customerReference",
  "productReference",
] as const;
type ProductField = (typeof productFields)[number];
const requiredFields = ["sku", "name", "unit"] as const;
type RequiredField = (typeof requiredFields)[number];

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
      for (const field of productFields) {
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
      else if (fallback.savedProductId) delete clean.baseValues;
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
  const { t } = useFGText();
  const fgCrumb = useFGCrumb();
  const draftScope = useDraftKey("fg-product");
  if (!draftScope) return <Loading />;
  return (
    <ScopedWarehouseGate
      requestedWarehouseId={requestedWarehouseId}
      unavailableHeader={
        <Heading
          title={
            productId
              ? t("copy.finished-good-details")
              : t("copy.create-finished-good")
          }
          breadcrumbs={[fgCrumb]}
          backFallbackHref={FG_PATH}
        />
      }
    >
      {({ warehouseId, scopedWarehouseId }) => (
        <ProductWarehouseView
          draftScope={draftScope}
          warehouseId={warehouseId}
          {...(productId ? { productId } : {})}
          {...(resumePalletId ? { resumePalletId } : {})}
          {...(scopedWarehouseId ? { scopedWarehouseId } : {})}
        />
      )}
    </ScopedWarehouseGate>
  );
}

function ProductWarehouseView({
  draftScope,
  warehouseId,
  productId,
  resumePalletId,
  scopedWarehouseId,
}: {
  draftScope: string;
  warehouseId: string;
  productId?: string;
  resumePalletId?: string;
  scopedWarehouseId?: string;
}) {
  const canManage = useCanManage();
  const { t } = useFGText();
  const fgCrumb = useFGCrumb();
  return (
    <>
      {productId ? (
        <ProductLoader
          key={`${draftScope}:${warehouseId}:${productId}:${canManage ? "edit" : "view"}`}
          draftScope={draftScope}
          warehouseId={warehouseId}
          productId={productId}
          {...(scopedWarehouseId ? { scopedWarehouseId } : {})}
          {...(resumePalletId ? { resumePalletId } : {})}
        />
      ) : canManage ? (
        <ProductForm
          key={`${draftScope}:${warehouseId}`}
          draftScope={draftScope}
          warehouseId={warehouseId}
          {...(scopedWarehouseId ? { scopedWarehouseId } : {})}
        />
      ) : (
        <>
          <Heading
            title={t("copy.create-finished-good")}
            breadcrumbs={[fgCrumb]}
          />
          <ViewOnlyNotice />
        </>
      )}
    </>
  );
}

function ProductLoader({
  draftScope,
  warehouseId,
  scopedWarehouseId,
  productId,
  resumePalletId,
}: {
  draftScope: string;
  warehouseId: string;
  scopedWarehouseId?: string;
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
      {...(scopedWarehouseId ? { scopedWarehouseId } : {})}
      product={result.value}
      {...(resumePalletId ? { resumePalletId } : {})}
    />
  );
}
function ProductForm({
  draftScope,
  warehouseId,
  scopedWarehouseId,
  product,
  resumePalletId,
}: {
  draftScope: string;
  warehouseId: string;
  scopedWarehouseId?: string;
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
  // Client validation replaces the browser's single-field bubble: every empty
  // required field is marked at its input, and two or more get a summary.
  const inputIds = useId();
  const inputId = (field: string) => `${inputIds}-${field}`;
  const summary = useRef<HTMLDivElement>(null);
  const [missing, setMissing] = useState<readonly RequiredField[]>([]);
  // A server refusal naming a rendered field is shown and focused at it.
  const [refusedField, setRefusedField] = useState<ProductField>();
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
  const draft = useStore(productForm.store, (state) => state.values);
  const latest = initialDraft(product, locale);
  const form = canManage ? draft : latest;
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
  const storageDetails = useRef<HTMLDetailsElement>(null);
  const referenceDetails = useRef<HTMLDetailsElement>(null);
  const pendingCommand = useRef<{
    readonly formKey: string;
    readonly command: Parameters<typeof saveProduct>[0];
  } | null>(null);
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
        const frozen =
          pendingCommand.current?.formKey === formKey
            ? pendingCommand.current.command
            : {
                ...payload,
                requestId: op.request(
                  `product:${JSON.stringify(payload)}`,
                  "durable",
                ),
              };
        pendingCommand.current = { formKey, command: frozen };
        const result = await saveProduct(frozen);
        pendingCommand.current = null;
        try {
          return written(result);
        } catch (error) {
          if (error instanceof WriteOutcomeError && error.field) {
            const refused = productFields.find(
              (field) => field === error.field,
            );
            // The customer selector is not rendered without customer read.
            if (refused && (refused !== "customerId" || canReadCustomers))
              setRefusedField(refused);
            const disclosure = ["notes", "storageCondition"].includes(
              error.field,
            )
              ? storageDetails.current
              : [
                    "customerReference",
                    "productReference",
                    "customerId",
                  ].includes(error.field)
                ? referenceDetails.current
                : null;
            if (disclosure) disclosure.open = true;
          }
          throw error;
        }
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
                    ...(scopedWarehouseId
                      ? { warehouseId: scopedWarehouseId }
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
  function resolveConflict(fieldsToKeep: readonly ProductField[]) {
    const resolved = { ...latest };
    for (const field of fieldsToKeep) resolved[field] = form[field];
    pendingCommand.current = null;
    setDefaultValues(resolved);
    productForm.reset(resolved);
    setConfirmedValues(latest);
    setStorageWarning(!drafts.write(key, resolved));
    op.setError("");
  }
  const requiredMessages: Readonly<Record<RequiredField, string>> = {
    sku: tr("Enter a SKU.", "กรอก SKU"),
    name: tr("Enter a product name.", "กรอกชื่อสินค้า"),
    unit: tr("Enter a counting unit.", "กรอกหน่วยนับ"),
  };
  const requiredLabels: Readonly<Record<RequiredField, string>> = {
    sku: t("copy.sku"),
    name: t("copy.product-name"),
    unit: t("copy.counting-unit-78d38c"),
  };
  const routedField =
    refusedField !== undefined && op.error ? refusedField : undefined;
  // With two or more errors the focused summary announces the failure; the
  // inline messages then only describe their inputs.
  const summaryShown = missing.length > 1;
  function fieldError(field: ProductField) {
    if ((missing as readonly string[]).includes(field))
      return requiredMessages[field as RequiredField];
    return field === routedField ? op.error : undefined;
  }
  function edit(field: ProductField, change: (value: string) => void) {
    return (value: string) => {
      op.setError("");
      setMissing((current) => current.filter((item) => item !== field));
      change(value);
    };
  }
  // Once the refused write settles (inputs are enabled again), focus its input.
  // The customer selector can still be loading (disabled); it focuses
  // itself once ready through `focusWhenReady`.
  useEffect(() => {
    if (!busy && routedField && routedField !== "customerId")
      document.getElementById(`${inputIds}-${routedField}`)?.focus();
  }, [busy, routedField, inputIds]);
  // Anything but a draft write needs the required fields (the server rejects
  // an empty non-draft save), including an active product's resumed details.
  function save(
    next: boolean,
    packing = false,
    validate = next || product?.status === "ACTIVE",
  ) {
    if (validate) {
      const values = productForm.state.values;
      const empty = requiredFields.filter((field) => !values[field].trim());
      flushSync(() => setMissing(empty));
      const [first] = empty;
      if (first !== undefined) {
        op.setError("");
        if (empty.length > 1) summary.current?.focus();
        else document.getElementById(inputId(first))?.focus();
        return;
      }
    } else setMissing([]); // A draft may keep required fields empty.
    setRefusedField(undefined);
    return productForm.handleSubmit({ next, packing });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void save(resumePalletId ? true : !product, !product, true);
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
      >
        {product ? <Status value={product.status} /> : null}
      </Heading>
      {canManage && conflict && (
        <ProductConflict
          key={JSON.stringify([
            latest.expectedUpdatedAt,
            productFields.map((field) => form[field]),
          ])}
          form={form}
          latest={latest}
          canReadCustomers={canReadCustomers}
          busy={busy}
          onResolve={resolveConflict}
        />
      )}
      {resumePalletId && canManage && <Steps step={1} />}
      {canManage &&
      !resumePalletId &&
      (!product || product.status === "DRAFT") ? (
        <IntakeStages stage="product" />
      ) : null}
      {!canManage && (
        <div className="mb-5">
          <ViewOnlyNotice />
        </div>
      )}
      <form noValidate onSubmit={submit} className="max-w-3xl space-y-4">
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          {summaryShown ? (
            <ErrorSummary
              ref={summary}
              title={tr(
                `Check ${missing.length} fields before continuing`,
                `ตรวจสอบ ${missing.length} ช่องก่อนดำเนินการต่อ`,
              )}
              errors={missing.map((field) => ({
                id: inputId(field),
                label: requiredLabels[field],
                message: requiredMessages[field],
              }))}
            />
          ) : null}
          <ErrorNotice message={routedField ? null : op.error} />
          {op.errorCode === "DUPLICATE_KEY" && op.error && duplicateProduct ? (
            <Button asChild variant="outline">
              <Link href={productPath(duplicateProduct._id, scopedWarehouseId)}>
                {t("copy.open-existing-product")}
              </Link>
            </Button>
          ) : null}
          <div>
            <fieldset disabled={!canManage} className="min-w-0 space-y-2">
              <section className="border-b border-border pb-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <productForm.Field name="sku">
                    {(field) => (
                      <Field
                        label={t("copy.sku")}
                        id={inputId("sku")}
                        value={form.sku}
                        onChange={edit("sku", field.handleChange)}
                        error={fieldError("sku")}
                        announceError={!summaryShown}
                        required
                        maxLength={64}
                      />
                    )}
                  </productForm.Field>
                  <productForm.Field name="name">
                    {(field) => (
                      <Field
                        label={t("copy.product-name")}
                        id={inputId("name")}
                        value={form.name}
                        onChange={edit("name", field.handleChange)}
                        error={fieldError("name")}
                        announceError={!summaryShown}
                        required
                        maxLength={200}
                      />
                    )}
                  </productForm.Field>
                  <productForm.Field name="unit">
                    {(field) => (
                      <Field
                        label={t("copy.counting-unit-78d38c")}
                        id={inputId("unit")}
                        value={form.unit}
                        onChange={edit("unit", field.handleChange)}
                        error={fieldError("unit")}
                        announceError={!summaryShown}
                        required
                        maxLength={32}
                      />
                    )}
                  </productForm.Field>
                </div>
              </section>
              <details
                ref={storageDetails}
                className="border-b border-border pb-3"
              >
                <summary className="min-h-11 cursor-pointer py-2 font-medium">
                  {t("copy.storage-requirements")}
                </summary>
                <div className="space-y-4">
                  <productForm.Field name="storageCondition">
                    {(field) => (
                      <div className="grid gap-1">
                        <SelectControl
                          id={inputId("storageCondition")}
                          label={t("copy.storage-condition")}
                          value={form.storageCondition}
                          onValueChange={edit(
                            "storageCondition",
                            field.handleChange,
                          )}
                          options={storageConditions}
                          placeholder=""
                          emptyLabel=""
                          {...(fieldError("storageCondition")
                            ? {
                                invalid: true,
                                describedBy: `${inputId("storageCondition")}-error`,
                              }
                            : {})}
                        />
                        {fieldError("storageCondition") ? (
                          <p
                            id={`${inputId("storageCondition")}-error`}
                            className="text-xs leading-relaxed text-danger"
                            role="alert"
                          >
                            {fieldError("storageCondition")}
                          </p>
                        ) : null}
                      </div>
                    )}
                  </productForm.Field>
                  <div className="mt-4">
                    <productForm.Field name="notes">
                      {(field) => (
                        <Field
                          label={t("copy.storage-notes")}
                          id={inputId("notes")}
                          value={form.notes}
                          onChange={edit("notes", field.handleChange)}
                          error={fieldError("notes")}
                          maxLength={1000}
                        />
                      )}
                    </productForm.Field>
                  </div>
                </div>
              </details>
              <details
                ref={referenceDetails}
                className="border-b border-border pb-3"
              >
                <summary className="min-h-11 cursor-pointer py-2 font-medium">
                  {t("copy.references-optional")}
                  {" · "}
                  {form.customerReference ||
                  form.productReference ||
                  (canReadCustomers && form.customerId)
                    ? tr("Added", "มีข้อมูล")
                    : "—"}
                </summary>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <productForm.Field name="customerId">
                    {(field) => (
                      <div className="sm:col-span-2">
                        <CustomerPicker
                          id={inputId("customerId")}
                          label={t("copy.linked-customer")}
                          value={form.customerId}
                          onChange={edit("customerId", field.handleChange)}
                          error={fieldError("customerId")}
                          focusWhenReady={!busy && routedField === "customerId"}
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
                        id={inputId("customerReference")}
                        value={form.customerReference}
                        onChange={edit("customerReference", field.handleChange)}
                        error={fieldError("customerReference")}
                        maxLength={200}
                      />
                    )}
                  </productForm.Field>
                  <productForm.Field name="productReference">
                    {(field) => (
                      <Field
                        label={t("copy.product-reference")}
                        id={inputId("productReference")}
                        value={form.productReference}
                        onChange={edit("productReference", field.handleChange)}
                        error={fieldError("productReference")}
                        maxLength={200}
                      />
                    )}
                  </productForm.Field>
                </div>
              </details>
            </fieldset>
          </div>
          <div className="border-t border-border py-3">
            <div className="flex flex-wrap gap-2">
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
              {canManage && (
                <Button type="submit" disabled={busy}>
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
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {canManage && product && !resumePalletId && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void save(true, true)}
              >
                <PackagePlus className="size-4" aria-hidden="true" />
                {t("copy.prepare-more-goods")}
              </Button>
            )}
            <p className="text-xs text-muted">
              {tr(
                "Quantities, packaging and measurements belong to each batch.",
                "จำนวน รูปแบบบรรจุ และขนาดจะบันทึกแยกในแต่ละชุด",
              )}
            </p>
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
        <ProductBatches
          warehouseId={warehouseId}
          product={product}
          {...(scopedWarehouseId ? { scopedWarehouseId } : {})}
        />
      ) : null}
    </>
  );
}

function ProductConflict({
  form,
  latest,
  canReadCustomers,
  busy,
  onResolve,
}: {
  form: ProductDraft;
  latest: ProductDraft;
  canReadCustomers: boolean;
  busy: boolean;
  onResolve: (fieldsToKeep: readonly ProductField[]) => void;
}) {
  const { t, tr } = useFGText();
  const fields = productFields.filter(
    (field) => field !== "customerId" || canReadCustomers,
  );
  const changedOnServer = fields.filter(
    (field) => latest[field] !== form.baseValues?.[field],
  );
  const changedLocally = fields.filter(
    (field) => form[field] !== form.baseValues?.[field],
  );
  const overlaps = changedOnServer.filter(
    (field) => changedLocally.includes(field) && form[field] !== latest[field],
  );
  const labels = {
    sku: t("copy.sku"),
    name: t("copy.product-name"),
    unit: t("copy.counting-unit-78d38c"),
    storageCondition: t("copy.storage-condition"),
    notes: t("copy.storage-notes"),
    customerId: t("copy.linked-customer"),
    customerReference: t("copy.customer-reference"),
    productReference: t("copy.product-reference"),
  };
  function displayValue(field: ProductField, value: string | undefined) {
    return field === "customerId" ? (
      <ProductCustomerConflictValue
        customerId={value}
        unlinkedLabel={t("copy.no-linked-customer")}
      />
    ) : (
      value || "—"
    );
  }
  return (
    <section className="mb-4 max-w-3xl space-y-3 rounded-lg border border-border p-4">
      <div role="alert" className="space-y-1">
        <p className="font-semibold">
          {tr(
            "This product changed while you were editing.",
            "สินค้านี้ถูกแก้ไขระหว่างที่คุณกำลังแก้ไข",
          )}
        </p>
        <p className="text-sm text-muted">
          {tr(
            "Your other edits will carry over. Choose a value for each field edited by both of you.",
            "ระบบจะเก็บการแก้ไขอื่นของคุณไว้ เลือกค่าของแต่ละฟิลด์ที่มีการแก้ไขทั้งสองฝ่าย",
          )}
        </p>
        <dl className="text-sm">
          {changedOnServer
            .filter((field) => !overlaps.includes(field))
            .map((field) => (
              <div className="mt-2" key={field}>
                <dt className="font-medium">{labels[field]}</dt>
                <dd className="wrap-anywhere">
                  {displayValue(field, form.baseValues?.[field])} →{" "}
                  {displayValue(field, latest[field])}
                </dd>
              </div>
            ))}
        </dl>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const choices = new FormData(event.currentTarget);
          if (overlaps.some((field) => !choices.has(field))) return;
          onResolve(
            changedLocally.filter(
              (field) =>
                !overlaps.includes(field) || choices.get(field) === "yours",
            ),
          );
        }}
      >
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          {overlaps.map((field) => (
            <fieldset
              key={field}
              className="min-w-0 border-t border-border pt-2 text-sm"
            >
              <legend className="font-medium">{labels[field]}</legend>
              <div className="grid gap-x-4 sm:grid-cols-2">
                {(["saved", "yours"] as const).map((choice) => (
                  <label
                    key={choice}
                    className="flex min-h-11 min-w-0 items-start gap-2 py-2"
                  >
                    <input
                      className="mt-1 shrink-0 accent-primary focus-ring"
                      type="radio"
                      name={field}
                      value={choice}
                      required
                    />
                    <span className="wrap-anywhere">
                      <strong>
                        {choice === "saved"
                          ? tr("Saved", "ที่บันทึกไว้")
                          : tr("Yours", "ของคุณ")}
                      </strong>
                      {" · "}
                      {displayValue(
                        field,
                        choice === "saved" ? latest[field] : form[field],
                      )}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onResolve([])}
            >
              {tr("Load saved product", "โหลดสินค้าที่บันทึก")}
            </Button>
            <Button type="submit" variant="outline">
              {tr("Apply reviewed values", "ใช้ค่าที่ตรวจสอบแล้ว")}
            </Button>
          </div>
        </fieldset>
      </form>
    </section>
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
