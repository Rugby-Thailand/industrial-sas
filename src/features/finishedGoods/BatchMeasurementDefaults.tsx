"use client";
import { useLayoutEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useMutation } from "convex/react";
import { Button } from "@/components/ui/button";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { requireWritten } from "@/lib/convex/mutationOutcome";
import {
  batchManagementRefs,
  type ManagedBatch,
} from "@/lib/convex/batchManagementApi";
import {
  measured,
  validDimension,
} from "../../../convex/model/finishedGoods/placement";
import { PackingDimensionFields } from "./PackingDimensionFields";
import { millimetres, newPackingRow, type PackingRow } from "./packingRows";
import {
  ErrorNotice,
  Field,
  mmText,
  useCanManage,
  useFGText,
  useOperation,
} from "./shared";

type Unit = ManagedBatch["units"][number];
type EditorState = { dirty: boolean; busy: boolean };
type Receipt = {
  applied: string[];
  skipped: { unitId: string; reason: string }[];
};
const REASONS = [
  "ALREADY_MEASURED",
  "RESERVED",
  "STORED",
  "MOVING",
  "SUPPORTING",
  "NOT_CURRENT",
  "UNAVAILABLE",
] as const;
type Reason = (typeof REASONS)[number];
const reasonOf = (code: string | null | undefined): Reason =>
  REASONS.find((reason) => reason === code) ?? "UNAVAILABLE";

/** Still-unmeasured units this command can change; held or measured units cannot. */
export function needsDimensions(unit: Unit) {
  return (
    unit.editable &&
    !measured(unit) &&
    (unit.status === "AWAITING_PLACEMENT" ||
      unit.status === "AWAITING_MEASUREMENT")
  );
}

/**
 * Batch-level same-size measurement (UX-148): one verified L/W/H is applied in
 * place to the selected still-unmeasured units in one confirmed write.
 */
