"use client";

import { drafts } from "@/lib/browser/storage";
import { useDraftKey } from "@/hooks/useDraftKey";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { QueryGate } from "@/components/system/QueryGate";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { PageHeader } from "@/components/ui/PageHeader";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { PageContainer } from "@/components/ui/PageContainer";
import { Button } from "@/components/ui/button";
import { CheckboxField } from "@/components/ui/CheckboxControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Notice } from "@/components/ui/Notice";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CircleAlert,
  Minus,
  Plus,
  Trash2,
} from "lucide-react";
import { IconButton } from "@/components/ui/IconButton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Link } from "@/i18n/navigation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { FG_PATH, palletPath, batchPath } from "@/lib/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import { BarcodeCameraBox } from "./BarcodeCameraBox";
import {
  ErrorNotice,
  Field,
  useCanManage,
  useFGText,
  useOperation,
  ViewOnlyNotice,
  written,
  Loading,
} from "./shared";

type Context = { unitId?: string; batchId?: string };
type ResolvedUnit = Extract<
  RefValue<typeof fgRefs.resolvePackageCode>,
  { ok: true }
>["unit"];
type ResolvedLocation = Extract<
  RefValue<typeof fgRefs.resolveLocationCode>,
  { ok: true }
>["location"];
type Unit = ResolvedUnit & { fill: string };
type PendingRequest = { id: string; fingerprint: string };

/** Fullness is a visual estimate; the typed value stays exact. */
const FILL_STEP = 10;
/** A short buzz confirms a camera scan; a double buzz flags a rejected label. */
const ACCEPT_BUZZ = 40;
const REJECT_BUZZ = [40, 60, 40];
function buzz(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Vibration is best effort and unavailable on many devices.
  }
}

export function PackageScanScreen(context: Context) {
  const scope = useDraftKey("fg-package-assignment");
  if (!scope) return <Loading />;
  return (
    <QueryGate scope="WAREHOUSE">
      {(warehouseId) => (
        <PackageAssignment
          scope={scope}
          key={`${scope}:${warehouseId}:${context.unitId ?? ""}:${context.batchId ?? ""}`}
          warehouseId={warehouseId}
          {...context}
        />
      )}
    </QueryGate>
  );
}

