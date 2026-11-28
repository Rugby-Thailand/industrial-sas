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
  // The reviewed choice is pinned to the ticket revision it was made on.
  const [picked, setPicked] = useState<(Choice & { version: number }) | null>(
    null,
  );
  const offered = (value: Choice) =>
    candidates?.products.some(
      (product) =>
        product.productId === value.productId &&
        (!value.batchId ||
          product.batches.some(
            (batch) =>
              batch.batchId === value.batchId && !batch.linkedElsewhere,
          )),
    ) ?? false;
  // A live refresh that changes the ticket or drops the candidate retires
  // the choice instead of silently linking something not reviewed.
  const invalidated =
    picked !== null &&
    !op.busy &&
    (!candidates || candidates.version !== picked.version || !offered(picked));
  const choice = picked && !invalidated ? picked : null;
  const setChoice = (value: Choice) =>
    candidates && setPicked({ ...value, version: candidates.version });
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
          outcome && !outcome.ok ? (
            <Notice tone="danger" role="alert" title={t("link.unavailable")} />
          ) : (
            <Loading label={t("link.loading")} />
          )
        ) : candidates.linked ? (
          <div className="space-y-2 text-sm">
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
          <p className="text-sm text-muted">
            {t("link.noMatch", { sku: record.productBarcodeText })}
          </p>
        ) : (
          <fieldset className="space-y-3 text-sm" disabled={op.busy}>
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
                    <span>
                      {option.batch
                        ? t("link.batchOption", {
                            sku: product.sku,
                            lot: option.batch.lot ?? t("link.noLot"),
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
                const { version, ...target } = choice;
                const args = {
                  warehouseId,
                  jobScanId: record.id,
                  expectedVersion: version,
                  ...target,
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