export function BatchMeasurementDefaults({
  data,
  warehouseId,
  onStateChange,
  onSaved,
}: {
  data: ManagedBatch;
  warehouseId: string;
  onStateChange: (state: EditorState) => void;
  onSaved: () => void;
}) {
  const { t: fg } = useFGText();
  const t = useTranslations("FinishedGoods.batchMeasure");
  const canManage = useCanManage();
  const [revision, setRevision] = useState(data.batch.revision);
  const [selected, setSelected] = useState<string[]>([]);
  const [size, setSize] = useState<PackingRow>(newPackingRow);
  const [confirmed, setConfirmed] = useState(false);
  const [withWeight, setWithWeight] = useState(false);
  const [weight, setWeight] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const op = useOperation(`batch-measure:${warehouseId}:${data.batch._id}`);
  const reviewStep = useWorkflowStep(
    "batchMeasureReview",
    // The containing BatchManager guard owns this workflow scope.
    `batch-repack:${warehouseId}:${data.batch._id}`,
    receipt === null || op.busy,
    undefined,
    { blocked: op.busy, priority: 200 },
  );
  const save = useMutation(batchManagementRefs.applyMeasurementDefault);
  const dirty =
    receipt === null &&
    (selected.length > 0 ||
      confirmed ||
      withWeight ||
      !!(size.length || size.width || size.height));
  useLayoutEffect(() => {
    onStateChange({ dirty, busy: op.busy });
  }, [dirty, op.busy, onStateChange]);

  const candidates = data.units.filter(needsDimensions);
  const others = data.units.filter((unit) => !needsDimensions(unit));
  const stale = data.batch.revision !== revision;
  const chosen = candidates.filter((unit) => selected.includes(unit._id));
  const dims = {
    lengthMm: millimetres(size.length),
    widthMm: millimetres(size.width),
    heightMm: millimetres(size.height),
  };
  const weightKg = Number(weight);
  const weightValid =
    !withWeight ||
    (weight.trim() !== "" &&
      Number.isFinite(weightKg) &&
      weightKg > 0 &&
      weightKg <= 1_000_000);
  const ready =
    canManage &&
    !stale &&
    chosen.length > 0 &&
    confirmed &&
    weightValid &&
    Object.values(dims).every(validDimension);
  const sizeText = `${mmText(dims.lengthMm)} × ${mmText(dims.widthMm)} × ${mmText(dims.heightMm)}`;
  const codeOf = (id: string) =>
    data.units.find((unit) => unit._id === id)?.code ?? id.slice(-6);
  const edit = (apply: () => void) => {
    if (reviewStep.active) reviewStep.back();
    apply();
  };
  const reset = () => {
    setReceipt(null);
    setSelected([]);
    setSize(newPackingRow());
    setConfirmed(false);
    setWithWeight(false);
    setWeight("");
    setRevision(data.batch.revision);
    op.clearRequests();
  };

  async function commit() {
    if (!ready) return;
    const args = {
      warehouseId,
      batchId: data.batch._id,
      expectedRevision: revision,
      unitIds: chosen.map((unit) => unit._id),
      ...dims,
      ...(withWeight ? { weightKg } : {}),
      dimensionsChecked: true,
    };
    await op.run(
      async () =>
        requireWritten(
          await save({
            ...args,
            requestId: op.request(JSON.stringify(args), "durable"),
          }),
        ) as unknown as Receipt,
      (result) => {
        onSaved();
        op.complete(() =>
          reviewStep.complete(() => {
            setReceipt({ applied: result.applied, skipped: result.skipped });
            op.clearRequests();
          }),
        );
      },
    );
  }

  const remaining = (
    <p className="text-sm font-medium" role="status">
      {t("remaining", { count: candidates.length })}
    </p>
  );
  if (receipt)
    return (
      <div className="space-y-3 py-4">
        <p className="font-semibold text-success">
          {t("applied", { count: receipt.applied.length })}
        </p>
        <p className="text-sm">{receipt.applied.map(codeOf).join(", ")}</p>
        {receipt.skipped.length > 0 && (
          <div className="text-sm">
            <p className="font-medium">
              {t("skipped", { count: receipt.skipped.length })}
            </p>
            <ul className="mt-1 list-disc pl-5">
              {receipt.skipped.map((item) => (
                <li key={item.unitId}>
                  {codeOf(item.unitId)} · {t(`reason-${reasonOf(item.reason)}`)}
                </li>
              ))}
            </ul>
          </div>
        )}
        {remaining}
        {candidates.length > 0 && (
          <Button variant="outline" onClick={reset}>
            {t("apply-another")}
          </Button>
        )}
      </div>
    );
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{t("intro")}</p>
      {remaining}
      {stale && (
        <ErrorNotice
          message={fg(
            "copy.this-batch-or-its-storage-state-changed-close-and-reopen-to-load-current",
          )}
        />
      )}
      {candidates.length === 0 ? (
        <p className="py-4 text-center text-muted">{t("none-eligible")}</p>
      ) : (
        <fieldset
          disabled={stale || op.busy || !canManage}
          className="min-w-0 space-y-4"
        >
          <legend className="text-sm font-semibold">
            {t("units-to-measure")}
          </legend>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() =>
                edit(() => setSelected(candidates.map((unit) => unit._id)))
              }
            >
              {t("select-all", { count: candidates.length })}
            </Button>
            <Button variant="ghost" onClick={() => edit(() => setSelected([]))}>
              {t("clear-selection")}
            </Button>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2">
            {candidates.map((unit) => (
              <li key={unit._id}>
                <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={selected.includes(unit._id)}
                    onChange={(event) => {
                      const on = event.target.checked;
                      edit(() =>
                        setSelected((old) =>
                          on
                            ? [...old, unit._id]
                            : old.filter((id) => id !== unit._id),
                        ),
                      );
                    }}
                  />
                  <span>
                    <span className="font-medium">
                      {unit.code} · {unit.quantity} {data.product.unit}
                    </span>
                    <span className="block text-xs text-muted">
                      {unit.status === "AWAITING_MEASUREMENT"
                        ? t("status-legacy")
                        : unit.lengthMm || unit.widthMm || unit.heightMm
                          ? t("status-partial")
                          : t("status-label-only")}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <PackingDimensionFields
              row={size}
              required
              label={(field) =>
                field === "length"
                  ? fg("copy.length-m")
                  : field === "width"
                    ? fg("copy.width-m")
                    : fg("copy.height-m")
              }
              onChange={(changes) =>
                edit(() => setSize((old) => ({ ...old, ...changes })))
              }
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={withWeight}
              onChange={(event) => {
                const on = event.target.checked;
                edit(() => setWithWeight(on));
              }}
            />
            {t("set-weight")}
          </label>
          {withWeight ? (
            <div className="max-w-48">
              <Field
                label={t("weight-kg")}
                type="number"
                min={0.001}
                step="any"
                required
                value={weight}
                onChange={(value) => edit(() => setWeight(value))}
              />
            </div>
          ) : (
            <p className="text-xs text-muted">{t("weight-kept")}</p>
          )}
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => {
                const on = event.target.checked;
                edit(() => setConfirmed(on));
              }}
            />
            {t("same-size-confirm")}
          </label>
          <p className="text-xs text-muted">{t("override-hint")}</p>
        </fieldset>
      )}
      {others.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">
            {t("not-changed")} · {others.length}
          </summary>
          <ul className="mt-2 list-disc pl-5">
            {others.map((unit) => (
              <li key={unit._id}>
                {unit.code} ·{" "}
                {t(
                  `reason-${reasonOf(
                    unit.lockReason ??
                      (measured(unit) ? "ALREADY_MEASURED" : null),
                  )}`,
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {candidates.length > 0 && (
        <div className="flex justify-end border-t border-border pt-4">
          <Button
            disabled={!ready || op.busy}
            onClick={() => reviewStep.enter()}
          >
            {t("review")}
          </Button>
        </div>
      )}
      {reviewStep.active && (
        <div
          role="region"
          aria-label={t("confirm-region")}
          className="space-y-3 rounded-xl border border-border-strong bg-selected p-4"
        >
          <p>
            {t("confirm-summary", { size: sizeText, count: chosen.length })}
          </p>
          <p className="text-sm text-muted">
            {t("confirm-units", {
              codes: chosen.map((unit) => unit.code).join(", "),
            })}
          </p>
          <p className="text-sm text-muted">
            {withWeight ? `${t("weight-kg")}: ${weightKg}` : t("weight-kept")}
          </p>
          <Button disabled={!ready || op.busy} onClick={() => void commit()}>
            {op.busy
              ? fg("copy.saving")
              : t("confirm", { count: chosen.length })}
          </Button>
        </div>
      )}
      <ErrorNotice message={op.error} />
    </div>
  );
}
