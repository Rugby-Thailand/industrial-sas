"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useMutation } from "convex/react";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { drafts } from "@/lib/browser/storage";
import { requireWritten } from "@/lib/convex/mutationOutcome";
import { resolveWriteError } from "@/lib/resolveWriteError";
import {
  batchManagementRefs,
  type ManagedBatch,
} from "@/lib/convex/batchManagementApi";
import {
  measured,
  validDimension,
} from "../../../convex/model/finishedGoods/placement";
import { reviewExpired } from "../../../convex/model/finishedGoods/measurementReview";
import { PackingDimensionFields } from "./PackingDimensionFields";
import {
  millimetres,
  newPackingRow,
  textNumber,
  type PackingRow,
} from "./packingRows";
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
  override: boolean;
};
type Size = {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  weightKg?: number;
};
type DefaultArgs = Size & {
  warehouseId: string;
  batchId: string;
  expectedRevision: number;
  unitIds: string[];
  expectedUnitVersions: { unitId: string; updatedAt: number }[];
  dimensionsChecked: true;
  reviewedAt: number;
};
type OverrideArgs = Size & {
  warehouseId: string;
  batchId: string;
  expectedRevision: number;
  unitId: string;
  expectedUnitVersion: number;
  dimensionsChecked: true;
  reviewedAt: number;
  contractVersion: 1;
};
/** The exact confirmed command. Once sent, only this snapshot may be replayed. */
type Frozen = {
  v: 1;
  actor: string;
  orgId: string;
  labels: Record<string, string>;
  key: string;
  requestId?: string;
  /** The server definitively refused it; only the review entry remains. */
  answered?: true;
} & (
  | { kind: "default"; args: DefaultArgs }
  | { kind: "override"; args: OverrideArgs }
);
const REASONS = [
  "ALREADY_MEASURED",
  "RESERVED",
  "STORED",
  "MOVING",
  "SUPPORTING",
  "NOT_CURRENT",
  "CHANGED",
  "UNAVAILABLE",
] as const;
type Reason = (typeof REASONS)[number];
const reasonOf = (code: string | null | undefined): Reason =>
  REASONS.find((reason) => reason === code) ?? "UNAVAILABLE";
const STALE_CODES = new Set(["STALE_REVISION", "UNIT_CHANGED"]);
const ID = /^[0-9a-f-]{36}$/;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 64;

function skippedFrom(reason: unknown): Skip[] {
  try {
    const parsed: unknown = JSON.parse(String(reason));
    return Array.isArray(parsed)
      ? parsed.flatMap((item: unknown) =>
          isRecord(item) && isId(item.unitId)
            ? [{ unitId: item.unitId, reason: String(item.reason ?? "") }]
            : [],
        )
      : [];
  } catch {
    return [];
  }
}

/** A stored pin is used only when every identity and value checks out. */
function decodePin(
  value: unknown,
  expected: {
    actor: string;
    orgId: string;
    warehouseId: string;
    batchId: string;
  },
): Frozen | null {
  if (!isRecord(value) || value.v !== 1) return null;
  const args = value.args;
  if (
    value.actor !== expected.actor ||
    value.orgId !== expected.orgId ||
    typeof value.requestId !== "string" ||
    !ID.test(value.requestId) ||
    typeof value.key !== "string" ||
    !isRecord(value.labels) ||
    !Object.values(value.labels).every((code) => typeof code === "string") ||
    !isRecord(args) ||
    args.warehouseId !== expected.warehouseId ||
    args.batchId !== expected.batchId ||
    !Number.isSafeInteger(args.expectedRevision) ||
    args.dimensionsChecked !== true ||
    !Number.isSafeInteger(args.reviewedAt) ||
    ![args.lengthMm, args.widthMm, args.heightMm].every(validDimension) ||
    (args.weightKg !== undefined &&
      !(
        typeof args.weightKg === "number" &&
        args.weightKg > 0 &&
        args.weightKg <= 1_000_000
      ))
  )
    return null;
  if (value.kind === "default") {
    const ids = args.unitIds;
    const versions = args.expectedUnitVersions;
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 50 ||
      !ids.every(isId) ||
      !Array.isArray(versions) ||
      versions.length !== ids.length ||
      !versions.every(
        (item: unknown, index) =>
          isRecord(item) &&
          item.unitId === ids[index] &&
          Number.isFinite(item.updatedAt),
      )
    )
      return null;
  } else if (
    value.kind !== "override" ||
    !isId(args.unitId) ||
    !Number.isFinite(args.expectedUnitVersion) ||
    args.contractVersion !== 1
  )
    return null;
  // The replayed request must be exactly the stored, verified arguments.
  if (value.key !== JSON.stringify(args)) return null;
  return value as unknown as Frozen;
}

