"use client";

import { drafts } from "@/lib/browser/storage";
import { useDraftKey } from "@/hooks/useDraftKey";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
} from "lucide-react";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useTranslations } from "next-intl";
import { QueryGate } from "@/components/system/QueryGate";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageContainer } from "@/components/ui/PageContainer";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import {
  Dialog,
  DialogClose,
  DialogContent,
  type DialogCompletionHandle,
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
import { MAX_SCAN_UNITS } from "../../../convex/model/finishedGoods/scanning";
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

import { BatchIntakeProgress } from "./BatchIntakeProgress";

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
  const { tr, t: fgT } = useFGText();
  const scanT = useTranslations("JobScan");
  const packageForm = useRef<HTMLFormElement>(null);
  const locationForm = useRef<HTMLFormElement>(null);
  const unitList = useRef<HTMLOListElement>(null);
  const canManage = useCanManage();
  const convex = useConvex();
  const key = `${scope}:${warehouseId}:${unitId ?? ""}:${batchId ?? ""}`;
  // useOperation adds the actor itself, matching `key`.
  const op = useOperation(
    `fg-package-assignment:${warehouseId}:${unitId ?? ""}:${batchId ?? ""}`,
  );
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
          candidate.units.length > MAX_SCAN_UNITS ||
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
  const [units, setUnitState] = useState<Unit[]>(restored?.units ?? []);
  const unitsRef = useRef(units);
  function setUnits(update: (current: Unit[]) => Unit[]) {
    // A connected reader can deliver the next code before React commits.
    const next = update(unitsRef.current);
    unitsRef.current = next;
    setUnitState(next);
  }
  const [moveAnnouncement, setMoveAnnouncement] = useState("");
  const moveFocus = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    moveFocus.current?.focus();
    moveFocus.current = null;
  }, [units]);
  const [code, setCode] = useState("");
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
  // The physical confirmation answers exactly one reviewed state of the
  // packages (order, versions, fullness) and destination. Every edit of
  // them advances a monotonic review generation, so A → B → A still
  // requires a fresh confirmation.
  const reviewKey = physicalReviewKey(units, location);
  const [reviewState, setReviewState] = useState({ key: reviewKey, edits: 0 });
  if (reviewState.key !== reviewKey)
    setReviewState({ key: reviewKey, edits: reviewState.edits + 1 });
  const reviewEdits =
    reviewState.key === reviewKey ? reviewState.edits : reviewState.edits + 1;
  const [physicalFor, setPhysicalFor] = useState<number | null>(() =>
    restored?.physical ? 0 : null,
  );
  const physical = physicalFor !== null && physicalFor === reviewEdits;
  const setPhysical = (confirmed: boolean) =>
    setPhysicalFor(confirmed ? reviewEdits : null);
  const [scanner, setScanner] = useState<"PACKAGES" | "LOCATION" | null>(null);
  const scannerRef = useRef<typeof scanner>(null);
  const scannerOpener = useRef<HTMLButtonElement>(null);
  const manualCodeTarget = useRef<HTMLInputElement | null>(null);
  const lastScanner = useRef<"PACKAGES" | "LOCATION">("PACKAGES");
  const [review, setReview] = useState(restored?.uncertain ?? false);
  const reviewCompletion = useRef<DialogCompletionHandle>(null);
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
      setUnits(() => []);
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
      return false;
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
      if (token !== generation.current) return false;
      if (!outcome.ok) throw new Error("ACCESS_DENIED");
      const result = outcome.value;
      if (!result.ok) throw new Error(result.error.code);
      if ("unit" in result) {
        const unit = result.unit;
        if (unitId && !unitsRef.current.length && unit.id !== unitId)
          throw new Error("WRONG_ENTITY_TYPE");
        if (batchId && unit.batchId !== batchId)
          throw new Error("WRONG_ENTITY_TYPE");
        // Re-scanning a queued package, by any valid identity of it (code,
        // canonical QR, case), refreshes its version (e.g. after
        // UNIT_CHANGED) and keeps its position and fill. A new package is
        // only inserted under the cap; a full group says so visibly.
        const queued = unitsRef.current.some((item) => item.id === unit.id);
        if (!queued && unitsRef.current.length >= MAX_SCAN_UNITS) {
          op.setError(fgT("packageScan.full", { max: MAX_SCAN_UNITS }));
          return false;
        }
        setUnits((current) =>
          current.some((item) => item.id === unit.id)
            ? current.map((item) =>
                item.id === unit.id ? { ...unit, fill: item.fill } : item,
              )
            : current.length >= MAX_SCAN_UNITS
              ? current
              : [
                  ...current,
                  { ...unit, fill: String(unit.fillPercent ?? 100) },
                ],
        );
        setCode("");
      } else {
        setLocation(result.location);
        setLocationMethod(fromCamera ? "SCAN" : "MANUAL");
        setLocationCode(result.location.code);
        setPhysical(false);
      }
      op.setError("");
      return true;
    } catch {
      if (token !== generation.current) return false;
      op.setError(
        tr(
          "This label cannot be assigned. Check the package or storage code and try again.",
          "ไม่สามารถจัดเก็บด้วยฉลากนี้ ตรวจรหัสบรรจุภัณฑ์หรือพื้นที่แล้วลองอีกครั้ง",
        ),
      );
      return false;
    } finally {
      resolving.current = false;
    }
  }
  const firstMovableIndex = unitId ? 1 : 0;
  function movePackage(
    index: number,
    offset: -1 | 1,
    button: HTMLButtonElement,
  ) {
    const target = index + offset;
    if (
      op.busy ||
      uncertain ||
      review ||
      index < firstMovableIndex ||
      target < firstMovableIndex ||
      target >= units.length
    )
      return;
    if (document.activeElement === button) moveFocus.current = button;
    setUnits((current) => {
      const next = [...current];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
    setPhysical(false);
    const code = units[index]!.code;
    setMoveAnnouncement(
      tr(
        `${code} moved to position ${target + 1}.`,
        `เลื่อน ${code} ไปอยู่ลำดับที่ ${target + 1} แล้ว`,
      ),
    );
  }

  const validFill = (fill: string) =>
    fill.trim() !== "" &&
    Number.isInteger(Number(fill)) &&
    Number(fill) >= 1 &&
    Number(fill) <= 100;
  const invalidFill = units.find((unit) => !validFill(unit.fill));
  // The same backend policy that refuses a larger assignment.
  const full = units.length >= MAX_SCAN_UNITS;
  const valid = units.length > 0 && Boolean(location) && !invalidFill;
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
        : { id: op.request(fingerprint, "ephemeral"), fingerprint };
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
          const finish = () => {
            setReview(false);
            setReceiptId(id);
          };
          if (review) reviewCompletion.current?.complete(finish);
          else finish();
        });
      },
    );
  }
  const storedUnitIds = receipt?.ok ? receipt.value?.orderedUnitIds : undefined;
  const intakeAnchor =
    unitId && storedUnitIds?.includes(unitId)
      ? unitId
      : batchId
        ? storedUnitIds?.[0]
        : undefined;
  const parent = unitId
    ? palletPath(unitId)
    : batchId
      ? batchPath(batchId)
      : FG_PATH;
  return (
    <PageContainer size="wide">
      <PageHeader
        title={tr("Assign package labels", "จัดเก็บบรรจุภัณฑ์ตามฉลาก")}
        backFallbackHref={parent}
        summary={tr(
          "Scan existing packages in top-to-bottom order, then verify their storage location. This records a location without measured coordinates.",
          "สแกนบรรจุภัณฑ์ที่มีอยู่จากบนลงล่าง แล้วตรวจตำแหน่งจัดเก็บ บันทึกตำแหน่งโดยไม่มีพิกัดที่วัด",
        )}
      />
      {!canManage ? (
        <ViewOnlyNotice />
      ) : receiptId ? (
        <section className="space-y-3">
          <div role="status">
            <h2 className="font-semibold">
              {tr("Packages stored", "บันทึกการจัดเก็บแล้ว")}
            </h2>
            <p>
              {receipt?.ok && receipt.value
                ? `${receipt.value.locationCode} · ${receipt.value.orderedUnitIds.length}`
                : tr("Loading receipt…", "กำลังโหลดใบยืนยัน…")}
            </p>
          </div>
          {intakeAnchor ? (
            <BatchIntakeProgress
              warehouseId={warehouseId}
              palletId={intakeAnchor}
              batchId={batchId}
              replaceReceipt
            />
          ) : null}
          <Button asChild variant="outline">
            <Link href={parent} replace>
              {tr("View inventory", "ดูสินค้าคงคลัง")}
            </Link>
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
          <fieldset disabled={op.busy || uncertain} className="space-y-3">
            <form
              ref={packageForm}
              onSubmit={(event) => {
                event.preventDefault();
                void resolve(code, "PACKAGES");
              }}
              className="flex flex-wrap items-end gap-2"
            >
              <Field
                label={tr("Package code", "รหัสบรรจุภัณฑ์")}
                value={code}
                onChange={(value) => {
                  generation.current++;
                  setCode(value);
                }}
                required
                maxLength={500}
              />
              <Button type="submit" disabled={full}>
                {tr("Add package", "เพิ่มบรรจุภัณฑ์")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={(event) => {
                  scannerOpener.current = event.currentTarget;
                  scan("PACKAGES");
                }}
              >
                {tr("Scan packages", "สแกนบรรจุภัณฑ์")}
              </Button>
            </form>
            {full && (
              <p role="status" className="text-sm text-warning">
                {fgT("packageScan.full", { max: MAX_SCAN_UNITS })}
              </p>
            )}
            <ol ref={unitList} className="divide-y divide-border">
              {units.map((unit, index) => (
                <li
                  key={unit.id}
                  data-unit-id={unit.id}
                  className="flex flex-wrap items-end gap-x-3 gap-y-2 py-3"
                >
                  <p className="min-w-0 basis-full break-words sm:flex-1">
                    {index + 1}. {unit.code}
                    <span className="block text-sm text-muted">
                      {unit.productName}
                    </span>
                  </p>
                  <div className="w-24">
                    <Field
                      label={tr("Fullness (%)", "ความเต็ม (%)")}
                      type="number"
                      min={1}
                      max={100}
                      step="1"
                      value={unit.fill}
                      onChange={(fill) =>
                        setUnits((current) =>
                          current.map((row) =>
                            row.id === unit.id ? { ...row, fill } : row,
                          ),
                        )
                      }
                    />
                  </div>
                  <div className="ml-auto flex flex-wrap items-center gap-1">
                    {units.length - firstMovableIndex > 1 &&
                      index >= firstMovableIndex && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="size-11 aria-disabled:opacity-50"
                            aria-disabled={index === firstMovableIndex}
                            aria-label={tr(
                              `Move ${unit.code} up`,
                              `เลื่อน ${unit.code} ขึ้น`,
                            )}
                            onClick={(event) =>
                              movePackage(index, -1, event.currentTarget)
                            }
                          >
                            <ChevronUp aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="size-11 aria-disabled:opacity-50"
                            aria-disabled={index === units.length - 1}
                            aria-label={tr(
                              `Move ${unit.code} down`,
                              `เลื่อน ${unit.code} ลง`,
                            )}
                            onClick={(event) =>
                              movePackage(index, 1, event.currentTarget)
                            }
                          >
                            <ChevronDown aria-hidden="true" />
                          </Button>
                        </>
                      )}
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 px-3"
                      onClick={() => {
                        generation.current++;
                        setUnits((current) =>
                          current.filter((row) => row.id !== unit.id),
                        );
                      }}
                    >
                      {tr("Remove", "ลบ")}
                    </Button>
                  </div>
                </li>
              ))}
            </ol>
            <p role="status" className="sr-only">
              {moveAnnouncement}
            </p>
            <p className="text-sm text-muted">
              {units.length - firstMovableIndex > 1
                ? tr(
                    "Order is top to bottom. Use the arrows to move packages.",
                    "เรียงจากบนลงล่าง ใช้ลูกศรเพื่อเลื่อนตำแหน่งบรรจุภัณฑ์",
                  )
                : tr("Order is top to bottom.", "เรียงจากบนลงล่าง")}
            </p>
            <label className="flex items-center gap-2">
              <CheckboxControl
                checked={sameSize}
                onChange={(event) => setSameSize(event.target.checked)}
              />
              {tr(
                "Packages are a similar size",
                "บรรจุภัณฑ์มีขนาดใกล้เคียงกัน",
              )}
            </label>
            <form
              ref={locationForm}
              onSubmit={(event) => {
                event.preventDefault();
                void resolve(locationCode, "LOCATION");
              }}
              className="flex flex-wrap items-end gap-2"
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
                required
                maxLength={500}
              />
              <Button type="submit">
                {tr("Verify location", "ตรวจตำแหน่ง")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={(event) => {
                  scannerOpener.current = event.currentTarget;
                  scan("LOCATION");
                }}
              >
                {tr("Scan location", "สแกนตำแหน่ง")}
              </Button>
            </form>
            {location && (
              <p role="status">
                {location.code} · {location.name}
              </p>
            )}
            <StickyActionBar className="space-y-3">
              <AssignmentChecklist
                count={units.length}
                invalidFill={invalidFill?.code}
                location={location?.code}
                labels={{
                  title: fgT("packageScan.checklistTitle"),
                  packages: fgT("packageScan.packagesReady", {
                    count: units.length,
                    max: MAX_SCAN_UNITS,
                  }),
                  packagesMissing: fgT("packageScan.packagesMissing"),
                  fillReady: fgT("packageScan.fillReady"),
                  fillMissing: fgT("packageScan.fillMissing", {
                    code: invalidFill?.code ?? "",
                  }),
                  location: fgT("packageScan.locationReady", {
                    code: location?.code ?? "",
                  }),
                  locationMissing: fgT("packageScan.locationPending"),
                }}
                onFix={(item) => {
                  const target =
                    item === "packages"
                      ? packageForm.current
                      : item === "location"
                        ? locationForm.current
                        : unitList.current?.querySelector(
                            `[data-unit-id="${CSS.escape(invalidFill?.id ?? "")}"]`,
                          );
                  target?.querySelector<HTMLInputElement>("input")?.focus();
                }}
              />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Button
                  disabled={!valid}
                  onClick={() => {
                    scan(null);
                    setReview(true);
                  }}
                >
                  {tr("Review storage assignment", "ตรวจรายการจัดเก็บ")}
                </Button>
                <p className="text-sm text-muted">
                  {fgT("packageScan.physicalNext")}
                </p>
              </div>
            </StickyActionBar>
          </fieldset>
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
          size="camera"
          closeLabel={tr("Close scanner", "ปิดเครื่องสแกน")}
          onCloseAutoFocus={(event) => {
            const manualInput = manualCodeTarget.current;
            manualCodeTarget.current = null;
            if (manualInput?.isConnected && !manualInput.matches(":disabled")) {
              event.preventDefault();
              manualInput.focus();
              return;
            }
            const opener = scannerOpener.current;
            if (opener?.isConnected && !opener.disabled) {
              event.preventDefault();
              opener.focus();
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
              {tr(
                "Use the existing inventory label.",
                "ใช้ฉลากสินค้าคงคลังที่มีอยู่",
              )}
            </DialogDescription>
          </DialogHeader>
          {scanner && (
            <BarcodeCameraBox
              key={scanner}
              mode={scanner}
              onCode={(raw) => resolve(raw, scanner, true)}
              onTypeCode={() => {
                if (op.busy || receiptId) return;
                manualCodeTarget.current =
                  scannerOpener.current?.form?.querySelector<HTMLInputElement>(
                    "input[type=text]",
                  ) ?? null;
                scan(null);
              }}
              disabled={op.busy}
              presentation="fullscreen"
              guide={scanner === "LOCATION" ? "barcode" : "label"}
              {...(scanner === "PACKAGES" ? { aim: scanT("aimPackage") } : {})}
              connectedReader
              closeControl={false}
              progress={
                <div className="space-y-2">
                  <ErrorNotice message={op.error} />
                  <p role="status" className="text-sm break-words">
                    {scanner === "LOCATION"
                      ? location && locationMethod === "SCAN"
                        ? `${location.code} · ${location.name}`
                        : tr(
                            "Aim at the storage location label.",
                            "เล็งกล้องไปที่ฉลากตำแหน่งจัดเก็บ",
                          )
                      : fgT("packageScan.capacity", {
                          count: units.length,
                          max: MAX_SCAN_UNITS,
                        })}
                  </p>
                </div>
              }
              actions={
                <DialogClose asChild>
                  <Button type="button" className="ml-auto">
                    {tr("Done", "เสร็จ")}
                  </Button>
                </DialogClose>
              }
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={review}
        completionRef={reviewCompletion}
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
          <p>
            {location?.code} · {units.length}
          </p>
          <ol className="space-y-1 break-words">
            {units.map((unit, index) => (
              <li key={unit.id}>
                {index + 1}. {unit.code} · {unit.fill}%
              </li>
            ))}
          </ol>
          <label className="flex items-center gap-2">
            <CheckboxControl
              disabled={op.busy}
              checked={physical}
              onChange={(event) => setPhysical(event.target.checked)}
            />
            {tr(
              "I placed these packages at this location in the listed order.",
              "ฉันจัดเก็บบรรจุภัณฑ์ในตำแหน่งและลำดับนี้แล้ว",
            )}
          </label>
          <ErrorNotice message={op.error} />
          {uncertain && (
            <p role="status" className="text-sm text-muted">
              {tr(
                "Retry the same assignment to recover its result. The package list is held until the result is known.",
                "ลองคำสั่งจัดเก็บเดิมเพื่อกู้ผล รายการบรรจุภัณฑ์ถูกล็อกจนทราบผล",
              )}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={op.busy || uncertain}
              onClick={() => setReview(false)}
            >
              {tr("Back to edit", "กลับไปแก้ไข")}
            </Button>
            <Button
              disabled={op.busy || !physical || !valid}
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

type ChecklistItem = "packages" | "fill" | "location";

/**
 * Each unmet prerequisite of the review links to the input that resolves it.
 * The physical placement is still confirmed once, in the review itself.
 */
function AssignmentChecklist({
  count,
  invalidFill,
  location,
  labels,
  onFix,
}: {
  readonly count: number;
  readonly invalidFill: string | undefined;
  readonly location: string | undefined;
  readonly labels: Readonly<
    Record<
      | "title"
      | "packages"
      | "packagesMissing"
      | "fillReady"
      | "fillMissing"
      | "location"
      | "locationMissing",
      string
    >
  >;
  readonly onFix: (item: ChecklistItem) => void;
}) {
  const titleId = useId();
  const items: { id: ChecklistItem; done: boolean; label: string }[] = [
    {
      id: "packages",
      done: count > 0,
      label: count > 0 ? labels.packages : labels.packagesMissing,
    },
    ...(count > 0
      ? [
          {
            id: "fill" as const,
            done: !invalidFill,
            label: invalidFill ? labels.fillMissing : labels.fillReady,
          },
        ]
      : []),
    {
      id: "location",
      done: Boolean(location),
      label: location ? labels.location : labels.locationMissing,
    },
  ];
  return (
    <div>
      <h2 id={titleId} className="text-sm font-semibold">
        {labels.title}
      </h2>
      <ul aria-labelledby={titleId} className="mt-1 space-y-1 text-sm">
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-2">
            {item.done ? (
              <CheckCircle2
                aria-hidden="true"
                className="size-4 shrink-0 text-success"
              />
            ) : (
              <CircleDashed
                aria-hidden="true"
                className="size-4 shrink-0 text-warning"
              />
            )}
            {item.done ? (
              <span>{item.label}</span>
            ) : (
              <button
                type="button"
                className="min-h-touch text-start text-link underline-offset-4 hover:underline dense:min-h-control"
                onClick={() => onFix(item.id)}
              >
                {item.label}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What a physical placement confirmation covers. */
function physicalReviewKey(
  units: readonly { id: string; version: unknown; fill: string }[],
  location: { zoneId?: unknown; version?: unknown } | undefined,
) {
  return JSON.stringify([
    units.map((unit) => [unit.id, unit.version, unit.fill.trim()]),
    location?.zoneId ?? null,
    location?.version ?? null,
  ]);
}
