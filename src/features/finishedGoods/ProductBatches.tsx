"use client";
import { ChangeList } from "@/components/ui/ChangeList";
import { mapPalletPath, mapProductPath } from "@/lib/storageMapPaths";

import { useState } from "react";
import { MapPin, Pencil } from "lucide-react";
import { SummaryPreparation } from "./SummaryPreparation";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { CursorPagination } from "@/components/system/CursorPagination";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useScanContinuation } from "@/hooks/useScanContinuation";
import { lazy, Suspense } from "react";
const BatchManager = lazy(() =>
  import("./BatchManager").then((module) => ({ default: module.BatchManager })),
);
import { useMutation, useQuery } from "@/lib/convex/react";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { TextLink } from "@/components/ui/TextLink";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/Disclosure";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { IconButton } from "@/components/ui/IconButton";
import { Link } from "@/i18n/navigation";
import { fgRefs, type Product } from "@/lib/convex/finishedGoodsApi";
import { useCan } from "@/hooks/useCan";
import {
  ErrorNotice,
  Field,
  Loading,
  Status,
  palletDisplayStatus,
  panel,
  unitNoun,
  unitCountLabel,
  useFGText,
  useDraftKey,
  useOperation,
  written,
} from "./shared";
import { summaryFormatText } from "./productPalletSummary";
import { remainingBatchQuantity } from "../../../convex/model/finishedGoods/packing";
import { shippedText } from "./batchShippedText";

