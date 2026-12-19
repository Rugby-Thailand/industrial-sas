"use client";

import { useMutation, useQuery_experimental } from "@/lib/convex/react";
import type { FunctionReturnType } from "convex/server";
import { ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, type ReactNode } from "react";

import { api } from "../../../convex/_generated/api";
import {
  formatDecimal,
  quantityUnitsAt,
} from "../../../convex/model/procurement/money";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { UpdatingRegion } from "@/components/system/UpdatingRegion";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { useAsyncOperation } from "@/hooks/useAsyncOperation";
import { Link } from "@/i18n/navigation";
import { failureCodeOf } from "@/lib/convex/ledgerState";
import { purchaseOrderPath, purchaseRequestPath } from "@/lib/navigation";
import { useQueuePage } from "./useQueuePage";
import { OrderStatusBadges, useOrderNext } from "./OrderStatusBadges";
import { useMemberScope } from "./PurchasingGate";
import { moneyText, readCommand } from "./purchaseDraft";

export type OrdersQueueValue = Extract<
  FunctionReturnType<typeof api.procurement.orders.listQueue>,
  { ok: true }
>["value"];
type DemandRow = OrdersQueueValue["demand"][number];

function isOrderable(row: DemandRow) {
  return row.orderability === undefined || row.orderability === "ORDERABLE";
}