/** Same-tab notice; the browser's storage event covers other tabs. */
const PINS_CHANGED = "fg-batch-measure-pins";
const announcePins = (prefix: string) =>
  window.dispatchEvent(new CustomEvent(PINS_CHANGED, { detail: prefix }));
/** A recovery copy past the server's replay window can only be discarded. */
const expiredPin = (pin: Frozen) =>
  reviewExpired(pin.args.reviewedAt, Date.now());

/** Still-unmeasured units this command can change; held or measured units cannot. */
export function needsDimensions(unit: Unit) {
  return (
    unit.editable &&
    !measured(unit) &&
    (unit.status === "AWAITING_PLACEMENT" ||
      unit.status === "AWAITING_MEASUREMENT")
  );
}
/** A measured unit with no hold: its size can be corrected in place. */
const correctable = (unit: Unit) =>
  unit.editable &&
  measured(unit) &&
  (unit.status === "AWAITING_PLACEMENT" ||
    unit.status === "AWAITING_MEASUREMENT");
const currentReason = (unit: Unit) =>
  reasonOf(unit.lockReason ?? (measured(unit) ? "ALREADY_MEASURED" : null));
const sizeText = (size: Size) =>
  `${mmText(size.lengthMm)} × ${mmText(size.widthMm)} × ${mmText(size.heightMm)}`;

