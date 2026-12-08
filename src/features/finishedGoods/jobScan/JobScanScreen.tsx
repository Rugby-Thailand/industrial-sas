"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import {
  Camera,
  CheckCircle2,
  CircleAlert,
  Keyboard,
  MapPin,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  customerWorkspacePath,
  FG_PATH,
  jobScanRecordsPath,
} from "@/lib/navigation";
import { useQueryParams } from "@/lib/deepLink";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { useEffectiveWarehouse } from "@/lib/workspace/useEffectiveWarehouse";
import { updateBrowserQuery } from "@/lib/browser/history";
import { warehouseLabel } from "@/lib/workspace/workspace";
import { Notice } from "@/components/ui/Notice";
import { SelectControl } from "@/components/ui/SelectControl";
import { api } from "../../../../convex/_generated/api";
import { NAVIGATION_PERMISSION } from "../../../../convex/model/authorization/navigationPermissions";
import { normalizeCustomerName } from "../../../../convex/model/customers/customers";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { QueryGate } from "@/components/system/QueryGate";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/components/ui/PageContainer";
import { Panel } from "@/components/ui/Panel";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { Link } from "@/i18n/navigation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { writeFailure } from "@/lib/convex/mutationOutcome";
import { UploadLimitError } from "./acquisition";
import {
  ErrorNotice,
  Heading,
  Loading,
  useCanManage,
  useDraftKey,
  useOperation,
  ViewOnlyNotice,
} from "../shared";
import { BarcodeCameraBox } from "../BarcodeCameraBox";
import { AcquisitionModes } from "./AcquisitionModes";
import { LocationPicker } from "./LocationPicker";
import { usePhotoSelection } from "./usePhotoSelection";
import { PhotoCapture } from "./PhotoCapture";
import { ScanProgress } from "./ScanProgress";
import { TicketCard, type TicketCardHandle } from "./TicketCard";
import { TicketFieldScanner } from "./TicketFieldScanner";
import { toDataUrl } from "./imageDataUrl";
import { useJobScanAcquisition } from "./useJobScanAcquisition";
import { prepareJobTicketPhoto } from "./prepareJobTicketPhoto";
import {
  MAX_JOB_SCAN_ITEMS,
  applyBarcode,
  applyImageBarcodes,
  classifyTicketBarcode,
  describeIntake,
  isComplete,
  ticketFieldError,
  duplicateTicketKeys,
  newTicket,
  toPayload,
  pickedLocationPayload,
  type PickedLocation,
  type TicketDraft,
  type TicketCodeField,
  type TicketIntake,
  ticketBarcodeError,
  undoIntake,
} from "./ticketDraft";

type FieldScanTarget = {
  key: string;
  field: TicketCodeField;
  value: string;
  index: number;
};

const photoNeedsDecision = (ticket: TicketDraft) =>
  ticket.uploadState === "failed" ||
  ticket.uploadState === "unavailable" ||
  ticket.uploadState === "uploading";

const PHOTO_UPLOAD_TIMEOUT_MS = 30_000;

async function uploadTicketPhoto(
  url: string,
  image: File,
  signal: AbortSignal,
) {
  // Some supported browsers lack AbortSignal.any() or .timeout().
  signal.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(
    () =>
      controller.abort(
        new DOMException("Photo upload timed out", "TimeoutError"),
      ),
    PHOTO_UPLOAD_TIMEOUT_MS,
  );
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": image.type },
      body: image,
      signal: controller.signal,
    });
    if (!response.ok)
      throw new Error(`Photo upload failed (${response.status})`);
    const { storageId } = (await response.json()) as { storageId: string };
    return storageId;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}

export function JobScanScreen({
  requestedWarehouseId,
}: {
  requestedWarehouseId?: string;
} = {}) {
  const queryWarehouseId = useQueryParams().get("warehouseId") ?? undefined;
  const effectiveRequestedWarehouseId =
    queryWarehouseId ?? requestedWarehouseId;
  const scope = useDraftKey("fg-job-scan");
  if (!scope) return <Loading />;
  return (
    <QueryGate scope="WAREHOUSE">
      {(activeWarehouseId) => (
        <JobScanWarehouseView
          key={effectiveRequestedWarehouseId ?? ""}
          scope={scope}
          activeWarehouseId={activeWarehouseId}
          {...(effectiveRequestedWarehouseId
            ? { requestedWarehouseId: effectiveRequestedWarehouseId }
            : {})}
        />
      )}
    </QueryGate>
  );
}

