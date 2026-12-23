"use client";

import { useEffect, useId, useRef, useState } from "react";
import { PackageCheck, Trash2, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  type DialogCompletionHandle,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import type { RefValue } from "@/lib/convex/clientRef";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { requireWritten } from "@/lib/convex/mutationOutcome";
import {
  canReturnToStock,
  MAX_SHIPMENT_REF_LENGTH,
  RETURN_TO_STOCK_WINDOW_MS,
} from "../../../../convex/model/finishedGoods/jobShipments";
import { Loading, type useOperation } from "../shared";
import { useScanWrite } from "./scanWrite";
import { ShipmentCustomers, useShipmentCustomers } from "./ShipmentCustomers";

type JobScanRecord = RefValue<typeof fgRefs.listJobScans>["items"][number];
type Kind = "delete" | "ship" | "return";
type Target = {
  ids: string[];
  expectedVersions: { id: string; version: number }[];
};
type Review =
  | (Target & { kind: "delete"; requestId: string })
  | (Target & { kind: "ship" | "return" });
type Done = { kind: "shipped"; undo: Target } | { kind: "returned" };

/**
 * The time to judge return windows by. It renews when the next listed
 * shipment's window closes, so an expired row stops offering Return while the
 * screen stays open.
 */
export function useReturnClock(records: readonly JobScanRecord[] | undefined) {
  const [now, setNow] = useState(Date.now);
  const next = Math.min(
    ...(records ?? []).flatMap(({ shippedAt }) =>
      shippedAt !== undefined && canReturnToStock(shippedAt, now)
        ? [shippedAt + RETURN_TO_STOCK_WINDOW_MS]
        : [],
    ),
  );
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () => setNow(Math.max(Date.now(), next)),
      next - Date.now(),
    );
    return () => clearTimeout(timer);
  }, [next]);
  return now;
}

/**
 * A shipped row's only action is Return to stock: it needs Update and an open
 * window, so an expired shipment offers nothing.
 */
export function recordActionable(
  { shippedAt }: Pick<JobScanRecord, "shippedAt">,
  now: number,
  canUpdate: boolean,
) {
  return (
    shippedAt === undefined || (canUpdate && canReturnToStock(shippedAt, now))
  );
}

/**
 * Delete, Ship out and Return to stock for reviewed rows of the records list.
 * Ship out has one block per customer. Each confirmation snapshots the rows' versions and opens the shared
 * Back-aware dialog, which Back cannot dismiss while the write is pending.
 * Shipping reports success with Undo, which returns the same rows to stock.
 */