/** The batch's known size: the latest inherited default, else the most common measured size. */
function suggestion(units: readonly Unit[]) {
  const sized = units.filter(measured);
  const inherited = sized
    .filter((unit) => unit.measurementBatchRevision !== undefined)
    .sort(
      (a, b) =>
        (b.measurementBatchRevision ?? 0) - (a.measurementBatchRevision ?? 0),
    )[0];
  if (inherited) return inherited;
  const counts = new Map<string, { unit: Unit; count: number }>();
  for (const unit of sized) {
    const key = `${unit.lengthMm}x${unit.widthMm}x${unit.heightMm}`;
    const entry = counts.get(key);
    if (entry) entry.count++;
    else counts.set(key, { unit, count: 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.unit;
}

/**
 * Batch-level same-size measurement (UX-148): one verified L/W/H is applied in
 * place to the selected still-unmeasured units in one confirmed write, or one
 * measured unit is corrected in place.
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
  const writeError = useTranslations("WriteError");
  const canManage = useCanManage();
  const actor = useDraftKey("batch-measure");
  const orgId = useWorkspace().organization?.id ?? null;
  const batchId = data.batch._id;
  // One immutable key per request: tabs never overwrite or clear each
  // other's pending requests for the same batch.
  const pinPrefix =
    actor && orgId
      ? `fg-batch-measure-pin:${actor}:${orgId}:${warehouseId}:${batchId}:`
      : null;
  const [revision, setRevision] = useState(data.batch.revision);
  const [selected, setSelected] = useState<string[]>([]);
  /** Labels as the operator saw them, kept when a unit later disappears. */
  const [selectedLabels, setSelectedLabels] = useState<Record<string, string>>(
    {},
  );
  const [target, setTarget] = useState<string | null>(null);
  const [size, setSize] = useState<PackingRow>(newPackingRow);
  const [confirmed, setConfirmed] = useState(false);
  const [withWeight, setWithWeight] = useState(false);
  const [weight, setWeight] = useState("");
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  const [frozen, setFrozen] = useState<Frozen | null>(null);
  /** Sent requests on this batch whose answer is unknown, from any tab. */
  const [pendings, setPendings] = useState<Frozen[]>([]);
  const [reviewOpened, setReviewOpened] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const readPendings = (): Frozen[] =>
    pinPrefix && actor && orgId
      ? drafts.keys(pinPrefix).flatMap((key) => {
          const pin = drafts.read(
            key,
            (value) => decodePin(value, { actor, orgId, warehouseId, batchId }),
            null,
          );
          return pin && key === pinPrefix + pin.requestId ? [pin] : [];
        })
      : [];
  // Recover sent requests after refresh or remount, for this account only.
  // A different live actor or organization starts from a clean form; the
  // other account's verified recovery copies stay untouched on disk.
  const scopeId = pinPrefix ?? "signed-out";
  if (restoredFor !== scopeId) {
    if (restoredFor !== null) {
      setRevision(data.batch.revision);
      setSelected([]);
      setSelectedLabels({});
      setTarget(null);
      setSize(newPackingRow());
      setConfirmed(false);
      setWithWeight(false);
      setWeight("");
      setFrozen(null);
      setReviewOpened(false);
      setOutcome(null);
      setRefusal(null);
      setStorageFailed(false);
    }
    setRestoredFor(scopeId);
    setPendings(readPendings());
  }
  // Other tabs (storage event) and other views in this tab (custom event)
  // add or clear pins; re-read only this exact scope.
  const latestRead = useRef(readPendings);
  useLayoutEffect(() => {
    latestRead.current = readPendings;
  });
  useEffect(() => {
    if (!pinPrefix) return;
    const refresh = () => setPendings(latestRead.current());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith(pinPrefix)) refresh();
    };
    const onLocal = (event: Event) => {
      if ((event as CustomEvent<string>).detail === pinPrefix) refresh();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(PINS_CHANGED, onLocal);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(PINS_CHANGED, onLocal);
    };
  }, [pinPrefix]);
  const op = useOperation(`batch-measure:${warehouseId}:${batchId}`);
  // The containing BatchManager guards own this workflow scope.
  const workflowScope = `batch-repack:${warehouseId}:${batchId}`;
  // A snapshot pinned by another account or organization is never shown or replayed.
  const pinned =
    frozen && frozen.actor === actor && frozen.orgId === orgId ? frozen : null;
  const sent = !!pinned?.requestId && !pinned.answered;
  // A request with an unknown answer blocks new commands on this batch.
  const uncertain = sent || pendings.length > 0;
  const reviewStep = useWorkflowStep(
    "batchMeasureReview",
    workflowScope,
    op.busy || (outcome === null && pinned !== null && reviewOpened && visible),
    // Dismissing an unsent or answered review unfreezes it; an uncertain
    // sent request stays pinned.
    () => {
      setReviewOpened(false);
      setFrozen((old) => (old?.requestId && !old.answered ? old : null));
    },
    { blocked: op.busy, priority: 200 },
  );
  const applyDefault = useMutation(batchManagementRefs.applyMeasurementDefault);
  const applyOverride = useMutation(
    batchManagementRefs.overrideUnitMeasurement,
  );
  const dirty =
    outcome === null &&
    (pinned !== null ||
      selected.length > 0 ||
      target !== null ||
      confirmed ||
      withWeight ||
      !!(size.length || size.width || size.height));
  useLayoutEffect(() => {
    onStateChange({ dirty, busy: op.busy, reviewing: reviewStep.active });
  }, [dirty, op.busy, reviewStep.active, onStateChange]);

  const unitOf = (id: string) => data.units.find((unit) => unit._id === id);
  const candidates = data.units.filter(needsDimensions);
  const targetUnit = target ? unitOf(target) : undefined;
  const missing = selected.filter((id) => !unitOf(id));
  // Selected units that became ineligible stay visible and selected; the
  // server evaluates the exact reviewed set and reports why it was skipped.
  const listed = target
    ? targetUnit
      ? [targetUnit]
      : []
    : data.units.filter(
        (unit) => needsDimensions(unit) || selected.includes(unit._id),
      );
  const others = target
    ? []
    : data.units.filter((unit) => !listed.includes(unit));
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
  const chosen = target ? (targetUnit ? [target] : []) : selected;
  const ready =
    canManage &&
    !!actor &&
    !!orgId &&
    !stale &&
    !uncertain &&
    chosen.length > 0 &&
    missing.length === 0 &&
    (!target || (!!targetUnit && correctable(targetUnit))) &&
    confirmed &&
    weightValid &&
    Object.values(dims).every(validDimension);
  const known = target ? undefined : suggestion(data.units);
  const label = (id: string, labels: Record<string, string> = {}) =>
    labels[id] ?? selectedLabels[id] ?? unitOf(id)?.code ?? id.slice(-6);
  /** Any change to what is confirmed requires confirming it again. */
  const edit = (apply: () => void) => {
    if (uncertain) return;
    if (reviewStep.active) reviewStep.back();
    setConfirmed(false);
    setRefusal(null);
    apply();
  };
  const select = (unit: Unit, on: boolean) =>
    edit(() => {
      setSelected((old) =>
        on ? [...old, unit._id] : old.filter((id) => id !== unit._id),
      );
      if (on) setSelectedLabels((old) => ({ ...old, [unit._id]: unit.code }));
    });
  /** Clear one answered or discarded request, comparing before removing. */
  const forgetPin = (pin: Frozen) => {
    op.clearRequests(pin.key);
    if (pinPrefix && pin.requestId) {
      const key = pinPrefix + pin.requestId;
      const owned = drafts.read(
        key,
        (value) => isRecord(value) && value.requestId === pin.requestId,
        false,
      );
      if (owned && drafts.remove(key)) announcePins(pinPrefix);
    }
    setPendings((old) => old.filter((p) => p.requestId !== pin.requestId));
    setFrozen((old) => (old?.requestId === pin.requestId ? null : old));
  };
  const reset = () => {
    setOutcome(null);
    setFrozen(null);
    setRefusal(null);
    setTarget(null);
    setSelected([]);
    setSelectedLabels({});
    setSize(newPackingRow());
    setConfirmed(false);
    setWithWeight(false);
    setWeight("");
    setRevision(data.batch.revision);
    op.clearRequests();
  };
  const loadCurrent = () =>
    edit(() => {
      setRevision(data.batch.revision);
      setStorageFailed(false);
    });
  const startCorrection = (unit: Unit) =>
    edit(() => {
      setTarget(unit._id);
      setSelected([]);
      setSelectedLabels({ [unit._id]: unit.code });
      setSize({
        ...newPackingRow(),
        length: textNumber(unit.lengthMm, 1000),
        width: textNumber(unit.widthMm, 1000),
        height: textNumber(unit.heightMm, 1000),
      });
    });
  const review = () => {
    if (!ready || !actor || !orgId) return;
    const weightPart = withWeight ? { weightKg } : {};
    const base = {
      warehouseId,
      batchId,
      expectedRevision: revision,
      ...dims,
      ...weightPart,
      dimensionsChecked: true as const,
      reviewedAt: Date.now(),
    };
    const labels = Object.fromEntries(chosen.map((id) => [id, label(id)]));
    const version = (id: string) => unitOf(id)!.updatedAt;
    const next: Frozen =
      target && targetUnit
        ? (() => {
            const args: OverrideArgs = {
              ...base,
              unitId: target,
              expectedUnitVersion: version(target),
              contractVersion: 1,
            };
            return {
              v: 1,
              actor,
              orgId,
              labels,
              kind: "override",
              args,
              key: JSON.stringify(args),
            };
          })()
        : (() => {
            const args: DefaultArgs = {
              ...base,
              unitIds: chosen,
              expectedUnitVersions: chosen.map((id) => ({
                unitId: id,
                updatedAt: version(id),
              })),
            };
            return {
              v: 1,
              actor,
              orgId,
              labels,
              kind: "default",
              args,
              key: JSON.stringify(args),
            };
          })();
    setFrozen(next);
    setReviewOpened(true);
    reviewStep.enter();
  };
  const reviewPending = (pin: Frozen) => {
    setFrozen(pin);
    setReviewOpened(true);
    reviewStep.enter();
  };

  async function commit() {
    // An expired copy may have outlived its receipt: never send it again.
    if (!pinned || !canManage || !pinPrefix || expiredPin(pinned)) return;
    // Pin the full request and its identity before transport: a lost
    // response, refresh or remount can then only replay this exact request.
    const requestId = pinned.requestId ?? op.request(pinned.key, "durable");
    const snapshot: Frozen = { ...pinned, requestId };
    if (!drafts.write(pinPrefix + requestId, snapshot)) {
      setStorageFailed(true);
      if (!pinned.requestId) op.clearRequests(pinned.key);
      return;
    }
    setStorageFailed(false);
    if (!pinned.requestId) {
      announcePins(pinPrefix);
      setFrozen(snapshot);
      setPendings((old) =>
        old.some((pin) => pin.requestId === requestId)
          ? old
          : [...old, snapshot],
      );
    }
    await op.run(
      async () => {
        const result =
          snapshot.kind === "override"
            ? await applyOverride({ ...snapshot.args, requestId })
            : await applyDefault({ ...snapshot.args, requestId });
        const error =
          result?.ok && result.value && !result.value.written
            ? result.value.error
            : null;
        // A definitive refusal wrote nothing; it is answered, not uncertain.
        if (error && error.code === "NO_ELIGIBLE_UNITS")
          return {
            kind: "outcome" as const,
            outcome: {
              changed: false,
              applied: [],
              skipped: skippedFrom(error.reason),
              labels: snapshot.labels,
              override: false,
            },
          };
        if (error)
          return { kind: "refused" as const, code: String(error.code) };
        const value = requireWritten(result) as unknown as {
          applied: string[];
          skipped: Skip[];
        };
        return {
          kind: "outcome" as const,
          outcome: {
            changed: true,
            applied: value.applied,
            skipped: value.skipped,
            labels: snapshot.labels,
            override: snapshot.kind === "override",
          },
        };
      },
      (result) => {
        if (result.kind === "refused") {
          // Answered, not uncertain: this request can never be retried. The
          // draft stays unsaved and guarded; same-workflow Back consumes review.
          forgetPin(snapshot);
          setFrozen({ ...snapshot, answered: true });
          setRefusal(result.code);
          return;
        }
        onSaved();
        op.complete(() =>
          reviewStep.complete(() => {
            forgetPin(snapshot);
            setReviewOpened(false);
            setOutcome(result.outcome);
          }),
        );
      },
    );
  }

  // Consume an answered review once the write settles; the step's
  // predecessor callback then clears the answered pin.
  const closeAnswered =
    reviewStep.active && !!pinned?.answered && !op.busy ? pinned.key : null;
  const latestBack = useRef(reviewStep.back);
  useLayoutEffect(() => {
    latestBack.current = reviewStep.back;
  });
  useEffect(() => {
    if (!closeAnswered) return;
    // Wait one task so the guard has seen the settled write before Back.
    const timer = setTimeout(() => latestBack.current(), 0);
    return () => clearTimeout(timer);
  }, [closeAnswered]);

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
          {!outcome.changed
            ? t("none-applied")
            : outcome.override
              ? t("corrected", {
                  code: label(outcome.applied[0] ?? "", outcome.labels),
                })
              : t("applied", { count: outcome.applied.length })}
        </p>
        {outcome.changed && !outcome.override && (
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
        <Button variant="outline" onClick={reset}>
          {t("apply-another")}
        </Button>
      </div>
    );
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{t("intro")}</p>
      {remaining}
      {refusal && (
        <div className="space-y-2" role="alert">
          <p className="font-medium">{t("refused-title")}</p>
          <p className="text-sm">
            {STALE_CODES.has(refusal)
              ? t("refused-stale")
              : resolveWriteError(refusal, writeError)}
          </p>
          {STALE_CODES.has(refusal) && (
            <Button variant="outline" onClick={loadCurrent}>
              {t("load-current")}
            </Button>
          )}
        </div>
      )}
      {stale && !sent && !refusal && (
        <div className="space-y-2">
          <ErrorNotice
            message={fg(
              "copy.this-batch-or-its-storage-state-changed-close-and-reopen-to-load-current",
            )}
          />
          <Button variant="outline" onClick={loadCurrent}>
            {t("use-current")}
          </Button>
        </div>
      )}
      {storageFailed && <ErrorNotice message={t("storage-unavailable")} />}
      {pendings.length > 0 && !reviewStep.active && (
        <div
          role="region"
          aria-label={t("pending-title")}
          className="space-y-3 rounded-xl border border-border-strong p-4"
        >
          <p className="font-medium">{t("pending-title")}</p>
          <p className="text-sm text-muted">{t("pending-body")}</p>
          <ul className="space-y-2">
            {pendings.map((pin) => {
              const codes = (
                pin.kind === "override" ? [pin.args.unitId] : pin.args.unitIds
              )
                .map((id) => label(id, pin.labels))
                .join(", ");
              return (
                <li
                  key={pin.requestId}
                  className="flex flex-wrap items-center gap-2 text-sm"
                >
                  <span>
                    {codes} · {sizeText(pin.args)}
                  </span>
                  {expiredPin(pin) ? (
                    <span className="text-danger">{t("pending-expired")}</span>
                  ) : (
                    <Button
                      disabled={op.busy}
                      aria-label={`${t("review-pending")} · ${codes}`}
                      onClick={() => reviewPending(pin)}
                    >
                      {t("review-pending")}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    disabled={op.busy}
                    aria-label={`${t("discard-pending")} · ${codes}`}
                    onClick={() => forgetPin(pin)}
                  >
                    {t("discard-pending")}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {listed.length === 0 && missing.length === 0 ? (
        <p className="py-4 text-center text-muted">{t("none-eligible")}</p>
      ) : (
        <fieldset
          disabled={(stale && !sent) || uncertain || op.busy || !canManage}
          className="min-w-0 space-y-4"
        >
          <legend className="text-sm font-semibold">
            {target
              ? t("correcting", { code: label(target) })
              : t("units-to-measure")}
          </legend>
          {target ? (
            <Button variant="ghost" onClick={() => edit(reset)}>
              {t("cancel-correction")}
            </Button>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  edit(() => {
                    setSelected(candidates.map((unit) => unit._id));
                    setSelectedLabels(
                      Object.fromEntries(
                        candidates.map((unit) => [unit._id, unit.code]),
                      ),
                    );
                  })
                }
              >
                {t("select-all", { count: candidates.length })}
              </Button>
              <Button
                variant="ghost"
                onClick={() => edit(() => setSelected([]))}
              >
                {t("clear-selection")}
              </Button>
            </div>
          )}
          <ul className="grid gap-2 sm:grid-cols-2">
            {listed.map((unit) => (
              <li key={unit._id}>
                <label
                  className={`flex items-start gap-2 rounded-lg border border-border p-3 text-sm ${unit._id === focusUnitId ? "bg-accent-surface" : ""}`}
                >
                  {!target && (
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={selected.includes(unit._id)}
                      onChange={(event) => select(unit, event.target.checked)}
                    />
                  )}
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
                      {target
                        ? sizeText(unit as Unit & Size)
                        : !needsDimensions(unit)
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
            {missing.map((id) => (
              <li key={id}>
                <label className="flex items-start gap-2 rounded-lg border border-danger p-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked
                    onChange={() =>
                      edit(() =>
                        setSelected((old) => old.filter((item) => item !== id)),
                      )
                    }
                  />
                  <span>
                    <span className="font-medium">{label(id)}</span>
                    <span className="block text-xs text-danger">
                      {t("missing-selected")}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {known && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>
                {t("suggested", {
                  code: known.code,
                  size: sizeText(known as Unit & Size),
                })}
              </span>
              <Button
                variant="outline"
                onClick={() =>
                  edit(() =>
                    setSize({
                      ...newPackingRow(),
                      length: textNumber(known.lengthMm, 1000),
                      width: textNumber(known.widthMm, 1000),
                      height: textNumber(known.heightMm, 1000),
                    }),
                  )
                }
              >
                {t("use-suggested")}
              </Button>
            </div>
          )}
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
          {!target && (
            <p className="text-xs text-muted">{t("override-hint")}</p>
          )}
        </fieldset>
      )}
      {others.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">
            {t("not-changed")} · {others.length}
          </summary>
          <ul className="mt-2 space-y-1 pl-5">
            {others.map((unit) => (
              <li key={unit._id} className="flex flex-wrap items-center gap-2">
                <span>
                  {unit.code}
                  {unit._id === focusUnitId
                    ? ` (${t("opened-unit")})`
                    : ""} · {t(`reason-${currentReason(unit)}`)}
                </span>
                {canManage && !uncertain && correctable(unit) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${t("correct-size")} · ${unit.code}`}
                    onClick={() => startCorrection(unit)}
                  >
                    {t("correct-size")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {(listed.length > 0 || missing.length > 0) && !uncertain && (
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
          {pinned.kind === "override" ? (
            <p>
              {t("confirm-correction", {
                code: label(pinned.args.unitId, pinned.labels),
                size: sizeText(pinned.args),
              })}
            </p>
          ) : (
            <>
              <p>
                {t("confirm-summary", {
                  size: sizeText(pinned.args),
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
            </>
          )}
          <p className="text-sm text-muted">
            {pinned.args.weightKg === undefined
              ? t("weight-kept")
              : `${t("weight-kg")}: ${pinned.args.weightKg}`}
          </p>
          <Button
            disabled={op.busy || !canManage || expiredPin(pinned)}
            onClick={() => void commit()}
          >
            {op.busy
              ? fg("copy.saving")
              : sent
                ? t("retry")
                : pinned.kind === "override"
                  ? t("apply-correction", {
                      code: label(pinned.args.unitId, pinned.labels),
                    })
                  : t("confirm", { count: pinned.args.unitIds.length })}
          </Button>
        </div>
      )}
      <ErrorNotice message={op.error} />
    </div>
  );
}
