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
  useDraftKey,
  useFGText,
  useOperation,
} from "./shared";

type Unit = ManagedBatch["units"][number];
type EditorState = { dirty: boolean; busy: boolean; reviewing: boolean };
type Skip = { unitId: string; reason: string };
type Outcome = {
  changed: boolean;
  applied: string[];
  skipped: Skip[];
  labels: Record<string, string>;
};
/** The exact confirmed command. Once sent, only this snapshot may be replayed. */
type Frozen = {
  actor: string | null;
  key: string;
  args: {
    warehouseId: string;
    batchId: string;
    expectedRevision: number;
    unitIds: string[];
    lengthMm: number;
    widthMm: number;
    heightMm: number;
    weightKg?: number;
    dimensionsChecked: true;
  };
  labels: Record<string, string>;
  requestId?: string;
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
function skippedFrom(reason: unknown): Skip[] {
  try {
    const parsed: unknown = JSON.parse(String(reason));
    return Array.isArray(parsed)
      ? parsed.flatMap((item: unknown) =>
          item &&
          typeof item === "object" &&
          "unitId" in item &&
          typeof item.unitId === "string"
            ? [
                {
                  unitId: item.unitId,
                  reason: "reason" in item ? String(item.reason) : "",
                },
              ]
            : [],
        )
      : [];
  } catch {
    return [];
  }
}

/** Still-unmeasured units this command can change; held or measured units cannot. */
export function needsDimensions(unit: Unit) {
  return (
    unit.editable &&
    !measured(unit) &&
    (unit.status === "AWAITING_PLACEMENT" ||
      unit.status === "AWAITING_MEASUREMENT")
  );
}
const currentReason = (unit: Unit) =>
  reasonOf(unit.lockReason ?? (measured(unit) ? "ALREADY_MEASURED" : null));

/**
 * Batch-level same-size measurement (UX-148): one verified L/W/H is applied in
 * place to the selected still-unmeasured units in one confirmed write.
 */
export function BatchMeasurementDefaults({
  data,
  warehouseId,
  focusUnitId,
  visible,
  onStateChange,
  onSaved,
}: {
  data: ManagedBatch;
  warehouseId: string;
  focusUnitId?: string | undefined;
  /** This form's tab is shown; a hidden or empty review is never available. */
  visible: boolean;
  onStateChange: (state: EditorState) => void;
  onSaved: () => void;
}) {
  const { t: fg } = useFGText();
  const t = useTranslations("FinishedGoods.batchMeasure");
  const canManage = useCanManage();
  const actor = useDraftKey("batch-measure");
  const [revision, setRevision] = useState(data.batch.revision);
  const [selected, setSelected] = useState<string[]>([]);
  const [size, setSize] = useState<PackingRow>(newPackingRow);
  const [confirmed, setConfirmed] = useState(false);
  const [withWeight, setWithWeight] = useState(false);
  const [weight, setWeight] = useState("");
  const [frozen, setFrozen] = useState<Frozen | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const op = useOperation(`batch-measure:${warehouseId}:${data.batch._id}`);
  // The containing BatchManager guards own this workflow scope.
  const workflowScope = `batch-repack:${warehouseId}:${data.batch._id}`;
  const reviewStep = useWorkflowStep(
    "batchMeasureReview",
    workflowScope,
    op.busy || (outcome === null && frozen !== null && visible),
    // Dismissing an unsent review unfreezes it; a sent request stays pinned.
    () => setFrozen((old) => (old?.requestId ? old : null)),
    { blocked: op.busy, priority: 200 },
  );
  // A snapshot pinned by another signed-in actor is never replayed.
  const pinned = frozen && frozen.actor === actor ? frozen : null;
  const sent = !!pinned?.requestId;
  const save = useMutation(batchManagementRefs.applyMeasurementDefault);
  const dirty =
    outcome === null &&
    (pinned !== null ||
      selected.length > 0 ||
      confirmed ||
      withWeight ||
      !!(size.length || size.width || size.height));
  useLayoutEffect(() => {
    onStateChange({ dirty, busy: op.busy, reviewing: reviewStep.active });
  }, [dirty, op.busy, reviewStep.active, onStateChange]);

  const candidates = data.units.filter(needsDimensions);
  // A selected unit that became ineligible stays visible and selected; the
  // server evaluates the exact reviewed set and reports why it was skipped.
  const listed = data.units.filter(
    (unit) => needsDimensions(unit) || selected.includes(unit._id),
  );
  const others = data.units.filter((unit) => !listed.includes(unit));
  const stale = data.batch.revision !== revision;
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
    !sent &&
    selected.length > 0 &&
    confirmed &&
    weightValid &&
    Object.values(dims).every(validDimension);
  const label = (id: string, labels: Record<string, string> = {}) =>
    labels[id] ??
    data.units.find((unit) => unit._id === id)?.code ??
    id.slice(-6);
  /** Any change to what is confirmed requires confirming it again. */
  const edit = (apply: () => void) => {
    if (sent) return;
    if (reviewStep.active) reviewStep.back();
    setConfirmed(false);
    apply();
  };
  const reset = () => {
    setOutcome(null);
    setFrozen(null);
    setSelected([]);
    setSize(newPackingRow());
    setConfirmed(false);
    setWithWeight(false);
    setWeight("");
    setRevision(data.batch.revision);
    op.clearRequests();
  };
  const review = () => {
    if (!ready) return;
    const unitIds = data.units
      .map((unit) => unit._id)
      .filter((id) => selected.includes(id));
    const args: Frozen["args"] = {
      warehouseId,
      batchId: data.batch._id,
      expectedRevision: revision,
      unitIds,
      ...dims,
      ...(withWeight ? { weightKg } : {}),
      dimensionsChecked: true,
    };
    setFrozen({
      actor,
      key: JSON.stringify(args),
      args,
      labels: Object.fromEntries(unitIds.map((id) => [id, label(id)])),
    });
    reviewStep.enter();
  };

  async function commit() {
    if (!pinned || !canManage) return;
    // Pin the request identity before transport: a lost response replays it.
    const requestId = pinned.requestId ?? op.request(pinned.key, "durable");
    const snapshot = { ...pinned, requestId };
    if (!pinned.requestId) setFrozen(snapshot);
    await op.run(
      async (): Promise<Outcome> => {
        const result = await save({ ...snapshot.args, requestId });
        const refused = result?.ok && result.value && !result.value.written;
        if (refused && result.value.error?.code === "NO_ELIGIBLE_UNITS")
          return {
            changed: false,
            applied: [],
            skipped: skippedFrom(result.value.error.reason),
            labels: snapshot.labels,
          };
        const value = requireWritten(result) as unknown as Outcome;
        return {
          changed: true,
          applied: value.applied,
          skipped: value.skipped,
          labels: snapshot.labels,
        };
      },
      (result) => {
        onSaved();
        op.complete(() =>
          reviewStep.complete(() => {
            setOutcome(result);
            setFrozen(null);
            op.clearRequests();
          }),
        );
      },
    );
  }
  const discardPending = () => {
    if (!pinned || op.busy) return;
    op.clearRequests(pinned.key);
    setFrozen(null);
  };

  const remaining = (
    <p className="text-sm font-medium" role="status">
      {t("remaining", { count: candidates.length })}
    </p>
  );
  if (outcome)
    return (
      <div className="space-y-3 py-4">
        <p
          className={`font-semibold ${outcome.changed ? "text-success" : "text-danger"}`}
        >
          {outcome.changed
            ? t("applied", { count: outcome.applied.length })
            : t("none-applied")}
        </p>
        {outcome.changed && (
          <p className="text-sm">
            {outcome.applied.map((id) => label(id, outcome.labels)).join(", ")}
          </p>
        )}
        {outcome.skipped.length > 0 && (
          <div className="text-sm">
            <p className="font-medium">
              {t("skipped", { count: outcome.skipped.length })}
            </p>
            <ul className="mt-1 list-disc pl-5">
              {outcome.skipped.map((item) => (
                <li key={item.unitId}>
                  {label(item.unitId, outcome.labels)} ·{" "}
                  {t(`reason-${reasonOf(item.reason)}`)}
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
      {stale && !sent && (
        <div className="space-y-2">
          <ErrorNotice
            message={fg(
              "copy.this-batch-or-its-storage-state-changed-close-and-reopen-to-load-current",
            )}
          />
          <Button
            variant="outline"
            onClick={() => edit(() => setRevision(data.batch.revision))}
          >
            {t("use-current")}
          </Button>
        </div>
      )}
      {sent && !reviewStep.active && (
        <div
          role="region"
          aria-label={t("pending-title")}
          className="space-y-2 rounded-xl border border-border-strong p-4"
        >
          <p className="font-medium">{t("pending-title")}</p>
          <p className="text-sm text-muted">{t("pending-body")}</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={op.busy} onClick={() => reviewStep.enter()}>
              {t("review-pending")}
            </Button>
            <Button variant="ghost" disabled={op.busy} onClick={discardPending}>
              {t("discard-pending")}
            </Button>
          </div>
        </div>
      )}
      {listed.length === 0 ? (
        <p className="py-4 text-center text-muted">{t("none-eligible")}</p>
      ) : (
        <fieldset
          disabled={(stale && !sent) || sent || op.busy || !canManage}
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
            {listed.map((unit) => (
              <li key={unit._id}>
                <label
                  className={`flex items-start gap-2 rounded-lg border border-border p-3 text-sm ${unit._id === focusUnitId ? "bg-accent-surface" : ""}`}
                >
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
                    {unit._id === focusUnitId && (
                      <span className="ml-2 text-xs text-link">
                        {t("opened-unit")}
                      </span>
                    )}
                    <span className="block text-xs text-muted">
                      {!needsDimensions(unit)
                        ? t(`reason-${currentReason(unit)}`)
                        : unit.status === "AWAITING_MEASUREMENT"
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
                if (reviewStep.active) reviewStep.back();
                setConfirmed(on);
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
                {unit.code}
                {unit._id === focusUnitId
                  ? ` (${t("opened-unit")})`
                  : ""} · {t(`reason-${currentReason(unit)}`)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {listed.length > 0 && !sent && (
        <div className="flex justify-end border-t border-border pt-4">
          <Button disabled={!ready || op.busy} onClick={review}>
            {t("review")}
          </Button>
        </div>
      )}
      {reviewStep.active && pinned && (
        <div
          role="region"
          aria-label={t("confirm-region")}
          className="space-y-3 rounded-xl border border-border-strong bg-selected p-4"
        >
          <p>
            {t("confirm-summary", {
              size: `${mmText(pinned.args.lengthMm)} × ${mmText(pinned.args.widthMm)} × ${mmText(pinned.args.heightMm)}`,
              count: pinned.args.unitIds.length,
            })}
          </p>
          <p className="text-sm text-muted">
            {t("confirm-units", {
              codes: pinned.args.unitIds
                .map((id) => label(id, pinned.labels))
                .join(", "),
            })}
          </p>
          <p className="text-sm text-muted">
            {pinned.args.weightKg === undefined
              ? t("weight-kept")
              : `${t("weight-kg")}: ${pinned.args.weightKg}`}
          </p>
          <Button
            disabled={op.busy || !canManage}
            onClick={() => void commit()}
          >
            {op.busy
              ? fg("copy.saving")
              : sent
                ? t("retry")
                : t("confirm", { count: pinned.args.unitIds.length })}
          </Button>
        </div>
      )}
      <ErrorNotice message={op.error} />
    </div>
  );
}