export function useJobScanRecordCommands({
  warehouseId,
  records,
  fresh,
  actionable,
  operation,
  onSettled,
}: {
  readonly warehouseId: string;
  readonly records: readonly JobScanRecord[] | undefined;
  /** The rows come from the current subscription's own answer. */
  readonly fresh: boolean;
  readonly actionable: boolean;
  readonly operation: ReturnType<typeof useOperation>;
  /** The write committed and its dialog closed: drop these rows from the view. */
  readonly onSettled: (ids: readonly string[]) => void;
}) {
  const t = useTranslations("JobScan");
  const deleteScans = useScanWrite(fgRefs.deleteJobScans, "delete");
  const ship = useScanWrite(fgRefs.shipJobScans, "shipOut");
  const returnToStock = useScanWrite(
    fgRefs.returnJobScansToStock,
    "returnToStock",
  );
  const completion = useRef<DialogCompletionHandle>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [phase, setPhase] = useState<"idle" | "sending" | "saved">("idle");
  // The dialog can't be left while a write is on its way.
  const blocked = operation.busy || phase === "sending";
  const [shipmentRef, setShipmentRef] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const visible = new Set(records?.map((record) => record.id));
  const reviewVisible =
    review !== null && review.ids.every((id) => visible.has(id));
  const changed =
    records?.filter((record) =>
      review?.expectedVersions.some(
        (snapshot) =>
          snapshot.id === record.id && snapshot.version !== record.version,
      ),
    ) ?? [];
  if (review && fresh && !blocked && phase === "idle" && !reviewVisible)
    setReview(null);
  const shipping = useShipmentCustomers(
    warehouseId,
    review?.kind === "ship" ? review.ids : undefined,
  );
  const dirty =
    review?.kind === "ship" &&
    (shipping.dirty || (shipping.failed && shipmentRef.trim() !== ""));
  const draftScope = useId();
  const guard = useNavigationDraft({
    foregroundScope: draftScope,
    dirty,
    pending: blocked,
    discard: () => {
      setShipmentRef("");
      shipping.reset();
    },
  });
  const finish = useFinishSaved(dirty ? guard : undefined, blocked, () =>
    completion.current?.complete(() => {
      if (!review) return;
      const { kind, ids, expectedVersions } = review;
      onSettled(ids);
      setReview(null);
      setPhase("idle");
      if (kind === "ship")
        setDone({
          kind: "shipped",
          undo: {
            ids,
            expectedVersions: expectedVersions.map(({ id, version }) => ({
              id,
              version: version + 1,
            })),
          },
        });
      else if (kind === "return") setDone({ kind: "returned" });
      operation.clearRequests();
    }),
  );

  // One ephemeral ID per payload: an identical retry replays, an edited
  // reference or a new review mints a new ID. Versions guard every write.
  const requestFor = (kind: "ship" | "return", payload: Target) =>
    operation.request(
      JSON.stringify([kind, warehouseId, payload]),
      "ephemeral",
    );
  const sendShipment = (target: Target) => {
    const ref = shipmentRef.trim();
    const payload = {
      ...target,
      ...(shipping.shipments
        ? { shipments: shipping.shipments }
        : ref
          ? { shipmentRef: ref }
          : {}),
    };
    return ship({
      warehouseId,
      requestId: requestFor("ship", payload),
      ...payload,
    });
  };
  const sendReturn = (target: Target) =>
    returnToStock({
      warehouseId,
      requestId: requestFor("return", target),
      ...target,
    });

  function confirm(kind: Kind, ids: readonly string[]) {
    if (!actionable || !ids.length) return;
    operation.setError("");
    const expectedVersions = records
      ?.filter((record) => ids.includes(record.id))
      .map(({ id, version }) => ({ id, version }));
    if (expectedVersions?.length !== ids.length) return;
    setDone(null);
    setShipmentRef("");
    shipping.reset();
    const target = { ids: [...ids], expectedVersions };
    // Deletion keeps its fresh ID per confirmation.
    setReview(
      kind === "delete"
        ? { kind, ...target, requestId: crypto.randomUUID() }
        : { kind, ...target },
    );
  }

  // Ship out waits for its customers, so nobody misses what they ask for.
  const submittable =
    actionable &&
    changed.length === 0 &&
    (review?.kind !== "ship" ||
      (shipping.shipments !== undefined && !shipping.siteGone) ||
      shipping.failed);

  async function submit() {
    // A confirmation opened on fresh rows waits while they are being updated.
    if (!review || !submittable || !reviewVisible || phase !== "idle") return;
    const target = {
      ids: review.ids,
      expectedVersions: review.expectedVersions,
    };
    // Live rows can disappear as soon as the write commits. Keep the owned
    // dialog until the successful operation consumes its history entry.
    setPhase("sending");
    const saved = await operation.run(
      async () =>
        requireWritten(
          review.kind === "delete"
            ? await deleteScans({
                warehouseId,
                requestId: review.requestId,
                ...target,
              })
            : review.kind === "ship"
              ? await sendShipment(target)
              : await sendReturn(target),
        ),
      () => {
        setPhase("saved");
        finish();
      },
    );
    if (saved === null) setPhase("idle");
  }

  async function undo() {
    if (done?.kind !== "shipped" || operation.busy) return;
    const { undo: target } = done;
    await operation.run(
      async () => requireWritten(await sendReturn(target)),
      () => {
        setDone({ kind: "returned" });
        operation.clearRequests();
      },
    );
  }

  const count = review?.ids.length ?? 0;
  const dialog = (
    <Dialog
      open={review !== null}
      completionRef={completion}
      backPending={blocked}
      draftScope={draftScope}
      onOpenChange={(open) => {
        if (!open && !blocked) setReview(null);
      }}
    >
      {review && (
        <DialogContent
          size="sm"
          closeLabel={t("cancel")}
          showCloseButton={false}
        >
          <DialogHeader className="pr-0">
            <DialogTitle>
              {review.kind === "delete"
                ? t("deleteTitle", { count })
                : review.kind === "ship"
                  ? t("shipOutTitle", { count })
                  : t("returnToStockTitle", { count })}
            </DialogTitle>
            <DialogDescription>
              {review.kind === "delete"
                ? t("deleteDescription")
                : review.kind === "ship"
                  ? t("shipOutDescription")
                  : t("returnToStockDescription")}
            </DialogDescription>
          </DialogHeader>
          {review.kind === "delete" && (
            <p className="text-sm text-muted">{t("deleteMistakeHint")}</p>
          )}
          {review.kind === "ship" && !shipping.failed && (
            <>
              {shipping.groups ? (
                <ShipmentCustomers
                  shipping={shipping}
                  disabled={blocked}
                  jobNumber={(jobScanId) =>
                    records?.find((record) => record.id === jobScanId)
                      ?.factoryOrder
                  }
                />
              ) : (
                <Loading label={t("shipment.loading")} />
              )}
            </>
          )}
          {review.kind === "ship" && shipping.failed && (
            <FormField
              id="job-scan-shipment-ref"
              label={t("shipmentRef")}
              hint={t("shipmentRefHint")}
            >
              {(props) => (
                <Input
                  {...props}
                  value={shipmentRef}
                  maxLength={MAX_SHIPMENT_REF_LENGTH}
                  autoComplete="off"
                  disabled={blocked}
                  onChange={(event) => setShipmentRef(event.target.value)}
                />
              )}
            </FormField>
          )}
          <ErrorNotice message={operation.error} />
          {fresh && changed.length > 0 && (
            <div role="alert" className="text-sm text-warning">
              <p>
                {review.kind === "delete"
                  ? t("deleteReviewChanged")
                  : t("recordReviewChanged")}
              </p>
              <ul>
                {changed.map((row) => (
                  <li key={row.id}>
                    {row.factoryOrder} · {t("quantity")} {row.quantity ?? "—"}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!fresh && (
            <p role="status" className="text-sm text-muted">
              {t("recordList.actionsWait")}
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={blocked}>
                {t("cancel")}
              </Button>
            </DialogClose>
            <Button
              variant={review.kind === "delete" ? "destructive" : "default"}
              disabled={!submittable || blocked}
              onClick={submit}
            >
              {review.kind === "delete" ? (
                <>
                  <Trash2 aria-hidden="true" />
                  {operation.busy ? t("deleting") : t("delete")}
                </>
              ) : review.kind === "ship" ? (
                <>
                  <PackageCheck aria-hidden="true" />
                  {operation.busy
                    ? t("shippingOut")
                    : t("shipOutConfirm", { count })}
                </>
              ) : (
                <>
                  <Undo2 aria-hidden="true" />
                  {operation.busy
                    ? t("returningToStock")
                    : t("returnToStockConfirm", { count })}
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
  const notice = done && (
    <Notice
      tone="success"
      title={
        done.kind === "shipped"
          ? t("shippedNotice", { count: done.undo.ids.length })
          : t("returnedNotice")
      }
      action={
        done.kind === "shipped" ? (
          <Button
            variant="outline"
            disabled={operation.busy}
            onClick={() => void undo()}
          >
            <Undo2 aria-hidden="true" />
            {t("undoShipOut")}
          </Button>
        ) : (
          <Button variant="ghost" onClick={() => setDone(null)}>
            {t("dismiss")}
          </Button>
        )
      }
    />
  );
  return { confirm, reviewing: review !== null, dialog, notice };
}

/** Bulk actions for the selected rows: shipped rows return to stock instead of being deleted. */
export function RecordCommandButtons({
  shipped,
  count,
  canUpdate,
  canDelete,
  disabled,
  onConfirm,
}: {
  readonly shipped: boolean;
  readonly count: number;
  readonly canUpdate: boolean;
  readonly canDelete: boolean;
  readonly disabled: boolean;
  readonly onConfirm: (kind: Kind) => void;
}) {
  const t = useTranslations("JobScan");
  if (!count) return null;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {canUpdate && (
        <Button
          variant="outline"
          aria-label={
            shipped
              ? t("returnSelected", { count })
              : t("shipOutSelected", { count })
          }
          disabled={disabled}
          onClick={() => onConfirm(shipped ? "return" : "ship")}
        >
          {shipped ? (
            <Undo2 aria-hidden="true" className="size-5" />
          ) : (
            <PackageCheck aria-hidden="true" className="size-5" />
          )}
          {shipped
            ? t("returnToStockCount", { count })
            : t("shipOutCount", { count })}
        </Button>
      )}
      {canDelete && !shipped && (
        <Button
          variant="destructive"
          className="bg-danger text-destructive-foreground hover:bg-danger/90"
          aria-label={t("deleteSelected", { count })}
          disabled={disabled}
          onClick={() => onConfirm("delete")}
        >
          <Trash2 aria-hidden="true" className="size-5" />
          {t("deleteCount", { count })}
        </Button>
      )}
    </div>
  );
}
