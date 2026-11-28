"use client";

import { useQuery } from "convex/react";
import { Printer } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { ScopedWarehouseGate } from "@/components/system/ScopedWarehouseGate";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { Notice } from "@/components/ui/Notice";
import { QrCode } from "@/features/storageKit/QrCode";
import { fgRefs, type BatchDetail } from "@/lib/convex/finishedGoodsApi";
import {
  batchPath,
  Heading,
  Loading,
  Missing,
  productPath,
  useCanManage,
  useFGCrumb,
  useUnitText,
} from "./shared";

import { IntakeStages } from "./IntakeStages";
import { intakeUnitPath } from "./intakeNavigation";

type Sheet = "a4" | "thermal";
const subscribeNever = () => () => {};
type Unit = BatchDetail["units"][number];

/** The same QR payload as a unit's own label on its pallet page. */
export const unitLabelPayload = (unitId: string) => `ISAS:PALLET:1:${unitId}`;

/** Current (non-retired) units in row order, as the batch labels them. */
export function labelRows(units: readonly Unit[]) {
  return [...units]
    .filter((unit) => !unit.retiredAt)
    .sort((a, b) => a._creationTime - b._creationTime);
}

/**
 * Print every current package label of a preparation batch on one sheet:
 * an A4 grid or 100 × 50 mm thermal labels. Printing writes nothing.
 */
export function BatchLabelSheet({
  batchId,
  requestedWarehouseId,
}: {
  batchId: string;
  requestedWarehouseId?: string | undefined;
}) {
  const { selectedWarehouseId } = useWorkspace();
  const { t } = useUnitText(undefined);
  const root = useFGCrumb();
  return (
    <ScopedWarehouseGate
      requestedWarehouseId={requestedWarehouseId}
      unavailableHeader={
        <Heading
          title={t("copy.batch-labels")}
          breadcrumbs={[
            root,
            {
              label: t("copy.preparation-batch"),
              href: batchPath(batchId),
            },
          ]}
          backFallbackHref={batchPath(batchId)}
        />
      }
    >
      {({ warehouseId, scopedWarehouseId }) => (
        <BatchLabelLoader
          warehouseId={warehouseId}
          requestedWarehouseId={scopedWarehouseId}
          batchId={batchId}
          // Unit pages read the shared selection only.
          canFollowUnits={warehouseId === selectedWarehouseId}
        />
      )}
    </ScopedWarehouseGate>
  );
}