export function PackageAssignment({
  warehouseId,
  scope,
  unitId,
  batchId,
}: Context & { warehouseId: string; scope: string }) {
  const { tr, t } = useFGText();
  const physicalDescriptionId = useId();
  const canManage = useCanManage();
  const convex = useConvex();
  const key = `${scope}:${warehouseId}:${unitId ?? ""}:${batchId ?? ""}`;
  const op = useOperation(key);
  const [restored] = useState(() =>
    drafts.read(
      key,
      (value) => {
        if (!value || typeof value !== "object") return null;
        const candidate = value as {
          units?: Unit[];
          location?: ResolvedLocation;
          sameSize?: boolean;
          physical?: boolean;
          uncertain?: boolean;
          locationMethod?: "MANUAL" | "SCAN";
          pendingRequest?: PendingRequest;
        };
        if (
          // Older builds persisted the receipt; a completed draft is consumed.
          "receiptId" in candidate ||
          !Array.isArray(candidate.units) ||
          candidate.units.length > 50 ||
          !candidate.units.every(
            (unit) =>
              typeof unit.id === "string" &&
              typeof unit.code === "string" &&
              typeof unit.fill === "string" &&
              typeof unit.version === "number" &&
              Number.isFinite(unit.version) &&
              (!batchId || unit.batchId === batchId),
          ) ||
          (unitId &&
            candidate.units.length &&
            candidate.units[0]!.id !== unitId)
        )
          return null;
        if (
          candidate.location &&
          (typeof candidate.location.zoneId !== "string" ||
            typeof candidate.location.code !== "string" ||
            typeof candidate.location.version !== "string")
        )
          return null;
        if (
          (candidate.locationMethod !== undefined &&
            candidate.locationMethod !== "MANUAL" &&
            candidate.locationMethod !== "SCAN") ||
          (candidate.pendingRequest &&
            (typeof candidate.pendingRequest.fingerprint !== "string" ||
              typeof candidate.pendingRequest.id !== "string" ||
              !/^[0-9a-f-]{36}$/.test(candidate.pendingRequest.id)))
        )
          return null;
        return candidate;
      },
      null,
    ),
  );
  const assign = useMutation(fgRefs.confirmScanAssignment);
  const [units, setUnits] = useState<Unit[]>(restored?.units ?? []);
  function updateFill(id: string, fill: string) {
    setUnits((current) =>
      current.map((row) => (row.id === id ? { ...row, fill } : row)),
    );
  }
  function canAdjustFill(fill: string) {
    return (
      Number.isInteger(Number(fill)) && Number(fill) >= 1 && Number(fill) <= 100
    );
  }
  const [code, setCode] = useState("");
  const [rejectedCode, setRejectedCode] = useState("");
  const packageForm = useRef<HTMLFormElement>(null);
  const locationForm = useRef<HTMLFormElement>(null);
  const manualFocus = useRef<HTMLFormElement | null>(null);
  const [locationCode, setLocationCode] = useState(
    restored?.location?.code ?? "",
  );
  const [location, setLocation] = useState<ResolvedLocation | undefined>(
    restored?.location,
  );
  const [locationMethod, setLocationMethod] = useState<"MANUAL" | "SCAN">(
    restored?.locationMethod ?? "MANUAL",
  );
  const [sameSize, setSameSize] = useState(restored?.sameSize ?? false);
  function move(index: number, step: -1 | 1) {
    setUnits((current) => {
      const target = index + step;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
  }
  const [physical, setPhysical] = useState(restored?.physical ?? false);
  const [scanner, setScanner] = useState<"PACKAGES" | "LOCATION" | null>(null);
  const scannerRef = useRef<typeof scanner>(null);
  const lastScanner = useRef<"PACKAGES" | "LOCATION">("PACKAGES");
  const [review, setReview] = useState(restored?.uncertain ?? false);
  const [uncertain, setUncertain] = useState(restored?.uncertain ?? false);
  const [storageWarning, setStorageWarning] = useState(false);
  const [receiptId, setReceiptId] = useState<string>();
  // Completion consumes the persisted draft; the receipt lives in memory only.
  const completed = useRef(false);
  const [pendingRequest, setPendingRequest] = useState<
    PendingRequest | undefined
  >(restored?.pendingRequest);
  const snapshot = useMemo(
    () => ({
      units,
      ...(location ? { location } : {}),
      sameSize,
      physical,
      uncertain,
      locationMethod,
      ...(pendingRequest ? { pendingRequest } : {}),
    }),
    [
      units,
      location,
      sameSize,
      physical,
      uncertain,
      locationMethod,
      pendingRequest,
    ],
  );
  useEffect(() => {
    if (completed.current) return;
    const stored = drafts.write(key, snapshot);
    let canceled = false;
    queueMicrotask(() => {
      if (!canceled) setStorageWarning(!stored);
    });
    return () => {
      canceled = true;
    };
  }, [key, snapshot]);
  const resolving = useRef(false);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  const expected = useQuery(
    fgRefs.getPallet,
    unitId
      ? { warehouseId, palletId: unitId, includeMoveHistory: false }
      : "skip",
  );
  const receipt = useQuery(
    fgRefs.getScanAssignment,
    receiptId ? { warehouseId, assignmentId: receiptId } : "skip",
  );
  const draft = useNavigationDraft({
    dirty: storageWarning && units.length > 0 && !receiptId,
    pending: op.busy,
    discard: () => {
      generation.current++;
      setUnits([]);
      setLocation(undefined);
      setReview(false);
    },
  });
  function scan(next: typeof scanner) {
    generation.current++;
    scannerRef.current = next;
    if (next) lastScanner.current = next;
    setScanner(next);
  }
  async function resolve(
    raw: string,
    target: "PACKAGES" | "LOCATION",
    fromCamera = false,
  ) {
    if (
      !canManage ||
      op.busy ||
      resolving.current ||
      receiptId ||
      (fromCamera && scannerRef.current !== target)
    )
      return;
    const token = generation.current;
    resolving.current = true;
    try {
      const outcome =
        target === "PACKAGES"
          ? await convex.query(fgRefs.resolvePackageCode, {
              warehouseId,
              code: raw,
            })
          : await convex.query(fgRefs.resolveLocationCode, {
              warehouseId,
              code: raw,
            });
      if (token !== generation.current) return;
      if (!outcome.ok) throw new Error("ACCESS_DENIED");
      const result = outcome.value;
      if (!result.ok) throw new Error(result.error.code);
      if ("unit" in result) {
        const unit = result.unit;
        if (unitId && !units.length && unit.id !== unitId)
          throw new Error("WRONG_ENTITY_TYPE");
        if (batchId && unit.batchId !== batchId)
          throw new Error("WRONG_ENTITY_TYPE");
        if (units.some((item) => item.id === unit.id))
          throw new Error("ALREADY_ADDED");
        setUnits((current) =>
          current.some((item) => item.id === unit.id) || current.length >= 50
            ? current
            : [...current, { ...unit, fill: String(unit.fillPercent ?? 100) }],
        );
        setCode("");
      } else {
        setLocation(result.location);
        setLocationMethod(fromCamera ? "SCAN" : "MANUAL");
        setLocationCode(result.location.code);
        setPhysical(false);
      }
      op.setError("");
      setRejectedCode("");
      if (fromCamera) buzz(ACCEPT_BUZZ);
    } catch (error) {
      if (token !== generation.current) return;
      if (fromCamera) buzz(REJECT_BUZZ);
      setRejectedCode(raw.length > 500 ? `${raw.slice(0, 500)}…` : raw);
      const reason = error instanceof Error ? error.message : "";
      const known = [
        "NOT_FOUND",
        "INVALID_IDENTITY",
        "AMBIGUOUS_IDENTITY",
        "WRONG_ENTITY_TYPE",
        "UNIT_UNAVAILABLE",
        "ACCESS_DENIED",
        "ALREADY_ADDED",
      ].includes(reason)
        ? reason
        : "UNKNOWN";
      op.setError(t(`packageScan.resolveError.${target}.${known}`));
    } finally {
      resolving.current = false;
    }
  }
  const valid =
    units.length > 0 &&
    Boolean(location) &&
    units.every(
      (unit) =>
        Number.isInteger(Number(unit.fill)) &&
        Number(unit.fill) >= 1 &&
        Number(unit.fill) <= 100,
    );
  async function confirm() {
    if (!valid || !physical || !location || !canManage) return;
    const args = {
      warehouseId,
      units: units.map((unit) => ({
        unitId: unit.id,
        version: unit.version,
        fillPercent: Number(unit.fill),
      })),
      location: {
        zoneId: location.zoneId,
        ...(location.supportPositionId
          ? { supportPositionId: location.supportPositionId }
          : {}),
        version: location.version,
        code: location.code,
        method: locationMethod,
      },
      sameSize,
      physicalConfirmed: physical,
    };
    const fingerprint = JSON.stringify(args);
    const request =
      pendingRequest?.fingerprint === fingerprint
        ? pendingRequest
        : { id: op.request(fingerprint), fingerprint };
    // The assignment and its retry identity must survive together. The generic
    // request registry is a convenience; this required write is the durable owner.
    if (
      !drafts.write(key, {
        ...snapshot,
        pendingRequest: request,
        uncertain: true,
      })
    ) {
      setStorageWarning(true);
      op.setError(
        tr(
          "Enable browser storage before confirming so this assignment can be recovered safely.",
          "เปิดการจัดเก็บข้อมูลในเบราว์เซอร์ก่อนยืนยัน เพื่อกู้การจัดเก็บนี้ได้อย่างปลอดภัย",
        ),
      );
      return;
    }
    setPendingRequest(request);
    setUncertain(true);
    await op.run(
      async () => assign({ ...args, requestId: request.id }),
      (outcome) => {
        setUncertain(false);
        const id = written(outcome);
        completed.current = true;
        drafts.remove(key);
        op.clearRequests();
        setPendingRequest(undefined);
        generation.current++;
        scan(null);
        draft.settle();
        op.complete(() => {
          setReview(false);
          setReceiptId(id);
        });
      },
    );
  }
  const parent = unitId
    ? palletPath(unitId)
    : batchId
      ? batchPath(batchId)
      : FG_PATH;
  return (
    <PageContainer
      size="wide"
      {...(canManage && !receiptId && units.length > 0
        ? { actionInset: "responsive" as const }
        : {})}
    >
      <PageHeader
        title={t("packageScan.title")}
        backFallbackHref={parent}
        summary={t("packageScan.instructions")}
      />
      {!canManage ? (
        <ViewOnlyNotice />
      ) : receiptId ? (
        <section className="space-y-3" role="status">
          <h2 className="font-semibold">
            {tr("Packages stored", "บันทึกการจัดเก็บแล้ว")}
          </h2>
          <p>
            {receipt?.ok && receipt.value
              ? `${receipt.value.locationCode} · ${receipt.value.orderedUnitIds.length}`
              : tr("Loading receipt…", "กำลังโหลดใบยืนยัน…")}
          </p>
          <Button asChild variant="outline">
            <Link href={parent}>{tr("View inventory", "ดูสินค้าคงคลัง")}</Link>
          </Button>
        </section>
      ) : (
        <div className="max-w-3xl space-y-5">
          {unitId && (
            <p>
              {tr("Start with package", "เริ่มที่บรรจุภัณฑ์")}{" "}
              {expected?.ok ? (expected.value?.pallet.code ?? unitId) : unitId}
            </p>
          )}
          <fieldset disabled={op.busy || uncertain} className="space-y-4">
            <h2 className="text-lg font-semibold">
              {t("packageScan.packagesHeading")}
            </h2>
            {units.length === 0 && (
              <p className="text-sm text-muted">
                {t("packageScan.nextPackages")}
              </p>
            )}
            <Button
              type="button"
              className="min-h-12 w-full sm:w-auto"
              variant={units.length === 0 ? "default" : "outline"}
              onClick={() => scan("PACKAGES")}
            >
              {tr("Scan packages", "สแกนบรรจุภัณฑ์")}
            </Button>
            <form
              ref={packageForm}
              onSubmit={(event) => {
                event.preventDefault();
                void resolve(code, "PACKAGES");
              }}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2"
            >
              <Field
                label={tr("Package code", "รหัสบรรจุภัณฑ์")}
                value={code}
                onChange={(value) => {
                  generation.current++;
                  setCode(value);
                }}
                maxLength={500}
              />
              {/* Typing is the fallback to scanning, so it is not marked required. */}
              <Button
                type="submit"
                variant="outline"
                disabled={units.length >= 50 || !code.trim()}
              >
                {tr("Add package", "เพิ่มบรรจุภัณฑ์")}
              </Button>
            </form>
            <ol className="divide-y divide-border">
              {units.map((unit, index) => (
                <li key={unit.id} className="space-y-3 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 flex-1 break-words">
                      <span className="font-mono font-semibold">
                        {index + 1}. {unit.code}
                      </span>
                      <span className="block text-sm text-muted">
                        {unit.productName}
                      </span>
                    </p>
                    {/* Fix the stack order in place instead of removing and rescanning. */}
                    <div className="flex shrink-0">
                      <IconButton
                        variant="ghost"
                        label={tr(
                          `Move ${unit.code} up`,
                          `เลื่อน ${unit.code} ขึ้น`,
                        )}
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp aria-hidden="true" className="size-4" />
                      </IconButton>
                      <IconButton
                        variant="ghost"
                        label={tr(
                          `Move ${unit.code} down`,
                          `เลื่อน ${unit.code} ลง`,
                        )}
                        disabled={index === units.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown aria-hidden="true" className="size-4" />
                      </IconButton>
                    </div>
                    <Button
                      variant="ghost"
                      className="min-h-12 shrink-0 text-danger hover:bg-danger-surface hover:text-danger dense:min-h-11"
                      aria-label={t("packageScan.removePackage", {
                        code: unit.code,
                      })}
                      onClick={() => {
                        generation.current++;
                        setUnits((current) =>
                          current.filter((row) => row.id !== unit.id),
                        );
                      }}
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                      {tr("Remove", "เอาออก")}
                    </Button>
                  </div>
                  <FormField
                    id={`package-fill-${unit.id}`}
                    label={tr("Fullness (%)", "ความเต็ม (%)")}
                    className="max-w-sm"
                  >
                    {(field) => (
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-12 w-12 shrink-0 px-0 disabled:bg-transparent disabled:opacity-50 dense:min-h-11"
                          aria-label={t("packageScan.decreaseFullness", {
                            code: unit.code,
                          })}
                          disabled={
                            !canAdjustFill(unit.fill) || Number(unit.fill) <= 1
                          }
                          onClick={() =>
                            updateFill(
                              unit.id,
                              String(
                                Math.max(1, Number(unit.fill) - FILL_STEP),
                              ),
                            )
                          }
                        >
                          <Minus aria-hidden="true" className="size-4" />
                        </Button>
                        <Input
                          {...field}
                          className="min-w-0 flex-1 text-center tabular-nums sm:w-24"
                          aria-label={t("packageScan.packageFullness", {
                            code: unit.code,
                          })}
                          type="number"
                          min={1}
                          max={100}
                          step="1"
                          value={unit.fill}
                          onChange={(event) =>
                            updateFill(unit.id, event.target.value)
                          }
                        />
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-12 w-12 shrink-0 px-0 disabled:bg-transparent disabled:opacity-50 dense:min-h-11"
                          aria-label={t("packageScan.increaseFullness", {
                            code: unit.code,
                          })}
                          disabled={
                            !canAdjustFill(unit.fill) ||
                            Number(unit.fill) >= 100
                          }
                          onClick={() =>
                            updateFill(
                              unit.id,
                              String(
                                Math.min(100, Number(unit.fill) + FILL_STEP),
                              ),
                            )
                          }
                        >
                          <Plus aria-hidden="true" className="size-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-12 shrink-0 px-3 disabled:bg-transparent disabled:opacity-50 dense:min-h-11"
                          aria-label={t("packageScan.resetFullness", {
                            code: unit.code,
                          })}
                          disabled={unit.fill === "100"}
                          onClick={() => updateFill(unit.id, "100")}
                        >
                          100%
                        </Button>
                      </div>
                    )}
                  </FormField>
                </li>
              ))}
            </ol>
            {/* List-level guidance appears once there is a list. */}
            {units.length > 0 && (
              <>
                <p className="text-sm text-muted">
                  {tr(
                    "Order is top to bottom. Remove and rescan a package to change its position.",
                    "ลำดับจากบนลงล่าง หากต้องการเปลี่ยนลำดับให้ลบแล้วสแกนใหม่",
                  )}
                </p>
                <CheckboxField
                  checked={sameSize}
                  onChange={(event) => setSameSize(event.target.checked)}
                  label={tr(
                    "Packages are a similar size",
                    "บรรจุภัณฑ์มีขนาดใกล้เคียงกัน",
                  )}
                  description={tr(
                    "Saved with this storage record. Leave unchecked when sizes are mixed.",
                    "บันทึกไว้กับการจัดเก็บนี้ ไม่ต้องเลือกหากขนาดต่างกัน",
                  )}
                />
              </>
            )}
            <h2 className="border-t border-border pt-5 text-lg font-semibold">
              {t("packageScan.location")}
            </h2>
            {units.length === 0 && (
              <p className="text-sm text-muted">
                {tr(
                  "Scan the location after the packages.",
                  "สแกนตำแหน่งหลังสแกนบรรจุภัณฑ์",
                )}
              </p>
            )}
            <Button
              type="button"
              className="min-h-12 w-full sm:w-auto"
              variant={units.length > 0 && !location ? "default" : "outline"}
              onClick={() => scan("LOCATION")}
            >
              {location
                ? tr("Rescan location", "สแกนตำแหน่งใหม่")
                : tr("Scan location", "สแกนตำแหน่ง")}
            </Button>
            <form
              ref={locationForm}
              onSubmit={(event) => {
                event.preventDefault();
                void resolve(locationCode, "LOCATION");
              }}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2"
            >
              <Field
                label={tr("Storage location code", "รหัสตำแหน่งจัดเก็บ")}
                value={locationCode}
                onChange={(value) => {
                  generation.current++;
                  setLocationCode(value);
                  setLocation(undefined);
                  setPhysical(false);
                }}
                maxLength={500}
              />
              <Button
                type="submit"
                variant="outline"
                disabled={!locationCode.trim()}
              >
                {tr("Verify location", "ตรวจตำแหน่ง")}
              </Button>
              {location && (
                <p
                  role="status"
                  className="col-span-2 flex flex-wrap items-center gap-x-3 gap-y-2"
                >
                  <StatusBadge
                    tone="success"
                    icon={<Check className="size-3.5" aria-hidden="true" />}
                    label={t("packageScan.locationVerified")}
                  />
                  <span className="min-w-0 break-words">
                    <span className="font-mono slashed-zero">
                      {location.code}
                    </span>{" "}
                    · {location.name}
                  </span>
                </p>
              )}
            </form>
            {/* The review bar appears once there is something to review. */}
            {units.length > 0 && (
              <StickyActionBar
                placement="responsive"
                className="space-y-2 md:border-t md:border-border md:pt-4"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <p className="text-muted">
                    {t("packageScan.reviewSummary", { count: units.length })}
                    {location ? ` · ${location.code}` : ""}
                  </p>
                </div>
                {!valid && (
                  <p className="text-sm text-muted">
                    {t(
                      !location
                        ? "packageScan.nextLocation"
                        : !valid
                          ? "packageScan.nextFullness"
                          : "packageScan.nextReview",
                    )}
                  </p>
                )}
                <Button
                  className="min-h-12 w-full md:w-auto"
                  disabled={!valid}
                  onClick={() => {
                    scan(null);
                    setReview(true);
                  }}
                >
                  {tr("Review storage assignment", "ตรวจรายการจัดเก็บ")}
                </Button>
              </StickyActionBar>
            )}
          </fieldset>
          <details className="text-sm text-muted">
            <summary className="min-h-11 cursor-pointer content-center rounded focus-ring">
              {t("packageScan.recordingHelp")}
            </summary>
            <p className="mt-1">{t("packageScan.recordingExplanation")}</p>
          </details>
          <ErrorNotice message={op.error} />
          {storageWarning && (
            <p role="alert" className="text-sm text-warning">
              {tr(
                "Browser storage is unavailable. Keep this page open to retain the selected packages.",
                "เบราว์เซอร์เก็บข้อมูลไม่ได้ เปิดหน้านี้ไว้เพื่อรักษาบรรจุภัณฑ์ที่เลือก",
              )}
            </p>
          )}
          {uncertain && (
            <Button onClick={() => setReview(true)}>
              {tr("Recover assignment result", "กู้ผลการจัดเก็บ")}
            </Button>
          )}
        </div>
      )}
      <Dialog
        open={scanner !== null}
        onOpenChange={(open) => {
          if (!op.busy && !receiptId) scan(open ? lastScanner.current : null);
        }}
      >
        <DialogContent
          closeLabel={tr("Close scanner", "ปิดเครื่องสแกน")}
          className="top-auto bottom-[max(1rem,env(safe-area-inset-bottom))] flex max-h-[calc(100dvh-2rem)] translate-y-0 flex-col overflow-hidden sm:top-1/2 sm:bottom-auto sm:max-h-[90dvh] sm:-translate-y-1/2"
          onCloseAutoFocus={(event) => {
            if (manualFocus.current) {
              event.preventDefault();
              manualFocus.current.querySelector("input")?.focus();
              manualFocus.current = null;
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {scanner === "LOCATION"
                ? tr("Scan location", "สแกนตำแหน่ง")
                : tr("Scan packages", "สแกนบรรจุภัณฑ์")}
            </DialogTitle>
            <DialogDescription>
              {scanner === "PACKAGES"
                ? t("packageScan.scannerOrderHint")
                : tr(
                    "Use the existing inventory label.",
                    "ใช้ฉลากสินค้าคงคลังที่มีอยู่",
                  )}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1 sm:max-h-[60dvh]">
            {scanner === "PACKAGES" && (
              <div
                role="status"
                aria-atomic="true"
                className="min-h-8 space-y-1"
              >
                <StatusBadge
                  tone={units.length ? "success" : "muted"}
                  icon={
                    units.length ? (
                      <Check className="size-3.5" aria-hidden="true" />
                    ) : undefined
                  }
                  label={t("packageScan.scannerAccepted", {
                    count: units.length,
                  })}
                />
                {units.length > 0 && (
                  <div className="text-sm text-muted">
                    <p>{t("packageScan.latestPackage")}</p>
                    <ol className="space-y-0.5">
                      {units
                        .slice(-3)
                        .reverse()
                        .map((unit) => (
                          <li key={unit.id} className="truncate">
                            {units.indexOf(unit) + 1}.{" "}
                            <span className="font-mono font-semibold text-foreground">
                              {unit.code}
                            </span>{" "}
                            · {unit.productName}
                          </li>
                        ))}
                    </ol>
                  </div>
                )}
              </div>
            )}
            {scanner === "LOCATION" && location && (
              <p role="status" aria-atomic="true" className="text-sm">
                {t("packageScan.locationVerified")}: {location.code} ·{" "}
                {location.name}
              </p>
            )}
            {op.error && (
              <div className="relative">
                <CircleAlert
                  aria-hidden="true"
                  className="absolute top-4 left-3 size-4 text-danger"
                />
                <Notice
                  tone="danger"
                  role="alert"
                  title={op.error}
                  className="pl-9"
                >
                  {rejectedCode && (
                    <p className="font-mono font-semibold break-all text-foreground slashed-zero">
                      {rejectedCode}
                    </p>
                  )}
                </Notice>
              </div>
            )}
            <div className="space-y-2">
              {scanner && (
                <BarcodeCameraBox
                  key={scanner}
                  mode={scanner}
                  onCode={(raw) => void resolve(raw, scanner, true)}
                  onClose={() => scan(null)}
                  disabled={op.busy}
                  closeControl={false}
                  presentation={scanner === "PACKAGES" ? "expanded" : "default"}
                  // After the first package, Done scanning is the one filled action.
                  primaryAction={scanner !== "PACKAGES" || !units.length}
                />
              )}
            </div>
          </div>
          <DialogFooter className="flex-col">
            <Button
              variant="outline"
              disabled={op.busy}
              onClick={() => {
                manualFocus.current =
                  scanner === "LOCATION"
                    ? locationForm.current
                    : packageForm.current;
                scan(null);
              }}
            >
              {t("packageScan.typeInstead")}
            </Button>
            <Button
              variant={
                scanner === "PACKAGES" && units.length ? "default" : "outline"
              }
              disabled={op.busy}
              onClick={() => scan(null)}
            >
              {t("packageScan.doneScanning")}
              {scanner === "PACKAGES" &&
                units.length > 0 &&
                ` (${units.length})`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={review}
        backPending={op.busy}
        onOpenChange={(open) => {
          if (!receiptId && !op.busy && (!uncertain || open)) setReview(open);
        }}
      >
        <DialogContent closeLabel={tr("Back to edit", "กลับไปแก้ไข")}>
          <DialogHeader>
            <DialogTitle>
              {tr("Confirm package storage", "ยืนยันการจัดเก็บบรรจุภัณฑ์")}
            </DialogTitle>
            <DialogDescription>
              {tr(
                "Confirm the physical packages and top-to-bottom order before recording storage.",
                "ตรวจบรรจุภัณฑ์จริงและลำดับจากบนลงล่างก่อนบันทึก",
              )}
            </DialogDescription>
          </DialogHeader>
          <dl className="space-y-1">
            <dt className="text-sm text-muted">{t("packageScan.location")}</dt>
            <dd className="font-mono text-lg font-semibold break-all slashed-zero">
              {location?.code}
            </dd>
            <dd className="text-sm break-words text-muted">{location?.name}</dd>
          </dl>
          <div className="self-start">
            <StatusBadge
              tone="success"
              icon={<Check className="size-3.5" aria-hidden="true" />}
              label={t("packageScan.locationVerified")}
            />
          </div>
          <p className="font-medium">
            {t("packageScan.packageCount", { count: units.length })} ·{" "}
            {t("packageScan.topToBottom")}
          </p>
          <ol className="divide-y divide-border break-words">
            {units.map((unit, index) => (
              <li
                key={unit.id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
              >
                <div className="min-w-0">
                  <p className="font-mono font-semibold">
                    {index + 1}. {unit.code}
                  </p>
                  <p className="text-sm text-muted">{unit.productName}</p>
                </div>
                <span className="text-sm text-muted">
                  {tr("Fullness", "ความเต็ม")} {unit.fill}%
                </span>
              </li>
            ))}
          </ol>
          <CheckboxField
            disabled={op.busy}
            checked={physical}
            onChange={(event) => setPhysical(event.target.checked)}
            label={
              <span id={physicalDescriptionId}>
                {tr(
                  "I placed these packages at this location in the listed order.",
                  "ฉันจัดเก็บบรรจุภัณฑ์ในตำแหน่งและลำดับนี้แล้ว",
                )}
              </span>
            }
          />
          <ErrorNotice message={op.error} />
          {uncertain && (
            <p role="status" className="text-sm text-muted">
              {tr(
                "Retry the same assignment to recover its result. The package list is held until the result is known.",
                "ลองคำสั่งจัดเก็บเดิมเพื่อกู้ผล รายการบรรจุภัณฑ์ถูกล็อกจนทราบผล",
              )}
            </p>
          )}
          <DialogFooter className="flex-col">
            <Button
              variant="outline"
              disabled={op.busy || uncertain}
              onClick={() => setReview(false)}
            >
              {tr("Back to edit", "กลับไปแก้ไข")}
            </Button>
            <Button
              disabled={op.busy || !physical || !valid}
              aria-describedby={!physical ? physicalDescriptionId : undefined}
              onClick={() => void confirm()}
            >
              {tr("Confirm stored", "ยืนยันจัดเก็บแล้ว")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