/** The buyer's queue: approved demand still open, and live purchase orders. */
export function OrdersQueue({
  queue,
  updating = false,
  unavailable,
  orderPage,
  demandPage,
}: {
  readonly queue: OrdersQueueValue | undefined;
  /** `queue` is the last answer while a new filter or page loads. */
  readonly updating?: boolean;
  readonly unavailable: ReactNode;
  orderPage: ReturnType<
    typeof useQueuePage<"ACTIONABLE" | "COMPLETED" | "ALL">
  >;
  demandPage: ReturnType<typeof useQueuePage<"ORDERABLE" | "BLOCKED" | "ALL">>;
}) {
  const t = useTranslations("Purchasing");
  const next = useOrderNext();
  const locale = useLocale();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const chosen =
    queue?.demand.filter(
      (row) => isOrderable(row) && selected.has(row.demandId),
    ) ?? [];
  return (
    <div className="space-y-4">
      <section className="space-y-2.5" aria-labelledby="orders-to-order">
        <div
          className={
            queue === undefined
              ? "hidden"
              : "flex flex-wrap items-center justify-between gap-3"
          }
        >
          <h2 id="orders-to-order" className="text-sm font-semibold text-text">
            {t("orders.toOrder")}
          </h2>
          <CreateOrderDraft
            lines={chosen}
            unavailable={unavailable}
            onCreated={() => setSelected(new Set())}
          />
        </div>
        {queue === undefined ? (
          unavailable
        ) : (
          <>
            <FormSelect
              label={t("queuePage.demandFilter")}
              value={demandPage.filter}
              placeholder={t("queuePage.demandFilter")}
              emptyLabel={t("orders.toOrderEmpty")}
              options={(["ORDERABLE", "BLOCKED", "ALL"] as const).map(
                (value) => ({
                  value,
                  label: t(`queuePage.${value}`),
                }),
              )}
              onValueChange={(value) => {
                if (
                  value === "ORDERABLE" ||
                  value === "BLOCKED" ||
                  value === "ALL"
                ) {
                  demandPage.setFilter(value);
                  setSelected(new Set());
                }
              }}
            />
            <p className="text-xs text-muted">{t("queuePage.oldest")}</p>
            <UpdatingRegion updating={updating} testId="orders-demand-rows">
              {queue.demand.length === 0 ? (
                <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted">
                  {t("orders.toOrderEmpty")}
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                  {queue.demand.map((row) => {
                    const isChecked =
                      isOrderable(row) && selected.has(row.demandId);
                    return (
                      <li
                        key={row.demandId}
                        className={
                          isChecked
                            ? "flex items-center gap-3 border-l-[3px] border-l-link bg-accent-surface/65 px-3 py-2.5 dense:py-2"
                            : "flex items-center gap-3 px-3 py-2.5 dense:py-2"
                        }
                      >
                        <label className="-ml-2 inline-flex min-h-touch min-w-touch shrink-0 cursor-pointer items-center justify-center rounded-md has-[:disabled]:cursor-not-allowed dense:-ml-1.5 dense:min-h-control dense:min-w-control">
                          <CheckboxControl
                            aria-label={t("orders.select", {
                              item: row.description,
                              number: row.requestNumber,
                            })}
                            disabled={!isOrderable(row)}
                            checked={isChecked}
                            onChange={(event) => {
                              const next = new Set(selected);
                              if (event.target.checked) next.add(row.demandId);
                              else next.delete(row.demandId);
                              setSelected(next);
                            }}
                          />
                        </label>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium wrap-anywhere text-text">
                            {row.description}
                          </span>
                          {row.orderability &&
                          row.orderability !== "ORDERABLE" ? (
                            <span className="text-xs text-muted">
                              {t(`queuePage.${row.orderability}`)}
                            </span>
                          ) : null}
                          <span className="mt-0.5 block text-xs text-muted">
                            <Link
                              href={purchaseRequestPath(row.purchaseRequestId)}
                              className="font-mono underline-offset-2 hover:underline"
                            >
                              {row.requestNumber}
                            </Link>
                            {` · ${row.lineKey} · ${row.department} · ${row.destination}`}
                          </span>
                        </span>
                        <span className="shrink-0 text-right text-sm text-text tabular-nums">
                          {t("orders.open", {
                            open: `${formatDecimal(row.openUnits, row.quantityScale)} ${row.unit}`,
                            approved: formatDecimal(
                              row.approvedUnits,
                              row.quantityScale,
                            ),
                          })}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </UpdatingRegion>
            <CursorPagination
              label={t("orders.toOrder")}
              {...demandPage.paginationProps(
                updating ? undefined : queue.demandContinueCursor,
                queue.demandIsDone ?? queue.isDone,
                updating,
              )}
            />
          </>
        )}
      </section>
      {queue === undefined ? null : (
        <section className="space-y-2.5" aria-labelledby="orders-list">
          <h2 id="orders-list" className="text-sm font-semibold text-text">
            {t("orders.list")}
          </h2>
          <FormSelect
            label={t("queuePage.orderFilter")}
            value={orderPage.filter}
            placeholder={t("queuePage.orderFilter")}
            emptyLabel={t("orders.listEmpty")}
            options={(["ACTIONABLE", "COMPLETED", "ALL"] as const).map(
              (value) => ({ value, label: t(`queuePage.${value}`) }),
            )}
            onValueChange={(value) => {
              if (
                value === "ACTIONABLE" ||
                value === "COMPLETED" ||
                value === "ALL"
              )
                orderPage.setFilter(value);
            }}
          />
          <UpdatingRegion updating={updating} testId="orders-list-rows">
            {queue.orders.length === 0 ? (
              <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted">
                {t("orders.listEmpty")}
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
                {queue.orders.map((order) => (
                  <li key={order.orderId}>
                    <Link
                      href={purchaseOrderPath(order.orderId, "orders")}
                      className="flex min-h-touch items-center gap-3 px-3 py-2.5 hover:bg-raised focus-visible:outline-2 focus-visible:outline-ring dense:min-h-11 dense:py-2"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium wrap-anywhere text-text">
                          <span className="font-mono">{order.number}</span>
                          {` · ${order.supplierName}`}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted">
                          {next(order)}
                          {" · "}
                          {t("orders.owner", { name: order.owner.name })}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <OrderStatusBadges order={order} />
                        <span className="text-sm text-text tabular-nums">
                          {moneyText(locale, order.totalMinor, order.currency)}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-4 text-muted"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </UpdatingRegion>
          <CursorPagination
            label={t("orders.list")}
            {...orderPage.paginationProps(
              updating ? undefined : queue.ordersContinueCursor,
              queue.ordersIsDone ?? queue.isDone,
              updating,
            )}
          />
        </section>
      )}
    </div>
  );
}

interface CreateForm {
  readonly lines: readonly DemandRow[];
  readonly supplierId: string;
  readonly initialSupplierId?: string;
  readonly pinSupplier?: boolean;
  readonly supplierRetryKey: number;
  readonly quantities: Readonly<Record<string, string>>;
}

/** Reserve the selected demand on one supplier's draft, through one dialog. */
function CreateOrderDraft({
  lines,
  unavailable,
  onCreated,
}: {
  readonly lines: readonly DemandRow[];
  readonly unavailable: ReactNode;
  readonly onCreated: () => void;
}) {
  const t = useTranslations("Purchasing");
  const id = useId();
  const createDraft = useMutation(api.procurement.orders.createDraft);
  const dialog = useRef<DialogCompletionHandle>(null);
  const [form, setForm] = useState<CreateForm | null>(null);
  const [epoch, setEpoch] = useState(0);
  const panel = useTranslations("Panel");
  const [failure, setFailure] = useState<{ code: string; field?: string }>();
  const scope = useMemberScope("purchase-order-create");
  const operation = useAsyncOperation({
    scope,
    describeError: () => "UNKNOWN",
    navigation: "write",
  });
  const currencies = new Set(form?.lines.map((row) => row.currency));
  const currency = currencies.size === 1 ? [...currencies][0] : undefined;
  const supplierPage = useQueuePage<string>("");
  const firstUnfilteredPage =
    supplierPage.filter === "" && supplierPage.cursor === undefined;
  const selectedId =
    !firstUnfilteredPage || form?.pinSupplier ? form?.supplierId : undefined;
  const supplierRead = useQuery_experimental({
    query: api.procurement.orders.listEligibleSuppliers,
    args:
      form && currency && unavailable == null
        ? {
            currency,
            namePrefix: supplierPage.filter,
            ...(supplierPage.cursor ? { cursor: supplierPage.cursor } : {}),
            ...(selectedId ? { selectedId } : {}),
            retryKey: form.supplierRetryKey,
          }
        : "skip",
  });
  const paged =
    supplierRead.status === "success" ? supplierRead.data : undefined;
  const items = paged?.ok ? paged.value.items : [];
  const pinned = paged?.ok ? paged.value.selected : undefined;
  const options =
    pinned && !items.some((row) => row.supplierId === pinned.supplierId)
      ? [pinned, ...items]
      : items;

  // Only the first unfiltered answer can establish a pristine default.
  if (form && firstUnfilteredPage && paged?.ok) {
    if (form.initialSupplierId === undefined) {
      const initialSupplierId =
        paged.value.isDone && items.length === 1 ? items[0]!.supplierId : "";
      setForm({ ...form, initialSupplierId, supplierId: initialSupplierId });
    } else if (
      form.supplierId &&
      !form.pinSupplier &&
      !paged.value.isDone &&
      !items.some((row) => row.supplierId === form.supplierId)
    ) {
      // Read the selected supplier separately only if the first page cannot
      // establish whether it is still eligible.
      setForm({ ...form, pinSupplier: true });
    }
  }
  // The order delivers to its requests' one destination.
  const destinations = new Map(
    (form?.lines ?? []).map((row) => [
      row.destinationWarehouseId,
      row.destination,
    ]),
  );
  const destination =
    destinations.size === 1 ? [...destinations.values()][0] : undefined;
  // A supplier that left the picker (deactivated or no longer eligible)
  // is not sent; the buyer chooses a current one.
  const supplierChosen =
    form !== null && options.some((row) => row.supplierId === form.supplierId);
  // Each selected line starts at its whole open quantity.
  const openQuantities = (rows: readonly DemandRow[]) =>
    Object.fromEntries(
      rows.map((row) => [
        row.demandId,
        formatDecimal(row.openUnits, row.quantityScale),
      ]),
    );
  const dirty =
    form !== null &&
    (form.supplierId !== (form.initialSupplierId ?? "") ||
      JSON.stringify(form.quantities) !==
        JSON.stringify(openQuantities(form.lines)));
  const confirm = () => {
    if (
      form === null ||
      unavailable != null ||
      operation.busy ||
      currency === undefined ||
      destination === undefined ||
      !supplierChosen
    )
      return;
    const sources = form.lines.map((row) => ({
      demandId: row.demandId,
      quantityUnits: quantityUnitsAt(
        form.quantities[row.demandId] ?? "",
        row.quantityScale,
      ),
    }));
    const unreadable = sources.findIndex((row) => row.quantityUnits === null);
    if (unreadable >= 0) {
      setFailure({ code: "FIELD_INVALID", field: `sources.${unreadable}` });
      return;
    }
    const args = {
      supplierId: form.supplierId,
      sources: sources.map((row) => ({
        demandId: row.demandId,
        quantityUnits: row.quantityUnits!,
      })),
    };
    void operation.run(
      async () =>
        readCommand(
          await createDraft({
            requestId: operation.request(JSON.stringify(args)),
            ...args,
          }),
        ),
      (result) => {
        operation.clearRequests();
        if (!result.ok) {
          setFailure(result);
          return;
        }
        // The sent draft is recorded: nothing is left to discard.
        setForm(
          (current) =>
            current && {
              ...current,
              supplierId: current.initialSupplierId ?? "",
              quantities: openQuantities(current.lines),
            },
        );
        operation.complete(() =>
          dialog.current?.complete(() => {
            setForm(null);
            setEpoch((value) => value + 1);
            onCreated();
          }),
        );
      },
    );
  };
  const fieldError = (field: string) =>
    failure?.field === field ? t("fieldError") : undefined;
  return (
    <>
      <Button
        type="button"
        disabled={lines.length === 0}
        onClick={() => {
          setFailure(undefined);
          supplierPage.setFilter("");
          setForm({
            lines,
            supplierId: "",
            supplierRetryKey: 0,
            quantities: openQuantities(lines),
          });
        }}
      >
        {t("orders.createDraft")}
      </Button>
      <ConfirmDialog
        open={form !== null}
        completionRef={dialog}
        backRevocationEpoch={epoch}
        onOpenChange={(next) => {
          if (!next) setForm(null);
          else setEpoch((value) => value + 1);
        }}
        size="md"
        title={t("orders.createTitle")}
        description={t("orders.createBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t("orders.create")}
        pendingLabel={t("orders.creating")}
        pending={operation.busy}
        confirmDisabled={
          unavailable != null ||
          currency === undefined ||
          destination === undefined ||
          !supplierChosen
        }
        error={
          failure
            ? t(`errors.${failure.code}`)
            : operation.error
              ? t("errors.UNKNOWN")
              : null
        }
        onConfirm={confirm}
        testId="purchase-order-create-dialog"
      >
        <CreateDraftGuard
          dirty={dirty}
          discard={() =>
            setForm(
              (current) =>
                current && {
                  ...current,
                  supplierId: current.initialSupplierId ?? "",
                  quantities: openQuantities(current.lines),
                },
            )
          }
        />
        {form === null ? null : unavailable != null ? (
          unavailable
        ) : currency === undefined ? (
          <Notice tone="warning" title={t("orders.mixedCurrency")} />
        ) : destination === undefined ? (
          <Notice tone="warning" title={t("orders.mixedDestination")} />
        ) : (
          <fieldset disabled={operation.busy} className="space-y-3">
            <FormField
              id={id + "-supplier-search"}
              label={t("queuePage.findSupplier")}
            >
              {(props) => (
                <Input
                  {...props}
                  type="search"
                  value={supplierPage.filter}
                  disabled={form.initialSupplierId === undefined}
                  onChange={(e) => supplierPage.setFilter(e.target.value)}
                />
              )}
            </FormField>
            <CursorPagination
              {...supplierPage.paginationProps(
                paged?.ok ? paged.value.continueCursor : undefined,
                paged?.ok ? paged.value.isDone : true,
                supplierRead.status === "pending",
              )}
            />
            {supplierRead.status === "error" ? (
              <LedgerPanelStatus
                state={{
                  kind: "ERROR",
                  code: failureCodeOf(supplierRead.error),
                }}
                action={
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setForm({
                        ...form,
                        supplierRetryKey: form.supplierRetryKey + 1,
                      })
                    }
                  >
                    {panel("retry")}
                  </Button>
                }
              />
            ) : paged && !paged.ok ? (
              <LedgerPanelStatus
                state={{ kind: "DENIED", requestId: paged.requestId }}
              />
            ) : !paged ? (
              <p role="status">{t("loading")}</p>
            ) : items.length === 0 &&
              options.length === 0 &&
              firstUnfilteredPage ? (
              <Notice
                tone="warning"
                title={t("orders.noSupplier", { currency })}
              />
            ) : items.length === 0 ? (
              <p role="status">{t("queuePage.noMatches")}</p>
            ) : null}
            <FormSelect
              label={t("orders.supplier")}
              required
              value={form.supplierId}
              placeholder={t("orders.chooseSupplier")}
              emptyLabel={t("orders.chooseSupplier")}
              options={options.map((row) => ({
                value: row.supplierId,
                label: row.name,
              }))}
              onValueChange={(supplierId) =>
                setForm({ ...form, supplierId, pinSupplier: false })
              }
              error={fieldError("supplierId")}
            />
            <p
              className="text-sm text-text"
              data-testid="purchase-order-destination"
            >
              {t("orders.deliverTo", { destination })}
            </p>
            {form.lines.map((row, index) => (
              <FormField
                key={row.demandId}
                id={`${id}-quantity-${index}`}
                label={t("orders.quantityFor", {
                  item: row.description,
                  number: row.requestNumber,
                })}
                hint={t("orders.open", {
                  open: `${formatDecimal(row.openUnits, row.quantityScale)} ${row.unit}`,
                  approved: formatDecimal(row.approvedUnits, row.quantityScale),
                })}
                error={fieldError(`sources.${index}`)}
              >
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={form.quantities[row.demandId] ?? ""}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        quantities: {
                          ...form.quantities,
                          [row.demandId]: event.target.value,
                        },
                      })
                    }
                  />
                )}
              </FormField>
            ))}
          </fieldset>
        )}
      </ConfirmDialog>
    </>
  );
}

/** Register the draft against the shared dialog's foreground scope. */
function CreateDraftGuard({
  dirty,
  discard,
}: {
  readonly dirty: boolean;
  readonly discard: () => void;
}) {
  useNavigationDraft({ dirty, pending: false, discard });
  return null;
}
