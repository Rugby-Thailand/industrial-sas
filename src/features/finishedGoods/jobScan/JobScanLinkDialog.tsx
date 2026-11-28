"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  type DialogCompletionHandle,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Notice } from "@/components/ui/Notice";
import type { RefValue } from "@/lib/convex/clientRef";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { requireWritten } from "@/lib/convex/mutationOutcome";
import { ErrorNotice, Loading, useOperation } from "../shared";

type JobScanRecord = RefValue<typeof fgRefs.listJobScans>["items"][number];
type Choice = { productId: string; batchId?: string };

/**
 * Explicitly link one saved ticket to a same-warehouse product or batch.
 * Matches by SKU are suggestions; nothing links without a confirmed choice.
 */
export function JobScanLinkDialog({
  record,
  warehouseId,
  onClose,
}: {
  readonly record: JobScanRecord;
  readonly warehouseId: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations("JobScan");
  const appT = useTranslations("App");
  const completion = useRef<DialogCompletionHandle>(null);
  const op = useOperation(`${warehouseId}:ticket-link:${record.id}`);
  const link = useMutation(fgRefs.linkJobScan);
  const unlink = useMutation(fgRefs.unlinkJobScan);
  const outcome = useQuery(fgRefs.jobScanLinkCandidates, {
    warehouseId,
    jobScanId: record.id,
  });
  const candidates = outcome?.ok ? outcome.value : undefined;
  // The reviewed choice is pinned to the ticket revision and to the
  // material fields and revisions of the chosen product/batch.
  type Reviewed = Choice & {
    version: number;
    material: string;
    productUpdatedAt: number;
    productName: string;
    batch?: {
      updatedAt: number;
      revision: number;
      lot: string | undefined;
      status: string;
      totalQuantity: number | undefined;
    };
  };
  const [picked, setPicked] = useState<Reviewed | null>(null);
  // Once a refresh invalidates the choice, it stays retired until the
  // operator explicitly chooses again (a candidate that disappears and
  // returns never revives it).
  const [latched, setLatched] = useState(false);
  const materialOf = (value: Choice) => {
    const product = candidates?.products.find(
      (item) => item.productId === value.productId,
    );
    const batch = value.batchId
      ? product?.batches.find((item) => item.batchId === value.batchId)
      : undefined;
    if (!product || (value.batchId && (!batch || batch.linkedElsewhere)))
      return null;
    return {
      material: JSON.stringify([
        product.sku,
        product.name,
        product.updatedAt,
        batch?.lot ?? null,
        batch?.status ?? null,
        batch?.totalQuantity ?? null,
        batch?.updatedAt ?? null,
        batch?.revision ?? null,
      ]),
      productUpdatedAt: product.updatedAt,
      productName: product.name,
      ...(batch
        ? {
            batch: {
              updatedAt: batch.updatedAt,
              revision: batch.revision,
              lot: batch.lot,
              status: batch.status,
              totalQuantity: batch.totalQuantity,
            },
          }
        : {}),
    };
  };
  const reviewedNow = (value: Reviewed) => {
    const live = materialOf(value);
    return (
      candidates != null &&
      candidates.version === value.version &&
      live !== null &&
      live.material === value.material
    );
  };
  if (picked !== null && !latched && !op.busy && !reviewedNow(picked))
    setLatched(true);
  const invalidated = picked !== null && latched;
  const choice = picked && !latched ? picked : null;
  const setChoice = (value: Choice) => {
    const live = candidates ? materialOf(value) : null;
    if (!candidates || !live) return;
    setLatched(false);
    setPicked({ ...value, version: candidates.version, ...live });
  };
  const key = (value: Choice) => `${value.productId}:${value.batchId ?? ""}`;
  const choiceOf = (option: {
    productId: string;
    batchId?: string | undefined;
  }) =>
    ({
      productId: option.productId,
      ...(option.batchId ? { batchId: option.batchId } : {}),
    }) as Choice;
  const close = () => {
    if (op.busy) return;
    if (!completion.current?.completeOwned?.(onClose)) onClose();
  };
  async function run(
    write: (requestId: string) => Promise<unknown>,
    fingerprint: string,
  ) {
    await op.run(
      async () =>
        requireWritten(
          (await write(op.request(fingerprint, "ephemeral"))) as never,
        ),
      () => {
        op.clearRequests();
        op.complete(() => completion.current?.complete(onClose));
      },
    );
  }
  return (
    <Dialog
      open
      completionRef={completion}
      backPending={op.busy}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent size="sm" closeLabel={appT("close")}>
        <DialogHeader>
          <DialogTitle>
            {t("link.title", { job: record.factoryOrder })}
          </DialogTitle>
          <DialogDescription>{t("link.description")}</DialogDescription>
        </DialogHeader>
        {!candidates ? (
          outcome === undefined ? (
            <Loading label={t("link.loading")} />
          ) : (
            <Notice tone="danger" role="alert" title={t("link.unavailable")} />
          )
        ) : candidates.linked ? (
          <div className="space-y-2 text-sm wrap-anywhere">
            <p>
              {t("link.current", {
                target: [
                  candidates.linked.sku,
                  candidates.linked.name,
                  candidates.linked.lot,
                ]
                  .filter(Boolean)
                  .join(" · "),
              })}
            </p>
            {!candidates.linked.available && (
              <p className="text-warning">{t("link.targetGone")}</p>
            )}
          </div>
        ) : candidates.products.length === 0 ? (
          <p className="text-sm wrap-anywhere text-muted">
            {t("link.noMatch", { sku: record.productBarcodeText })}
          </p>
        ) : (
          // A fieldset's min-content width would let a long unbroken SKU or
          // lot widen the whole dialog past a phone screen.
          <fieldset className="min-w-0 space-y-3 text-sm" disabled={op.busy}>
            <legend className="font-medium">{t("link.choose")}</legend>
            {candidates.products.map((product) => (
              <div key={product.productId} className="space-y-1">
                {[
                  { productId: product.productId } as {
                    productId: string;
                    batchId?: string | undefined;
                    batch?: (typeof product.batches)[number];
                  },
                  ...product.batches
                    .filter((batch) => !batch.linkedElsewhere)
                    .map((batch) => ({
                      productId: product.productId,
                      batchId: batch.batchId as string | undefined,
                      batch,
                    })),
                ].map((option) => (
                  <label
                    key={key(choiceOf(option))}
                    className="flex min-h-touch items-center gap-2 dense:min-h-control"
                  >
                    <input
                      type="radio"
                      name="job-scan-link"
                      className="size-5 accent-primary"
                      checked={
                        choice !== null && key(choice) === key(choiceOf(option))
                      }
                      onChange={() => setChoice(choiceOf(option))}
                    />
                    <span className="min-w-0 wrap-anywhere">
                      {option.batch
                        ? t("link.batchOption", {
                            sku: product.sku,
                            lot: option.batch.lot ?? t("link.noLot"),
                            // Quantity and an ID tail tell apart batches
                            // that share a SKU and lot.
                            quantity: option.batch.totalQuantity ?? "—",
                            ref: String(option.batch.batchId).slice(-6),
                          })
                        : t("link.productOption", {
                            sku: product.sku,
                            name: product.name,
                          })}
                      {option.batch?.lotMatches && (
                        <span className="ms-2 text-success">
                          {t("link.lotMatches")}
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            ))}
          </fieldset>
        )}
        {invalidated && (
          <p role="alert" className="text-sm text-warning">
            {t("link.changed")}
          </p>
        )}
        <ErrorNotice message={op.error} />
        <DialogFooter>
          <Button variant="outline" disabled={op.busy} onClick={close}>
            {t("cancel")}
          </Button>
          {candidates?.linked ? (
            <Button
              variant="outline"
              disabled={op.busy}
              onClick={() => {
                const args = {
                  warehouseId,
                  jobScanId: record.id,
                  expectedVersion: candidates.version,
                };
                void run(
                  (requestId) => unlink({ ...args, requestId }),
                  `unlink:${JSON.stringify(args)}`,
                );
              }}
            >
              {t("link.unlink")}
            </Button>
          ) : (
            <Button
              disabled={op.busy || !choice || !candidates}
              onClick={() => {
                if (!choice || !candidates) return;
                // Re-check immediately before commit; the backend checks too.
                if (!reviewedNow(choice)) {
                  setLatched(true);
                  return;
                }
                const args = {
                  warehouseId,
                  jobScanId: record.id,
                  expectedVersion: choice.version,
                  productId: choice.productId,
                  ...(choice.batchId ? { batchId: choice.batchId } : {}),
                  expectedProductUpdatedAt: choice.productUpdatedAt,
                  expectedProductName: choice.productName,
                  ...(choice.batch
                    ? {
                        expectedBatchUpdatedAt: choice.batch.updatedAt,
                        expectedBatchRevision: choice.batch.revision,
                        ...(choice.batch.lot !== undefined
                          ? { expectedBatchLot: choice.batch.lot }
                          : {}),
                        expectedBatchStatus: choice.batch.status,
                        ...(choice.batch.totalQuantity !== undefined
                          ? {
                              expectedBatchTotalQuantity:
                                choice.batch.totalQuantity,
                            }
                          : {}),
                      }
                    : {}),
                };
                void run(
                  (requestId) => link({ ...args, requestId }),
                  `link:${JSON.stringify(args)}`,
                );
              }}
            >
              {t("link.confirm")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