function JobScanWarehouseView({
  scope,
  activeWarehouseId,
  requestedWarehouseId,
}: {
  scope: string;
  activeWarehouseId: string;
  requestedWarehouseId?: string;
}) {
  const t = useTranslations("JobScan");
  const { warehouses, selectWarehouse } = useWorkspace();
  const fieldId = useId();
  const [explicitWarehouseId, setExplicitWarehouseId] = useState<
    string | undefined
  >(undefined);
  const targetRequestedId = explicitWarehouseId ?? requestedWarehouseId;
  const isRequestedAuthorized =
    !targetRequestedId ||
    warehouses.some((warehouse) => warehouse.id === targetRequestedId);

  const { warehouseId } = useEffectiveWarehouse(
    activeWarehouseId,
    isRequestedAuthorized ? targetRequestedId : undefined,
  );

  if (targetRequestedId && !isRequestedAuthorized) {
    return (
      <PageContainer size="form">
        <Heading title={t("title")} backFallbackHref={FG_PATH} />
        <Notice
          tone="warning"
          role="alert"
          title={t("requestedWarehouseUnavailableTitle")}
          body={t("requestedWarehouseUnavailableBody")}
          testId="job-scan-requested-warehouse-unavailable"
          action={
            warehouses.length > 0 ? (
              <div className="flex w-full min-w-0 flex-col gap-1.5 sm:max-w-sm">
                <label
                  htmlFor={fieldId}
                  className="text-sm font-medium text-text"
                >
                  {t("requestedWarehouseChoose")}
                </label>
                <SelectControl
                  id={fieldId}
                  value=""
                  onValueChange={(nextWarehouseId) => {
                    setExplicitWarehouseId(nextWarehouseId);
                    selectWarehouse(nextWarehouseId);
                    updateBrowserQuery((query) =>
                      query.set("warehouseId", nextWarehouseId),
                    );
                  }}
                  placeholder={t("requestedWarehouseChoose")}
                  emptyLabel={t("requestedWarehouseUnavailableTitle")}
                  testId="job-scan-destination-warehouse-select"
                  options={warehouses.map((warehouse) => ({
                    value: warehouse.id,
                    label: warehouseLabel(warehouse),
                  }))}
                />
              </div>
            ) : undefined
          }
        />
      </PageContainer>
    );
  }

  return (
    <JobScanWorkflow
      key={`${scope}:${warehouseId}`}
      warehouseId={warehouseId}
    />
  );
}

export function LocationSummary({
  code,
  name,
  mapped,
}: {
  code: string;
  name?: string | undefined;
  mapped: boolean;
}) {
  const t = useTranslations("JobScan");
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      <MapPin className="size-4 shrink-0 text-muted" aria-hidden="true" />
      <span className="font-mono font-semibold break-all">{code}</span>
      <StatusBadge
        tone={mapped ? "success" : "warning"}
        label={mapped ? t("mapped") : t("unmapped")}
      />
      {name && name !== code && (
        <span className="w-full truncate pl-6 text-sm text-muted">{name}</span>
      )}
    </span>
  );
}

function useScanCustomer() {
  const customerId = useQueryParams().get("customer");
  const { navigationPermissions } = useWorkspace();
  const shouldLookup =
    !!customerId &&
    /^[A-Za-z0-9_-]{1,64}$/.test(customerId) &&
    navigationPermissions.includes(NAVIGATION_PERMISSION.customers);
  const outcome = useQuery(
    api.customers.catalogue.getCustomer,
    shouldLookup ? { customerId } : "skip",
  );
  const customer = shouldLookup && outcome?.ok ? outcome.value : null;
  return {
    pending: shouldLookup && outcome === undefined,
    customer:
      customer?.status === "ACTIVE"
        ? {
            customerId: customer.customerId,
            name: customer.name,
            code: customer.code,
            normalizedName: normalizeCustomerName(customer.name),
          }
        : undefined,
  };
}