function BatchLabelLoader({
  warehouseId,
  requestedWarehouseId,
  batchId,
  canFollowUnits,
}: {
  warehouseId: string;
  requestedWarehouseId: string | undefined;
  batchId: string;
  canFollowUnits: boolean;
}) {
  const outcome = useQuery(fgRefs.getBatch, { warehouseId, batchId });
  const root = useFGCrumb();
  const canManage = useCanManage();
  const [sheet, setSheet] = useState<Sheet>("a4");
  // The body only exists in the browser; the server renders no print copy.
  const printHost = useSyncExternalStore(
    subscribeNever,
    () => document.body,
    () => null,
  );
  const format = outcome?.ok
    ? (outcome.value?.batch.storageFormat ??
      outcome.value?.product.storageFormat)
    : undefined;
  const { t } = useUnitText(format);
  if (!outcome) return <Loading />;
  if (!outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.requestId }}
      />
    );
  if (!outcome.value) return <Missing />;
  const { batch, product } = outcome.value;
  const rows = labelRows(outcome.value.units);
  const measured = (unit: Unit) =>
    Boolean(unit.lengthMm && unit.widthMm && unit.heightMm);
  const counts = {
    total: rows.length,
    measured: rows.filter(measured).length,
    stored: rows.filter(({ status }) => status === "STORED").length,
  };
  const next =
    canFollowUnits && canManage
      ? rows.find(
          ({ status, moveStatus }) =>
            !moveStatus &&
            (status === "AWAITING_MEASUREMENT" ||
              status === "AWAITING_PLACEMENT" ||
              status === "RESERVED"),
        )
      : undefined;
  const labels = (print: boolean) => (
    <ol
      {...(print ? {} : { "aria-label": t("copy.batch-labels") })}
      data-label-sheet={sheet}
      className={
        sheet === "a4"
          ? "grid grid-cols-1 gap-3 sm:grid-cols-2 print:grid-cols-2 print:gap-[4mm]"
          : "grid w-full max-w-[100mm] grid-cols-1 gap-3 print:gap-0"
      }
    >
      {rows.map((unit, index) => (
        <li
          key={unit._id}
          className={`flex break-inside-avoid items-center gap-3 rounded-md border border-border bg-white p-3 text-black ${
            sheet === "thermal"
              ? "print:h-[50mm] print:w-[100mm] print:break-after-page print:rounded-none print:border-0"
              : ""
          }`}
        >
          <QrCode
            value={unitLabelPayload(unit._id)}
            label={unit.code}
            size={sheet === "thermal" ? 140 : 112}
            padding={4}
          />
          <div className="min-w-0 space-y-0.5 text-sm">
            <p className="font-mono text-lg font-bold break-all">{unit.code}</p>
            <p className="font-medium break-words">
              {product.sku} · {product.name}
            </p>
            {(unit.lot ?? batch.lot) ? (
              <p>
                {t("copy.batch-labels-lot", {
                  lot: unit.lot ?? batch.lot ?? "",
                })}
              </p>
            ) : null}
            <p>
              {t("copy.batch-labels-quantity", {
                quantity: unit.quantity,
                unit: product.unit,
              })}
            </p>
            <p className="tabular-nums">
              {t("copy.batch-labels-row", {
                row: index + 1,
                total: rows.length,
              })}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
  return (
    <>
      <div className="print:hidden">
        <Heading
          title={t("copy.batch-labels")}
          description={t("copy.batch-labels-description", {
            count: rows.length,
          })}
          breadcrumbs={[
            root,
            {
              label: product.name,
              href: productPath(product._id, requestedWarehouseId),
            },
            {
              label: t("copy.preparation-batch"),
              href: batchPath(batch._id, requestedWarehouseId),
            },
          ]}
          backFallbackHref={batchPath(batch._id, requestedWarehouseId)}
        />
        <IntakeStages
          stage="labels"
          simplePacking={batch.simplePacking}
          counts={rows.length ? counts : undefined}
        />
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label={t("copy.batch-labels-size")}
            className="flex flex-wrap gap-2"
          >
            {(["a4", "thermal"] as const).map((value) => (
              <Button
                key={value}
                variant={sheet === value ? "default" : "outline"}
                aria-pressed={sheet === value}
                onClick={() => setSheet(value)}
              >
                {value === "a4"
                  ? t("copy.batch-labels-a4")
                  : t("copy.batch-labels-thermal")}
              </Button>
            ))}
          </div>
          <Button disabled={!rows.length} onClick={() => window.print()}>
            <Printer className="size-4" aria-hidden />
            {t("copy.batch-labels-print")}
          </Button>
          {next ? (
            <Button asChild variant="outline">
              <Link
                href={intakeUnitPath(
                  {
                    palletId: next._id,
                    status: next.status,
                    needsDimensions: !measured(next),
                  },
                  batch._id,
                  batch.simplePacking === true,
                )}
              >
                {t("copy.batch-intake-resume", { code: next.code })}
              </Link>
            </Button>
          ) : null}
        </div>
        {!rows.length ? <Notice title={t("copy.batch-labels-none")} /> : null}
      </div>
      {/* Only the sheet prints; the page size follows the chosen labels. */}
      <style>{`@media screen { [data-label-print] { display: none; } }
@media print {
  @page { size: ${sheet === "a4" ? "A4" : "100mm 50mm"}; margin: ${sheet === "a4" ? "10mm" : "0"}; }
  body > :not([data-label-print]) { display: none !important; }
}`}</style>
      <div className="print:hidden">{labels(false)}</div>
      {/* A body-level copy prints without the app layout offsetting it. */}
      {printHost
        ? createPortal(
            <div data-label-print aria-hidden="true">
              {labels(true)}
            </div>,
            printHost,
          )
        : null}
    </>
  );
}