export function ProductBatches({
  warehouseId,
  crossWarehouseId,
  product,
}: {
  warehouseId: string;
  crossWarehouseId?: string;
  product: Product;
}) {
  const { t, tr } = useFGText();
  const canManage = useCan("finishedGoodsOperations", "update");
  const actor = useDraftKey("batches");
  const scope = `${actor}:${warehouseId}:${product._id}`;
  const paging = useCursorPagination({ scope, criteria: {} });
  const legacyPaging = useCursorPagination({
    scope: `${scope}:legacy`,
    criteria: {},
  });
  const scan = useScanContinuation(
    JSON.stringify([scope, paging.cursor, paging.pageSize]),
  );
  const legacyScan = useScanContinuation(
    JSON.stringify([scope, legacyPaging.cursor, legacyPaging.pageSize]),
  );
  const outcome = useQuery(
    fgRefs.pageProductBatches,
    actor
      ? {
          warehouseId,
          productId: product._id,
          pageSize: paging.pageSize,
          ...(paging.cursor ? { cursor: paging.cursor } : {}),
          ...(scan.cursor ? { scanCursor: scan.cursor } : {}),
        }
      : "skip",
  );
  const legacyOutcome = useQuery(
    fgRefs.pageLegacyUnits,
    actor
      ? {
          warehouseId,
          productId: product._id,
          pageSize: legacyPaging.pageSize,
          ...(legacyPaging.cursor ? { cursor: legacyPaging.cursor } : {}),
          ...(legacyScan.cursor ? { scanCursor: legacyScan.cursor } : {}),
        }
      : "skip",
  );
  const summaryOutcome = useQuery(fgRefs.productSummary, {
    warehouseId,
    productId: product._id,
  });
  useCatalogueSync({
    outcome,
    continuation: scan,
    paging,
    resetKey: `${scope}:batches`,
  });
  useCatalogueSync({
    outcome: legacyOutcome,
    continuation: legacyScan,
    paging: legacyPaging,
    resetKey: `${scope}:legacy`,
  });
  const cancelUnit = useMutation(fgRefs.cancelLegacyUnit);
  const op = useOperation(`legacy-unit:${warehouseId}:${product._id}`);
  const [reviewId, setReviewId] = useState<string>();
  const [reason, setReason] = useState("");
  const [manage, setManage] = useState<{
    id: string;
    mode: "view" | "edit";
  }>();
  if (!outcome || !legacyOutcome || !summaryOutcome)
    return (
      <div className="mt-6">
        <Loading />
      </div>
    );
  const denied = !outcome.ok && outcome.denial?.kind === "AUTHORIZATION_DENIED";
  const legacyDenied =
    !legacyOutcome.ok && legacyOutcome.denial?.kind === "AUTHORIZATION_DENIED";
  const summaryDenied =
    !summaryOutcome.ok &&
    summaryOutcome.denial?.kind === "AUTHORIZATION_DENIED";
  if (denied || legacyDenied || summaryDenied)
    return denied ? (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.requestId }}
      />
    ) : legacyDenied ? (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: legacyOutcome.requestId }}
      />
    ) : (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: summaryOutcome.requestId }}
      />
    );
  if (!outcome.ok || !legacyOutcome.ok || !summaryOutcome.ok)
    return (
      <div className="mt-6">
        <ErrorNotice
          message={t(
            "copy.preparation-batches-could-not-be-loaded-refresh-to-try-again",
          )}
        />
      </div>
    );
  const batches = outcome.value.status === "ready" ? outcome.value.page : [];
  const legacyUnits =
    legacyOutcome.value.status === "ready" ? legacyOutcome.value.page : [];
  const summary = summaryOutcome.value;
  if (!summary) return <SummaryPreparation warehouseId={warehouseId} />;
  const reviewUnit = legacyUnits.find((unit) => unit._id === reviewId);
  const renderUnit = (unit: (typeof legacyUnits)[number]) => (
    <ListRow
      key={unit._id}
      href={mapPalletPath(unit._id, crossWarehouseId)}
      title={`${unitNoun(unit.storageFormat ?? product.storageFormat, tr)} · ${unit.code}`}
      facts={`${unit.quantity} ${product.unit} · ${
        unit.lengthMm && unit.widthMm && unit.heightMm
          ? `${unit.lengthMm / 1000} × ${unit.widthMm / 1000} × ${unit.heightMm / 1000} m`
          : t("copy.measurements-not-recorded")
      }`}
      status={<Status value={palletDisplayStatus(unit)} />}
      actions={
        canManage &&
        ["AWAITING_MEASUREMENT", "AWAITING_PLACEMENT"].includes(unit.status) &&
        !unit.moveStatus && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setReviewId(unit._id);
              setReason("");
              op.setError("");
            }}
          >
            {t("copy.review-cancellation")}
          </Button>
        )
      }
    />
  );
  return (
    <section
      className="mt-8 max-w-7xl space-y-6"
      aria-label={t("copy.preparation-batches")}
    >
      <div>
        <SectionHeader
          title={t("copy.preparation-batches")}
          actions={
            <TextLink href={mapProductPath(product._id, crossWarehouseId)}>
              {tr("Show on the map", "ดูบนแผนผัง")}
            </TextLink>
          }
        />
        <p className="mt-1 text-sm text-muted">
          {t("copy.total-in-storage-units")}: {summary.quantity} {product.unit}{" "}
          · {summaryFormatText(summary, tr)}
        </p>
      </div>
      {outcome.value.status === "reset" ? (
        <ErrorNotice
          message={t(
            "copy.this-page-is-no-longer-available-return-to-the-first-page",
          )}
        />
      ) : outcome.value.status !== "ready" ? (
        <Loading />
      ) : (
        !batches.length && (
          <p className={`${panel} text-sm text-muted`}>
            {t(
              "copy.no-preparation-batches-yet-prepare-more-goods-to-start-a-new-batch-draft",
            )}
          </p>
        )
      )}
      {batches.map(({ batch, unitCount }) => (
        <article key={batch._id} className={`${panel} space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold">
                {t("copy.batch")} · {batch._id.slice(-8)}
              </h3>
              <p className="mt-1 text-sm text-muted">
                {remainingBatchQuantity(batch) ?? "—"} {product.unit} ·{" "}
                {batch.status === "DRAFT"
                  ? t("copy.draft-no-units-created")
                  : unitCountLabel(batch.storageFormat, unitCount, tr)}
                {shippedText(t("copy.shipped"), batch, product.unit)}
                {batch.lot ? ` · ${t("copy.lot")} ${batch.lot}` : ""}
              </p>
            </div>
            <div className="flex gap-1">
              <IconButton
                variant="ghost"
                label={`${t("copy.view-storage")} ${batch._id.slice(-8)}`}
                onClick={() => setManage({ id: batch._id, mode: "view" })}
              >
                <MapPin className="size-4" />
              </IconButton>
              {canManage && batch.status === "CREATED" && (
                <IconButton
                  variant="ghost"
                  label={`${t("copy.edit-available-units")} ${batch._id.slice(-8)}`}
                  onClick={() => setManage({ id: batch._id, mode: "edit" })}
                >
                  <Pencil className="size-4" />
                </IconButton>
              )}
              {canManage && batch.status === "DRAFT" && (
                <Button asChild variant="outline">
                  <Link href={`/finished-goods/batches/${batch._id}`}>
                    {batch.status === "DRAFT"
                      ? t("copy.resume-draft")
                      : t("copy.edit-packing")}
                  </Link>
                </Button>
              )}
            </div>
          </div>
          <BatchHistory
            warehouseId={warehouseId}
            batchId={batch._id}
            unit={product.unit}
          />
        </article>
      ))}
      <CursorPagination
        label={tr(
          "Preparation batches pagination",
          "แบ่งหน้าชุดจัดเตรียมสินค้า",
        )}
        page={paging.page}
        pageSize={paging.pageSize}
        onPageSizeChange={paging.setPageSize}
        onPrevious={paging.previous}
        onNext={() => paging.next(outcome.value.continueCursor)}
        canPrevious={paging.canPrevious}
        canNext={outcome.value.status === "ready" && !outcome.value.isDone}
        loading={outcome.value.status !== "ready"}
        onFirst={paging.reset}
        historyTruncated={
          paging.historyTruncated || outcome.value.status === "reset"
        }
      />
      {legacyOutcome.value.status === "reset" ? (
        <ErrorNotice
          message={t(
            "copy.this-page-is-no-longer-available-return-to-the-first-page",
          )}
        />
      ) : (
        legacyOutcome.value.status !== "ready" && <Loading />
      )}
      {!!legacyUnits.length && (
        <article className={`${panel} space-y-4`}>
          <SectionHeader
            level={3}
            title={t("copy.legacy-units-no-recorded-batch")}
            helpText={t(
              "copy.these-records-are-shown-individually-matching-skus-do-not-establish-that",
            )}
          />
          <RowList plain>{legacyUnits.map(renderUnit)}</RowList>
        </article>
      )}
      {(legacyUnits.length > 0 ||
        legacyPaging.page > 1 ||
        legacyOutcome.value.status === "reset") && (
        <CursorPagination
          label={tr("Legacy units pagination", "แบ่งหน้ารายการเดิม")}
          page={legacyPaging.page}
          pageSize={legacyPaging.pageSize}
          onPageSizeChange={legacyPaging.setPageSize}
          onPrevious={legacyPaging.previous}
          onNext={() => legacyPaging.next(legacyOutcome.value.continueCursor)}
          canPrevious={legacyPaging.canPrevious}
          canNext={
            legacyOutcome.value.status === "ready" &&
            !legacyOutcome.value.isDone
          }
          loading={legacyOutcome.value.status !== "ready"}
          onFirst={legacyPaging.reset}
          historyTruncated={
            legacyPaging.historyTruncated ||
            legacyOutcome.value.status === "reset"
          }
        />
      )}
      {manage && (
        <Suspense fallback={<Loading />}>
          <BatchManager
            key={`${warehouseId}:${product._id}:${manage.id}:${manage.mode}`}
            warehouseId={warehouseId}
            crossWarehouseId={crossWarehouseId}
            batchId={manage.id}
            mode={manage.mode}
            onClose={() => setManage(undefined)}
          />
        </Suspense>
      )}
      <Dialog
        open={!!reviewUnit}
        onOpenChange={(open) => {
          if (!open && !op.busy) setReviewId(undefined);
        }}
      >
        <DialogContent closeLabel={t("copy.close")}>
          <DialogHeader>
            <DialogTitle>
              {t("copy.review-cancellation-of-legacy-unit")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "copy.cancel-only-an-incorrect-or-duplicate-record-the-history-is-retained-thi",
              )}
            </DialogDescription>
          </DialogHeader>
          {reviewUnit && (
            <>
              <p className="font-mono">{reviewUnit.code}</p>
              <ChangeList
                label={t("copy.review-cancellation-of-legacy-unit")}
                beforeLabel={t("copy.before-8f819c")}
                afterLabel={t("copy.after-41c591")}
                changes={[
                  {
                    id: "stock",
                    before: `${summary.quantity} ${product.unit} · ${summary.count} ${t("copy.storage-units")}`,
                    after: `${
                      Math.round(
                        (summary.quantity - reviewUnit.quantity) * 1000,
                      ) / 1000
                    } ${product.unit} · ${unitCountLabel("OTHER", summary.count - 1, tr)}`,
                  },
                ]}
              />
              <Field
                label={t("copy.cancellation-reason")}
                value={reason}
                onChange={setReason}
                required
                maxLength={500}
              />
              <ErrorNotice message={op.error} />
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={op.busy}
                  onClick={() => setReviewId(undefined)}
                >
                  {t("copy.keep-record")}
                </Button>
                <Button
                  variant="destructive"
                  disabled={op.busy || !reason.trim()}
                  onClick={() =>
                    void op.run(
                      async () => {
                        const payload = {
                          warehouseId,
                          palletId: reviewUnit._id,
                          reason: reason.trim(),
                          expectedUpdatedAt: reviewUnit.updatedAt,
                        };
                        written(
                          await cancelUnit({
                            ...payload,
                            requestId: op.request(
                              JSON.stringify(payload),
                              "durable",
                            ),
                          }),
                        );
                      },
                      () => {
                        op.clearRequests();
                        setReviewId(undefined);
                      },
                    )
                  }
                >
                  {t("copy.confirm-cancellation")}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function BatchHistory({
  warehouseId,
  batchId,
  unit,
}: {
  warehouseId: string;
  batchId: string;
  unit: string;
}) {
  const { t, tr } = useFGText();
  const [open, setOpen] = useState(false);
  const paging = useCursorPagination({
    scope: `batch-history:${warehouseId}:${batchId}`,
    criteria: {},
  });
  const detail = useQuery(
    fgRefs.pageBatchRevisions,
    open
      ? {
          warehouseId,
          batchId,
          pageSize: 20,
          ...(paging.cursor ? { cursor: paging.cursor } : {}),
        }
      : "skip",
  );
  return (
    <Disclosure
      plain
      label={t("copy.packing-history")}
      open={open}
      onToggle={setOpen}
    >
      {open &&
        (!detail ? (
          <Loading />
        ) : !detail.ok || !detail.value ? (
          <ErrorNotice
            message={t("copy.packing-history-could-not-be-loaded")}
          />
        ) : detail.value.page.length ? (
          <>
            <RowList plain>
              {detail.value.page.map((revision) => (
                <ListRow
                  key={revision._id}
                  title={`${t("copy.revision")} ${revision.revision} · ${remainingBatchQuantity(revision) ?? "—"} ${unit} · ${
                    revision.status === "DRAFT"
                      ? t("copy.draft")
                      : unitCountLabel(
                          revision.storageFormat,
                          revision.palletIds.length,
                          tr,
                        )
                  }${shippedText(t("copy.shipped"), revision, unit)}`}
                  facts={revision.packages
                    .map((row) => `${row.quantity ?? "—"} ${unit}`)
                    .join(" + ")}
                />
              ))}
            </RowList>
            <CursorPagination
              page={paging.page}
              pageSize={20}
              pageSizes={[20]}
              onPageSizeChange={paging.setPageSize}
              onPrevious={paging.previous}
              onNext={() => paging.next(detail.value!.continueCursor)}
              canPrevious={paging.canPrevious}
              canNext={!detail.value.isDone}
              onFirst={paging.reset}
              historyTruncated={paging.historyTruncated}
            />
          </>
        ) : (
          <p className="mt-3 text-muted">
            {t("copy.no-packing-revisions-yet")}
          </p>
        ))}
    </Disclosure>
  );
}