function JobScanWorkflow({ warehouseId }: { warehouseId: string }) {
  const t = useTranslations("JobScan");
  const canManage = useCanManage();
  const { customer: scanCustomer, pending: loadingScanCustomer } =
    useScanCustomer();
  // Tickets are not persisted, so neither are their save IDs (see module map).
  const operation = useOperation();
  const beginUpload = useMutation(fgRefs.beginTicketUpload);
  const extract = useAction(fgRefs.extractJobTicket);
  const save = useMutation(fgRefs.saveJobScans);
  const finishUpload = useMutation(fgRefs.finishTicketUpload);
  const [location, setLocation] = useState<PickedLocation>();
  const [tickets, setTicketState] = useState<TicketDraft[]>([]);
  const [savedCount, setSavedCount] = useState(0);
  const scanCodeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Restore focus when the Save button disappears, unless the user moved it.
    if (savedCount > 0 && document.activeElement === document.body)
      scanCodeButton.current?.focus();
  }, [savedCount]);
  const cards = useRef(new Map<string, TicketCardHandle>());
  const ticketsRef = useRef<TicketDraft[]>([]);
  function setTickets(
    change: TicketDraft[] | ((current: TicketDraft[]) => TicketDraft[]),
  ) {
    ticketsRef.current =
      typeof change === "function" ? change(ticketsRef.current) : change;
    setTicketState(ticketsRef.current);
    if (ticketsRef.current.length > 0) setSavedCount(0);
  }
  const photos = usePhotoSelection(MAX_JOB_SCAN_ITEMS - tickets.length);
  const [panel, setPanel] = useState<"PHOTO" | "BARCODE" | null>(null);
  const panelRef = useRef<typeof panel>(null);
  const [intakeEpoch, setIntakeEpoch] = useState(0);
  const liveIntakeEpoch = useRef(0);
  const panelOpener = useRef<HTMLButtonElement>(null);
  const fieldScanOpener = useRef<HTMLButtonElement>(null);
  const lastPanel = useRef<"PHOTO" | "BARCODE">("PHOTO");
  const [fieldScan, setFieldScan] = useState<FieldScanTarget | null>(null);
  const fieldScanRef = useRef<FieldScanTarget | null>(null);
  const lastFieldScan = useRef<FieldScanTarget | null>(null);
  const [fieldScanEpoch, retireFieldScan] = useState(0);
  const [feedback, setFeedback] = useState<string>();
  // The ticket the last barcode-panel intake wrote, shown above the camera.
  // It is also the one-step undo; any other ticket change clears it.
  const [lastWrite, setLastWrite] = useState<TicketIntake>();
  // Codes just undone stay ignored until a different code is written, so the
  // still-visible label is not re-added by the continuous camera.
  const undoneCodes = useRef(new Set<string>());
  const saving = operation.busy;
  // Stop late camera/file callbacks synchronously, before React commits busy UI.
  const acquisitionBlocked = useRef(false);
  const [reviewedDuplicates, setReviewedDuplicates] = useState("");
  const duplicateKeys = duplicateTicketKeys(tickets);
  const duplicateFingerprint = JSON.stringify(
    tickets
      .filter((ticket) => duplicateKeys.includes(ticket.key))
      .map((ticket) => [ticket.key, ticket.values]),
  );
  const duplicatesReviewed = reviewedDuplicates === duplicateFingerprint;
  const acquisition = useJobScanAcquisition({
    prepare: prepareJobTicketPhoto,
    toDataUrl,
    extract: (imageUrl, images) =>
      extract({ warehouseId, imageUrl, ...images }),
    upload: async (image, attempt) => {
      if (!attempt.storageId) {
        if (attempt.signal.aborted) return;
        const intent = await beginUpload({ warehouseId });
        if (!intent.ok || attempt.signal.aborted) return;
        if (intent.value.status === "limited")
          throw new UploadLimitError(intent.value.retryAt);
        attempt.assetId = intent.value.assetId;
        attempt.storageId = await uploadTicketPhoto(
          intent.value.uploadUrl,
          image,
          attempt.signal,
        );
      }
      if (!attempt.assetId || !attempt.storageId || attempt.signal.aborted)
        return;
      // Idempotent: a retry after a lost answer binds the same stored file.
      const result = await finishUpload({
        warehouseId,
        assetId: attempt.assetId,
        storageId: attempt.storageId,
      });
      if (!result.ok) throw new Error("Photo upload unavailable");
      if (result.value === null) {
        delete attempt.assetId;
        delete attempt.storageId;
      }
      return result.value ?? undefined;
    },
    createObjectURL: (file) => URL.createObjectURL(file),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    addTicket: (ticket) => setTickets((current) => [...current, ticket]),
    updateTicket: (key, change) => update(key, change),
    onUploadError: (error) => console.error("Job ticket upload failed", error),
  });
  const releasePreview = (ticket: TicketDraft) =>
    acquisition.release(ticket.key);
  // Captured tickets survive in-app links, Back and search unless discarded;
  // a save in flight must finish first.
  function closeFieldScan() {
    fieldScanRef.current = null;
    setFieldScan(null);
  }
  function changePanel(next: typeof panel) {
    closeFieldScan();
    setFeedback(undefined);
    setLastWrite(undefined);
    undoneCodes.current.clear();
    panelRef.current = next;
    if (next) lastPanel.current = next;
    setPanel(next);
  }
  const locationStep = useWorkflowStep(
    "jobScanStep",
    `job-scan:${warehouseId}`,
    Boolean(location),
    () => {
      changePanel(null);
      setSavedCount(0);
      acquisitionBlocked.current = false;
    },
    { blocked: saving },
  );
  const draft = useNavigationDraft({
    workflowScope: `job-scan:${warehouseId}`,
    dirty: tickets.length > 0 || photos.photos.length > 0,
    pending: saving,
    discard: () => {
      tickets.forEach(releasePreview);
      setTickets([]);
      photos.clear();
      changePanel(null);
    },
  });

  const update = (key: string, change: (ticket: TicketDraft) => TicketDraft) =>
    setTickets((current) =>
      current.map((ticket) => (ticket.key === key ? change(ticket) : ticket)),
    );

  function openFieldScan(
    ticket: TicketDraft,
    field: TicketCodeField,
    index: number,
    opener: HTMLButtonElement,
  ) {
    if (acquisitionBlocked.current || !canManage || ticket.status !== "ready")
      return;
    changePanel(null);
    fieldScanOpener.current = opener;
    const target = {
      key: ticket.key,
      field,
      value: ticket.values[field] ?? "",
      index,
    };
    fieldScanRef.current = target;
    lastFieldScan.current = target;
    setFieldScan(target);
  }
  function restoreFieldScan() {
    const target = lastFieldScan.current;
    if (!target || acquisitionBlocked.current) {
      retireFieldScan((epoch) => epoch + 1);
      return;
    }
    const index = ticketsRef.current.findIndex(
      (ticket) => ticket.key === target.key,
    );
    const ticket = ticketsRef.current[index];
    if (
      ticket?.status !== "ready" ||
      (ticket.values[target.field] ?? "") !== target.value
    ) {
      retireFieldScan((epoch) => epoch + 1);
      return;
    }
    const restored = { ...target, index };
    fieldScanRef.current = restored;
    setFieldScan(restored);
  }
  function applyFieldScan(target: FieldScanTarget, code: string) {
    if (
      acquisitionBlocked.current ||
      !canManage ||
      fieldScanRef.current !== target
    )
      return;
    closeFieldScan();
    update(target.key, (row) => {
      // A changed or removed target must never fall back to another ticket.
      if (
        row.status !== "ready" ||
        (row.values[target.field] ?? "") !== target.value
      )
        return row;
      return {
        ...row,
        values: { ...row.values, [target.field]: code },
        aiFields: row.aiFields.filter((field) => field !== target.field),
      };
    });
    setFeedback(t("barcodeAdded", { field: t(target.field), code }));
  }

  function onPhoto(file: File) {
    if (
      acquisitionBlocked.current ||
      ticketsRef.current.length >= MAX_JOB_SCAN_ITEMS
    )
      return;
    return acquisition.acquire(file);
  }

  function acceptsIntake(mode: "PHOTO" | "BARCODE") {
    return (
      !acquisitionBlocked.current &&
      intakeEpoch === liveIntakeEpoch.current &&
      panelRef.current === mode
    );
  }

  function onBarcode(code: string) {
    if (!acceptsIntake("BARCODE")) return;
    const value = code.trim();
    const field = classifyTicketBarcode(value);
    const problem = ticketBarcodeError(field, value);
    if (problem) {
      setFeedback(t(problem));
      return;
    }
    if (undoneCodes.current.has(value)) {
      setFeedback(t("scanUndoneIgnored"));
      return;
    }
    const current = ticketsRef.current;
    const next = applyBarcode(current, value);
    if (!next.written) {
      setFeedback(t("groupLimit", { max: MAX_JOB_SCAN_ITEMS }));
      return;
    }
    undoneCodes.current.clear();
    setTickets(next.tickets);
    setLastWrite(describeIntake(current, next.tickets, next.written));
    setFeedback(undefined);
  }

  function undoLastScan() {
    const intake = lastWrite;
    if (!intake || acquisitionBlocked.current || panelRef.current !== "BARCODE")
      return;
    const current = ticketsRef.current;
    const number = current.findIndex((ticket) => ticket.key === intake.key) + 1;
    const next = undoIntake(current, intake);
    setLastWrite(undefined);
    if (!next) {
      setFeedback(t("scanUndoUnavailable"));
      return;
    }
    setTickets(next);
    undoneCodes.current = new Set(Object.values(intake.codes));
    setFeedback(t("scanUndone", { number }));
  }

  function onImageCodes(codes: string[]) {
    if (!acceptsIntake("BARCODE")) return;
    const values = codes.map((code) => code.trim());
    for (const code of values) {
      const field = classifyTicketBarcode(code);
      const problem = ticketBarcodeError(field, code);
      if (problem) {
        setFeedback(t(problem));
        return;
      }
    }
    // Compute the whole acquisition before enforcing capacity. Applying a cap
    // per code would silently retain only part of an oversized image group.
    const current = ticketsRef.current;
    const next = applyImageBarcodes(current, values, Infinity);
    if (next.tickets.length > MAX_JOB_SCAN_ITEMS) {
      setFeedback(t("groupLimit", { max: MAX_JOB_SCAN_ITEMS }));
      return;
    }
    // A chosen image is explicit, so it may re-add a just-undone code.
    if (next.written) undoneCodes.current.clear();
    setTickets(next.tickets);
    setLastWrite(
      next.written && describeIntake(current, next.tickets, next.written),
    );
    setFeedback(t("barcodeImageRead"));
  }

  async function submit() {
    // Acquisition can update the live group before React commits its render.
    const currentTickets = ticketsRef.current;
    const currentDuplicates = duplicateTicketKeys(currentTickets);
    const currentFingerprint = JSON.stringify(
      currentTickets
        .filter((ticket) => currentDuplicates.includes(ticket.key))
        .map((ticket) => [ticket.key, ticket.values]),
    );
    if (
      photos.getFiles().length > 0 ||
      !location ||
      acquisitionBlocked.current ||
      !currentTickets.length ||
      currentTickets.length > MAX_JOB_SCAN_ITEMS ||
      currentTickets.some(
        (ticket) =>
          ticket.status === "reading" ||
          photoNeedsDecision(ticket) ||
          !isComplete(ticket) ||
          ticketFieldError(ticket),
      ) ||
      (currentDuplicates.length > 0 &&
        reviewedDuplicates !== currentFingerprint)
    )
      return;
    const mappedLocation = pickedLocationPayload(location);
    const payload = {
      warehouseId,
      locationText: location.text,
      ...(mappedLocation ? { location: mappedLocation } : {}),
      items: currentTickets.map(toPayload),
    };
    acquisitionBlocked.current = true;
    closeFieldScan();
    const result = await operation.run(
      async () => {
        const outcome = await save({
          ...payload,
          // Convex keeps sent mutations pending across reconnects. A payload-keyed
          // ID replays an identical retry and lets an edited batch mint anew.
          requestId: operation.request(
            `save:${JSON.stringify(payload)}`,
            "ephemeral",
          ),
        });
        const failure = writeFailure(outcome);
        if (!failure) return outcome;
        if (
          failure.kind === "refusal" &&
          failure.code === "ATTACHMENT_INVALID"
        ) {
          const index = failure.field?.match(
            /^items\.(\d+)\.imageAssetId$/,
          )?.[1];
          const ticket =
            index === undefined ? undefined : currentTickets[Number(index)];
          if (ticket?.imageAssetId)
            update(ticket.key, (row) => {
              const draft: TicketDraft = { ...row, uploadState: "unavailable" };
              delete draft.imageAssetId;
              delete draft.imageUrl;
              return draft;
            });
        }
        throw failure;
      },
      () => {
        // Current completion only: a stale or unmounted save changes nothing.
        operation.clearRequests();
        currentTickets.forEach(releasePreview);
        draft.settle();
        setTickets([]);
        photos.clear();
        setReviewedDuplicates("");
        changePanel(null);
        // Retire the saved batch's cameras, including callbacks still in flight.
        setIntakeEpoch(++liveIntakeEpoch.current);
        lastFieldScan.current = null;
        retireFieldScan((epoch) => epoch + 1);
        // The chosen location owns the workflow step. Saving a batch keeps
        // that step active after the operation settles the pending guard.
        operation.complete(() => {
          acquisitionBlocked.current = false;
          setSavedCount(currentTickets.length);
        });
      },
    );
    if (result === null) acquisitionBlocked.current = false;
  }

  if (!canManage) return <ViewOnlyNotice />;

  if (!location || !locationStep.active)
    return (
      <PageContainer size="form">
        <Heading
          backFallbackHref={FG_PATH}
          title={t("locationStepTitle")}
          description={t("locationStepHint")}
        />
        {scanCustomer && (
          <p className="text-sm text-muted">
            {t("customerContext", scanCustomer)}
          </p>
        )}
        <LocationPicker
          warehouseId={warehouseId}
          onPick={(value) => {
            setLocation(value);
            locationStep.enter();
          }}
          canReadImage={canManage}
          presentation="jobScan"
        />
      </PageContainer>
    );

  const reading = tickets.some((ticket) => ticket.status === "reading");
  const blocker = saveBlocker();
  /** What stops saving, naming the tickets to fix and where to go. */
  function saveBlocker(): {
    text: string;
    jump?: {
      selector: string;
      block: ScrollLogicalPosition;
      invalidTicketKey?: string;
    };
    jumpLabel?: string;
  } | null {
    if (photos.photos.length) return { text: t("sendPhotosFirst") };
    if (reading) return { text: t("waitReading") };
    // AI fields arrive before the photo is stored; uploading needs no decision.
    if (tickets.some((ticket) => ticket.uploadState === "uploading"))
      return { text: t("waitPhotoUpload") };
    const named = (
      message:
        "saveBlockedTickets" | "invalidFieldTickets" | "photoDecisionRequired",
      rows: TicketDraft[],
    ) => {
      if (!rows.length) return null;
      const first = tickets.indexOf(rows[0]!);
      return {
        text: t(message, { count: rows.length, numbers: ticketNumbers(rows) }),
        // A ticket can be taller than the space above the save bar, so
        // align its top (number and required fields) rather than its centre.
        jump: {
          selector: `[data-ticket-key="${rows[0]!.key}"]`,
          block: "start" as const,
          ...(message === "invalidFieldTickets"
            ? { invalidTicketKey: rows[0]!.key }
            : {}),
        },
        jumpLabel: t("goToTicket", { number: first + 1 }),
      };
    };
    const photoDecision = named(
      "photoDecisionRequired",
      tickets.filter(photoNeedsDecision),
    );
    if (photoDecision) return photoDecision;
    const incomplete = named(
      "saveBlockedTickets",
      tickets.filter((ticket) => !isComplete(ticket)),
    );
    if (incomplete) return incomplete;
    const invalid = named(
      "invalidFieldTickets",
      tickets.filter((ticket) => ticketFieldError(ticket) !== null),
    );
    if (invalid) return invalid;
    if (duplicateKeys.length > 0 && !duplicatesReviewed)
      return {
        text: t("duplicateTicketsNamed", {
          numbers: ticketNumbers(
            tickets.filter((ticket) => duplicateKeys.includes(ticket.key)),
          ),
        }),
        jump: { selector: "[data-duplicate-review]", block: "center" },
        jumpLabel: t("goToDuplicateReview"),
      };
    return null;
  }
  function ticketNumbers(rows: readonly TicketDraft[]) {
    const numbers = rows.map((row) => tickets.indexOf(row) + 1);
    return numbers.length > 5
      ? `${numbers.slice(0, 5).join(", ")} +${numbers.length - 5}`
      : numbers.join(", ");
  }
  function jumpTo(
    selector: string | HTMLElement,
    block: ScrollLogicalPosition,
  ) {
    const target =
      typeof selector === "string"
        ? document.querySelector<HTMLElement>(selector)
        : selector;
    target?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
      block,
    });
    target?.focus({ preventScroll: true });
  }

  const mapped = Boolean(location.locationId || location.zoneId);
  const locationCode = location.code ?? location.text;
  const place = [
    location.buildingName,
    location.floorNumber === undefined
      ? undefined
      : t("floorNumber", { number: location.floorNumber }),
    // The code is already the heading; only a distinct name adds information.
    location.name === locationCode ? undefined : location.name,
  ].filter(Boolean);

  return (
    <PageContainer
      size="form"
      {...(tickets.length ? { actionInset: "responsive" as const } : {})}
    >
      <Heading
        backFallbackHref={FG_PATH}
        title={t("palletStepTitle")}
        description={t("palletStepHint")}
      />
      {scanCustomer && (
        <p className="text-sm text-muted">
          {t("customerContext", scanCustomer)}
        </p>
      )}
      <Panel
        padding="compact"
        aria-label={t("location")}
        className="-mt-1 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 sm:flex sm:gap-3"
      >
        {mapped ? (
          <CheckCircle2
            className="size-6 shrink-0 text-success"
            aria-hidden="true"
          />
        ) : (
          <CircleAlert
            className="size-6 shrink-0 text-warning"
            aria-hidden="true"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="font-mono font-semibold break-all">{locationCode}</p>
          {place.length > 0 && (
            <p className="truncate text-sm text-muted">{place.join(" · ")}</p>
          )}
        </div>
        <div className="col-start-2 flex flex-wrap items-center gap-2 sm:contents">
          <StatusBadge
            tone={mapped ? "success" : "warning"}
            label={mapped ? t("mapped") : t("unmapped")}
          />
          <Button
            variant="ghost"
            className="ml-auto shrink-0 px-2 text-link sm:ml-0"
            disabled={saving}
            onClick={locationStep.back}
          >
            {t("change")}
          </Button>
        </div>
      </Panel>

      <Notice
        tone="success"
        testId="job-scan-save-notice"
        className={savedCount > 0 ? "" : "sr-only"}
        title={
          savedCount > 0
            ? t("savedAtLocation", {
                count: savedCount,
                location: locationCode,
              })
            : ""
        }
        action={
          <div className="flex flex-wrap gap-x-3">
            {savedCount > 0 && (
              <Button asChild variant="link" className="px-0">
                <Link
                  href={jobScanRecordsPath({
                    warehouseId,
                    search: location.code ?? "",
                    ...(location.locationId
                      ? { locationId: location.locationId }
                      : {}),
                  })}
                >
                  {t("viewRecords")}
                </Link>
              </Button>
            )}
            {savedCount > 0 && scanCustomer && (
              <Button asChild variant="link" className="px-0">
                <Link
                  href={customerWorkspacePath(scanCustomer.customerId, {
                    section: "jobs",
                  })}
                >
                  {t("viewCustomerJobs")}
                </Link>
              </Button>
            )}
          </div>
        }
      />

      <fieldset
        disabled={saving}
        aria-busy={saving}
        className="min-w-0 space-y-3"
      >
        <p role="status" className="text-sm text-muted">
          {t("groupCapacity", {
            count: tickets.length,
            max: MAX_JOB_SCAN_ITEMS,
            remaining: MAX_JOB_SCAN_ITEMS - tickets.length,
          })}
        </p>
        <AcquisitionModes
          label={t("ticketModes")}
          modes={[
            {
              key: "PHOTO",
              disabled:
                tickets.length >= MAX_JOB_SCAN_ITEMS && !photos.photos.length,
              label: t("photoAi"),
              icon: Camera,
              pressed: panel === "PHOTO",
              onSelect: (event) => {
                panelOpener.current = event.currentTarget;
                changePanel("PHOTO");
              },
            },
            {
              key: "BARCODE",
              buttonRef: scanCodeButton,
              label: t("scanCode"),
              icon: ScanIcon,
              pressed: panel === "BARCODE",
              onSelect: (event) => {
                panelOpener.current = event.currentTarget;
                changePanel("BARCODE");
              },
            },
            {
              key: "MANUAL",
              disabled:
                loadingScanCustomer || tickets.length >= MAX_JOB_SCAN_ITEMS,
              label: t("manual"),
              icon: Keyboard,
              onSelect: () => {
                if (acquisitionBlocked.current) return;
                // Keep collected photos mounted when adding a typed ticket.
                if (panelRef.current !== "PHOTO") changePanel(null);
                setTickets((current) =>
                  current.length >= MAX_JOB_SCAN_ITEMS
                    ? current
                    : [
                        ...current,
                        newTicket(
                          "MANUAL",
                          scanCustomer
                            ? { customer: scanCustomer.name }
                            : undefined,
                        ),
                      ],
                );
              },
            },
          ]}
        />
        <Dialog
          open={panel !== null && !saving}
          backPending={saving}
          backRevocationEpoch={intakeEpoch}
          onOpenChange={(open) => changePanel(open ? lastPanel.current : null)}
        >
          <DialogContent
            size="camera"
            closeLabel={t("closeCamera")}
            onCloseAutoFocus={(event) => {
              const opener = panelOpener.current;
              if (opener?.isConnected && !opener.disabled) {
                event.preventDefault();
                opener.focus();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {t(panel === "PHOTO" ? "photoAi" : "scanCode")}
              </DialogTitle>
              <DialogDescription className="break-words">
                {t("palletStepTitle")} · {locationCode}
              </DialogDescription>
            </DialogHeader>
            {panel === "PHOTO" && (
              <PhotoCapture
                feedback={feedback}
                actions={
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => changePanel("BARCODE")}
                  >
                    {t("scanCode")}
                  </Button>
                }
                selection={photos}
                onSubmit={(files) => {
                  if (!acceptsIntake("PHOTO")) return false;
                  if (
                    ticketsRef.current.length + files.length >
                    MAX_JOB_SCAN_ITEMS
                  ) {
                    setFeedback(t("groupLimit", { max: MAX_JOB_SCAN_ITEMS }));
                    return false;
                  }
                  changePanel(null);
                  // Every photo becomes its own ticket; the AI reads them all at once.
                  files.forEach((file) => void onPhoto(file));
                  return true;
                }}
              />
            )}
            {panel === "BARCODE" && !saving && (
              <BarcodeCameraBox
                mode="PACKAGES"
                imageTarget="TICKET"
                onHeldTicketLabel={(code) => {
                  if (undoneCodes.current.has(code))
                    setFeedback(t("scanUndoneIgnored"));
                }}
                onRepeatTicket={() => undoneCodes.current.clear()}
                onImageCodes={onImageCodes}
                onCode={onBarcode}
                closeControl={false}
                presentation="fullscreen"
                feedback={feedback ?? (lastWrite ? "" : undefined)}
                progress={
                  <ScanProgress
                    tickets={tickets}
                    written={lastWrite}
                    onUndo={undoLastScan}
                  />
                }
                actions={
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={
                        tickets.length >= MAX_JOB_SCAN_ITEMS &&
                        !photos.photos.length
                      }
                      onClick={() => changePanel("PHOTO")}
                    >
                      {t("photoAi")}
                    </Button>
                    <DialogClose asChild>
                      <Button type="button" className="ml-auto">
                        {t("cameraDone")}
                      </Button>
                    </DialogClose>
                  </>
                }
              />
            )}
          </DialogContent>
        </Dialog>
        {feedback && panel === null && !fieldScan && (
          <p role="status" className="text-sm text-success">
            {feedback}
          </p>
        )}
        {tickets.length ? (
          <ol className="space-y-3">
            {tickets.map((ticket, index) => (
              <TicketCard
                ref={(handle) => {
                  if (handle) cards.current.set(ticket.key, handle);
                  else cards.current.delete(ticket.key);
                }}
                key={ticket.key}
                ticket={ticket}
                customerNameMismatch={
                  scanCustomer !== undefined &&
                  Boolean(ticket.values.customer?.trim()) &&
                  normalizeCustomerName(ticket.values.customer ?? "") !==
                    scanCustomer.normalizedName
                }
                duplicate={duplicateKeys.includes(ticket.key)}
                index={index}
                disabled={saving}
                onScan={(field, opener) =>
                  openFieldScan(ticket, field, index, opener)
                }
                onChange={(field, value) => {
                  if (panelRef.current === "BARCODE") changePanel(null);
                  update(ticket.key, (row) => ({
                    ...row,
                    values: { ...row.values, [field]: value },
                    aiFields: row.aiFields.filter((name) => name !== field),
                  }));
                }}
                onFormatChange={(storageFormat) => {
                  // Undo must not discard a change made after the scan.
                  if (lastWrite?.key === ticket.key) setLastWrite(undefined);
                  setTickets((previous) =>
                    previous.map((item) =>
                      item.key === ticket.key
                        ? { ...item, storageFormat }
                        : item,
                    ),
                  );
                }}
                onRetryUpload={() => {
                  if (!acquisitionBlocked.current)
                    void acquisition.retryUpload(ticket.key);
                }}
                onOmitPhoto={() => {
                  if (acquisitionBlocked.current) return;
                  update(ticket.key, (row) => ({
                    ...row,
                    uploadState: "omitted",
                  }));
                }}
                onRemove={() => {
                  if (panelRef.current === "BARCODE") changePanel(null);
                  if (fieldScanRef.current?.key === ticket.key)
                    closeFieldScan();
                  releasePreview(ticket);
                  setTickets((current) =>
                    current.filter((row) => row.key !== ticket.key),
                  );
                }}
              />
            ))}
          </ol>
        ) : (
          !panel && <p className="text-sm text-muted">{t("noTickets")}</p>
        )}
        <TicketFieldScanner
          target={
            fieldScan &&
            !saving &&
            tickets.some(
              (ticket) =>
                ticket.key === fieldScan.key && ticket.status === "ready",
            )
              ? fieldScan
              : null
          }
          openerRef={fieldScanOpener}
          onApply={applyFieldScan}
          onClose={closeFieldScan}
          onRestore={restoreFieldScan}
          revocationEpoch={fieldScanEpoch}
        />
        {duplicateKeys.length > 0 && (
          <label className="flex min-h-11 items-start gap-3 rounded-md border border-warning p-3 text-sm">
            <CheckboxControl
              data-duplicate-review=""
              className="mt-1 shrink-0"
              checked={duplicatesReviewed}
              onChange={(event) =>
                setReviewedDuplicates(
                  event.target.checked ? duplicateFingerprint : "",
                )
              }
            />
            <span>{t("duplicateReview")}</span>
          </label>
        )}
      </fieldset>
      <ErrorNotice message={operation.error} />

      {tickets.length > 0 && (
        <StickyActionBar placement="responsive">
          <div className="mx-auto max-w-3xl">
            <Button
              className="min-h-12 w-full"
              disabled={Boolean(blocker) || saving}
              onClick={() => void submit()}
            >
              {saving ? t("saving") : t("save", { count: tickets.length })}
            </Button>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 text-sm">
              <p role="status" className="min-w-0 text-muted">
                {blocker?.text ?? t("locationNotStock")}
              </p>
              {blocker?.jump && (
                <Button
                  variant="link"
                  className="px-0"
                  onClick={() => {
                    const jump = blocker.jump!;
                    const field = jump.invalidTicketKey
                      ? cards.current
                          .get(jump.invalidTicketKey)
                          ?.revealInvalidField()
                      : undefined;
                    jumpTo(field ?? jump.selector, jump.block);
                  }}
                >
                  {blocker.jumpLabel}
                </Button>
              )}
            </div>
          </div>
        </StickyActionBar>
      )}
    </PageContainer>
  );
}
