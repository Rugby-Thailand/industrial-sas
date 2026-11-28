"use client";

import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useAction, useMutation, useQuery } from "convex/react";
import { Camera, CheckCircle2, Keyboard, MapPin } from "lucide-react";
import { useTranslations } from "next-intl";
import { completeTask } from "@/lib/taskNavigation";
import {
  customerJobScanPath,
  customerWorkspacePath,
  FG_PATH,
  jobScanPath,
  jobScanRecordsPath,
} from "@/lib/navigation";
import { useQueryParams } from "@/lib/deepLink";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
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
import { ScopedWarehouseGate } from "@/components/system/ScopedWarehouseGate";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/components/ui/PageContainer";
import { Panel } from "@/components/ui/Panel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { Link, useRouter } from "@/i18n/navigation";
import { useJobScanDraft } from "./useJobScanDraft";
import { Notice } from "@/components/ui/Notice";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import {
  definiteErrorCode,
  requireWritten,
  WriteOutcomeError,
} from "@/lib/convex/mutationOutcome";
import { useUploadThing } from "@/lib/uploadthing";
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
import { TicketCard } from "./TicketCard";
import { TicketFieldScanner } from "./TicketFieldScanner";
import { toDataUrl } from "./imageDataUrl";
import { useJobScanAcquisition } from "./useJobScanAcquisition";
import { prepareJobTicketPhoto } from "./prepareJobTicketPhoto";
import { DuplicateTicketReview } from "./DuplicateTicketReview";
import { RecentJobLocation, rememberJobLocation } from "./RecentJobLocation";
import {
  MAX_JOB_SCAN_ITEMS,
  REQUIRED_FIELDS,
  applyBarcode,
  applyImageBarcodes,
  classifyTicketBarcode,
  describeIntake,
  isComplete,
  ticketFieldError,
  ticketFieldErrors,
  duplicateTicketGroups,
  duplicateReviewFingerprint,
  editTicketField,
  newTicket,
  toPayload,
  pickedLocationPayload,
  type PickedLocation,
  type TicketDraft,
  type TicketCodeField,
  type TicketField,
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

type TicketIssue = { key: string; field?: TicketField };
type IssueKind = "missing" | "quantity" | "invalid" | "duplicates";
/** Server answers meaning the caller's own pinned group already committed. */
const ALREADY_SAVED = new Set([
  "DRAFT_ALREADY_SAVED",
  "REQUEST_IDENTITY_REUSED",
]);

export const JOB_SCAN_PATH = "/finished-goods/scan";
export const JOB_SCAN_RECORDS_PATH = "/finished-goods/scan/records";

export function JobScanScreen({
  requestedWarehouseId,
}: {
  readonly requestedWarehouseId?: string | undefined;
} = {}) {
  const t = useTranslations("JobScan");
  const scope = useDraftKey("fg-job-scan");
  if (!scope) return <Loading />;
  return (
    <ScopedWarehouseGate
      requestedWarehouseId={requestedWarehouseId}
      noticeSize="form"
      unavailableHeader={
        <PageContainer size="form">
          <Heading backFallbackHref={FG_PATH} title={t("locationStepTitle")} />
        </PageContainer>
      }
    >
      {({ warehouseId, scopedWarehouseId }) => (
        <JobScanWorkflow
          key={`${scope}:${warehouseId}`}
          warehouseId={warehouseId}
          scopedWarehouseId={scopedWarehouseId}
          locationPreferenceKey={`${scope}:recent-location:${warehouseId}`}
        />
      )}
    </ScopedWarehouseGate>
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

function JobScanWorkflow({
  warehouseId,
  scopedWarehouseId,
  locationPreferenceKey,
}: {
  warehouseId: string;
  /** Kept on completion and receipt links so the next step stays bound. */
  scopedWarehouseId: string | undefined;
  locationPreferenceKey: string;
}) {
  const t = useTranslations("JobScan");
  const router = useRouter();
  const canManage = useCanManage();
  const { customer: scanCustomer, pending: loadingScanCustomer } =
    useScanCustomer();
  // Tickets are not persisted, so neither are their save IDs (see module map).
  const operation = useOperation();
  const extract = useAction(fgRefs.extractJobTicket);
  const save = useMutation(fgRefs.saveJobScans);
  const { startUpload } = useUploadThing("jobTicketImage");
  const [location, setLocation] = useState<PickedLocation>();
  const [tickets, setTicketState] = useState<TicketDraft[]>([]);
  // A collapsed editor remembers the issue shown at the time, so a new issue
  // can still open a previously reviewed ticket.
  const [editing, setEditing] = useState<Record<string, true | string>>({});
  const issuePosition = useRef<(TicketIssue & { kind: IssueKind }) | null>(
    null,
  );
  const locationSearch = useRef<HTMLInputElement>(null);
  const ticketsRef = useRef<TicketDraft[]>([]);
  const pinnedSave = useRef<{
    key: string;
    args: Parameters<typeof save>[0];
  } | null>(null);
  function setTickets(
    change: TicketDraft[] | ((current: TicketDraft[]) => TicketDraft[]),
  ) {
    ticketsRef.current =
      typeof change === "function" ? change(ticketsRef.current) : change;
    setTicketState(ticketsRef.current);
    if (reviewedDuplicates.current.size) {
      const currentFingerprints = new Set(
        duplicateTicketGroups(ticketsRef.current).map(
          duplicateReviewFingerprint,
        ),
      );
      const next = new Set(
        [...reviewedDuplicates.current].filter((fingerprint) =>
          currentFingerprints.has(fingerprint),
        ),
      );
      if (next.size !== reviewedDuplicates.current.size) {
        reviewedDuplicates.current = next;
        setReviews(next);
      }
    }
  }
  const photos = usePhotoSelection(MAX_JOB_SCAN_ITEMS - tickets.length);
  const [panel, setPanel] = useState<"PHOTO" | "BARCODE" | null>(null);
  const panelRef = useRef<typeof panel>(null);
  const panelOpener = useRef<HTMLButtonElement>(null);
  const manualFocus = useRef<string | null>(null);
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
  const [saved, setSaved] = useState<{
    count: number;
    location: PickedLocation;
    warehouseId: string;
    /** The save's request ID: the ledger lists exactly this receipt. */
    receipt: string;
    /** This group had already committed under `receipt`; nothing new was saved. */
    alreadySaved?: boolean;
  }>();
  const saving = operation.busy;
  // A dispatched save whose outcome this tab has not seen may have committed:
  // autosave must not turn its tickets into a draft offered after reload.
  const [unconfirmedSave, setUnconfirmedSave] = useState(false);
  // Its group stays locked too: an edited group would mint a new request ID
  // and could save the same physical tickets twice. Only the exact retry
  // ("Save" again) or a definite answer unlocks it.
  const locked = saving || unconfirmedSave;
  // Stop late camera/file callbacks synchronously, before React commits busy UI.
  const acquisitionBlocked = useRef(false);
  const reviewedDuplicates = useRef(new Set<string>());
  const [reviews, setReviews] = useState<ReadonlySet<string>>(() => new Set());
  const duplicateGroups = duplicateTicketGroups(tickets);
  const duplicateKeys = new Set(
    duplicateGroups.flatMap((group) => group.map(({ ticket }) => ticket.key)),
  );

  function reviewDuplicate(fingerprint: string, checked: boolean) {
    const next = new Set(reviewedDuplicates.current);
    if (checked) next.add(fingerprint);
    else next.delete(fingerprint);
    reviewedDuplicates.current = next;
    setReviews(next);
  }

  function invalidateDuplicate(key: string) {
    const group = duplicateTicketGroups(ticketsRef.current).find((members) =>
      members.some(({ ticket }) => ticket.key === key),
    );
    if (!group) return;
    const fingerprint = duplicateReviewFingerprint(group);
    if (reviewedDuplicates.current.has(fingerprint))
      reviewDuplicate(fingerprint, false);
  }
  const acquisition = useJobScanAcquisition({
    prepare: prepareJobTicketPhoto,
    toDataUrl,
    extract: (imageUrl, images) =>
      extract({ warehouseId, imageUrl, ...images }),
    upload: async (image) =>
      (await startUpload([image], { warehouseId }))?.[0]?.serverData,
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
      acquisitionBlocked.current = false;
    },
    { blocked: locked },
  );
  // Opt-in server-side resumable draft (UX-014), off until tenant retention.
  const resumable = useJobScanDraft({
    warehouseId,
    tickets,
    location,
    saving: saving || unconfirmedSave,
  });
  const draft = useNavigationDraft({
    workflowScope: `job-scan:${warehouseId}`,
    dirty: tickets.length > 0 || photos.photos.length > 0,
    pending: saving,
    discard: () => {
      // Discard-and-leave also discards this tab's server draft (fenced).
      resumable.discardForDeparture();
      pinnedSave.current = null;
      setUnconfirmedSave(false);
      tickets.forEach(releasePreview);
      setTickets([]);
      setEditing({});
      photos.clear();
      changePanel(null);
    },
  });

  const update = (key: string, change: (ticket: TicketDraft) => TicketDraft) =>
    setTickets((current) =>
      current.map((ticket) => (ticket.key === key ? change(ticket) : ticket)),
    );

  function removeTicket(ticket: TicketDraft) {
    if (panelRef.current === "BARCODE") changePanel(null);
    if (fieldScanRef.current?.key === ticket.key) closeFieldScan();
    invalidateDuplicate(ticket.key);
    releasePreview(ticket);
    setTickets((current) => current.filter((row) => row.key !== ticket.key));
    setEditing(({ [ticket.key]: _removed, ...remaining }) => remaining);
  }

  function pickLocation(value: PickedLocation) {
    rememberJobLocation(locationPreferenceKey, value);
    setLocation(value);
    locationStep.enter();
  }

  function addManualTicket(focusAfterClose = false) {
    if (
      acquisitionBlocked.current ||
      loadingScanCustomer ||
      ticketsRef.current.length >= MAX_JOB_SCAN_ITEMS
    )
      return;
    const ticket = newTicket(
      "MANUAL",
      scanCustomer ? { customer: scanCustomer.name } : undefined,
    );
    if (focusAfterClose) manualFocus.current = ticket.key;
    // Keep an unsent collection mounted while adding a typed ticket.
    if (panelRef.current !== "PHOTO") changePanel(null);
    if (focusAfterClose) {
      setTickets((current) => [...current, ticket]);
      return;
    }
    flushSync(() => setTickets((current) => [...current, ticket]));
    focusTicket({ key: ticket.key, field: "factoryOrder" });
  }

  function openFieldScan(
    ticket: TicketDraft,
    field: TicketCodeField,
    index: number,
    opener: HTMLButtonElement,
  ) {
    if (acquisitionBlocked.current || !canManage || ticket.status !== "ready")
      return;
    changePanel(null);
    // Closing a successful field scan returns focus to the same mounted editor.
    setEditing((current) => ({ ...current, [ticket.key]: true }));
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
    invalidateDuplicate(target.key);
    update(target.key, (row) => {
      // A changed or removed target must never fall back to another ticket.
      if (
        row.status !== "ready" ||
        (row.values[target.field] ?? "") !== target.value
      )
        return row;
      return editTicketField(row, target.field, code);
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

  function onBarcode(code: string) {
    if (acquisitionBlocked.current || panelRef.current !== "BARCODE") return;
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
    if (acquisitionBlocked.current || panelRef.current !== "BARCODE") return;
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
    if (
      photos.getFiles().length > 0 ||
      !location ||
      acquisitionBlocked.current ||
      !currentTickets.length ||
      currentTickets.length > MAX_JOB_SCAN_ITEMS ||
      currentTickets.some(
        (ticket) =>
          ticket.status === "reading" ||
          ticket.reading === "retrying" ||
          ticket.attachment === "retrying" ||
          !isComplete(ticket) ||
          ticketFieldError(ticket),
      ) ||
      duplicateTicketGroups(currentTickets).some(
        (group) =>
          !reviewedDuplicates.current.has(duplicateReviewFingerprint(group)),
      )
    )
      return;
    const mappedLocation = pickedLocationPayload(location);
    const group = {
      warehouseId,
      locationText: location.text,
      ...(mappedLocation ? { location: mappedLocation } : {}),
      items: currentTickets.map(toPayload),
    };
    acquisitionBlocked.current = true;
    closeFieldScan();
    // The command is pinned on first dispatch: the same group retries with
    // the exact same arguments (including its draft fence) and request ID,
    // even if this tab's draft revision advances meanwhile (for example a
    // first autosave landing after a lost save response). An edited group
    // mints a new command. The request ID is also the receipt identity.
    const groupKey = `save:${JSON.stringify(group)}`;
    if (pinnedSave.current?.key !== groupKey) {
      pinnedSave.current = {
        key: groupKey,
        args: {
          ...group,
          // This tab's own draft is removed in the same transaction, fenced
          // to the generation it wrote; another tab's draft is kept.
          ...(resumable.saveFence() ?? {}),
          requestId: operation.request(groupKey, "ephemeral"),
        },
      };
    }
    const command = pinnedSave.current.args;
    const requestId = command.requestId;
    setUnconfirmedSave(true);
    const result = await operation.run(
      async () => {
        try {
          requireWritten(await save(command));
          return { receipt: requestId, alreadySaved: false };
        } catch (error) {
          // This group already committed: another tab saved the same draft
          // generation, or an exact retry outlived the replay window. That
          // is a definite "saved" answer: the group stays closed.
          if (
            error instanceof WriteOutcomeError &&
            ALREADY_SAVED.has(error.code)
          )
            return {
              receipt: error.requestId ?? requestId,
              alreadySaved: true,
            };
          // Any other definite answer (a refusal, or a thrown server code
          // such as ANONYMOUS) wrote nothing: autosave and editing resume.
          // Only an unknown outcome (no answer) keeps the group held.
          if (definiteErrorCode(error) !== null) setUnconfirmedSave(false);
          throw error;
        }
      },
      ({ receipt, alreadySaved }) => {
        // Current completion only: a stale or unmounted save changes nothing.
        operation.clearRequests();
        pinnedSave.current = null;
        setUnconfirmedSave(false);
        currentTickets.forEach(releasePreview);
        draft.settle();
        resumable.settled();
        setTickets([]);
        setEditing({});
        setSaved({
          count: currentTickets.length,
          location,
          warehouseId: command.warehouseId,
          receipt,
          alreadySaved,
        });
        changePanel(null);
        operation.complete(() => {
          if (scanCustomer)
            completeTask(
              customerJobScanPath(scanCustomer.customerId, scopedWarehouseId),
              router.replace,
            );
          else completeTask(jobScanPath(scopedWarehouseId), router.replace);
        });
      },
    );
    if (result === null) acquisitionBlocked.current = false;
  }

  if (!canManage) return <ViewOnlyNotice />;

  if (saved)
    return (
      <PageContainer size="form">
        <Panel className="space-y-3 text-center">
          <CheckCircle2
            className="mx-auto size-12 text-success"
            aria-hidden="true"
          />
          <h1 className="text-2xl font-semibold">
            {saved.alreadySaved
              ? t("alreadySaved")
              : t("saved", { count: saved.count })}
          </h1>
          {saved.alreadySaved && (
            <p className="text-muted">{t("alreadySavedBody")}</p>
          )}
          <p className="text-muted">
            {t("savedAt", {
              location: saved.location.code ?? saved.location.text,
            })}
          </p>
          {saved.location.buildingName && (
            <p className="text-sm text-muted">
              {saved.location.buildingName}
              {saved.location.floorNumber === undefined
                ? ""
                : ` · ${t("floorNumber", { number: saved.location.floorNumber })}`}
            </p>
          )}
          <p className="text-sm text-muted">{t("locationNotStock")}</p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Button
              className="min-h-12 max-w-full break-words whitespace-normal"
              onClick={() => {
                acquisitionBlocked.current = false;
                setSaved(undefined);
                locationStep.enter();
              }}
            >
              {t("scanMore", {
                location: saved.location.code ?? saved.location.text,
              })}
            </Button>
            <Button asChild variant="outline" className="min-h-12">
              <Link href={jobScanRecordsPath(saved.warehouseId, saved.receipt)}>
                {saved.alreadySaved
                  ? t("viewAlreadySavedRecords")
                  : t("viewSavedRecords", { count: saved.count })}
              </Link>
            </Button>
            {scanCustomer && (
              <Button asChild variant="outline" className="min-h-12">
                <Link
                  href={customerWorkspacePath(scanCustomer.customerId, {
                    section: "jobs",
                    ...(scopedWarehouseId
                      ? { warehouse: scopedWarehouseId }
                      : {}),
                  })}
                >
                  {t("viewCustomerJobs")}
                </Link>
              </Button>
            )}
          </div>
        </Panel>
      </PageContainer>
    );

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
        {resumable.offer && tickets.length === 0 && (
          <Notice
            tone="accent"
            role="status"
            title={t("draft.offer", {
              count: resumable.offer.tickets.length,
              location:
                resumable.offer.location?.code ??
                resumable.offer.location?.text ??
                "—",
            })}
            {...(resumable.offer.photos ||
            resumable.offer.discardFailed ||
            resumable.offer.discardRefused
              ? {
                  body: [
                    resumable.offer.discardFailed
                      ? t("draft.discardUnfinished")
                      : "",
                    resumable.offer.discardRefused
                      ? t("draft.discardRefused")
                      : "",
                    resumable.offer.photos
                      ? t("draft.photos", { count: resumable.offer.photos })
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" "),
                }
              : {})}
            action={
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!resumable.offer.location}
                  onClick={() => {
                    const offer = resumable.offer;
                    if (!offer?.location) return;
                    resumable.restore();
                    setTickets(offer.tickets);
                    pickLocation(offer.location);
                  }}
                >
                  {t("draft.restore")}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void resumable.discard()}
                >
                  {t("draft.discard")}
                </Button>
              </div>
            }
          />
        )}
        <RecentJobLocation
          storageKey={locationPreferenceKey}
          warehouseId={warehouseId}
          onPick={pickLocation}
          onChange={() => locationSearch.current?.focus()}
        />
        <LocationPicker
          warehouseId={warehouseId}
          onPick={pickLocation}
          searchInputRef={locationSearch}
          canReadImage={canManage}
          presentation="jobScan"
        />
      </PageContainer>
    );

  const reading = tickets.some(
    (ticket) =>
      ticket.status === "reading" ||
      ticket.reading === "retrying" ||
      ticket.attachment === "retrying",
  );
  const photoBlocker = photos.photos.length
    ? t("sendPhotosFirst")
    : reading
      ? t("waitReading")
      : undefined;
  const issueGroups: Record<IssueKind, TicketIssue[]> = {
    missing: [],
    quantity: [],
    invalid: [],
    duplicates: [],
  };
  for (const ticket of tickets) {
    if (ticket.status === "reading") continue;
    for (const field of REQUIRED_FIELDS) {
      if (!ticket.values[field]?.trim())
        issueGroups.missing.push({ key: ticket.key, field });
    }
    for (const issue of ticketFieldErrors(ticket)) {
      const kind = issue.code === "FIELD_INVALID" ? "quantity" : "invalid";
      issueGroups[kind].push({ key: ticket.key, field: issue.field });
    }
  }
  for (const group of duplicateGroups) {
    if (reviews.has(duplicateReviewFingerprint(group))) continue;
    for (const { ticket } of group)
      issueGroups.duplicates.push({ key: ticket.key, field: "factoryOrder" });
  }
  const issueKinds = (Object.keys(issueGroups) as IssueKind[]).filter(
    (kind) => issueGroups[kind].length > 0,
  );
  const issueCount = new Set(
    issueKinds.flatMap((kind) => issueGroups[kind].map((issue) => issue.key)),
  ).size;

  function focusTicket({ key, field }: TicketIssue) {
    const row = document.querySelector<HTMLElement>(
      `[data-ticket-key="${key}"]`,
    );
    const target =
      (field &&
        row?.querySelector<HTMLElement>(`[data-ticket-field="${field}"]`)) ||
      row;
    target?.scrollIntoView?.({ block: "start", behavior: "instant" });
    target?.focus({ preventScroll: true });
  }

  function openTicket(issue: TicketIssue) {
    flushSync(() => {
      setEditing((current) => ({ ...current, [issue.key]: true }));
    });
    focusTicket(issue);
  }

  function jumpToIssue(kind: IssueKind, next = false) {
    const issues = issueGroups[kind];
    if (!issues.length) return;
    const previous = issuePosition.current;
    const index =
      next && previous?.kind === kind
        ? issues.findIndex(
            (issue) =>
              issue.key === previous.key && issue.field === previous.field,
          )
        : -1;
    const issue = issues[(index + 1) % issues.length]!;
    issuePosition.current = { kind, ...issue };
    openTicket(issue);
  }

  const mapped = Boolean(location.locationId || location.zoneId);
  const locationCode = location.code ?? location.text;
  const place = [
    location.buildingName,
    location.floorNumber === undefined
      ? undefined
      : t("floorNumber", { number: location.floorNumber }),
  ]
    .filter(Boolean)
    .join(" · ");
  const distinctName =
    location.name === locationCode ? undefined : location.name;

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
      <div
        role="group"
        aria-label={t("location")}
        className="flex items-start gap-2 border-y border-border py-1.5"
      >
        <MapPin
          className="mt-2 size-4 shrink-0 text-muted"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1 py-1.5 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="font-mono font-semibold wrap-anywhere">
              {locationCode}
            </span>
            {place && <span className="wrap-anywhere text-muted">{place}</span>}
            <span className={mapped ? "sr-only" : "font-medium text-warning"}>
              {t(mapped ? "mapped" : "unmapped")}
            </span>
          </div>
          {distinctName && (
            <details>
              <summary className="min-h-11 cursor-pointer content-center text-xs text-link">
                {t("locationDetails")}
              </summary>
              <p className="wrap-anywhere text-muted">{distinctName}</p>
            </details>
          )}
        </div>
        <Button
          variant="ghost"
          className="min-h-11 shrink-0 px-2 text-link"
          disabled={locked}
          onClick={locationStep.back}
        >
          {t("change")}
        </Button>
      </div>

      <fieldset
        disabled={locked}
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
          layout="intake"
          modes={[
            {
              key: "BARCODE",
              label: t("scanCode"),
              icon: ScanIcon,
              variant: "default",
              pressed: panel === "BARCODE",
              onSelect: (event) => {
                panelOpener.current = event.currentTarget;
                changePanel("BARCODE");
              },
            },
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
              key: "MANUAL",
              disabled:
                loadingScanCustomer || tickets.length >= MAX_JOB_SCAN_ITEMS,
              label: t("addManually"),
              icon: Keyboard,
              variant: "ghost",
              onSelect: () => addManualTicket(),
            },
          ]}
        />
        <Dialog
          open={panel !== null && !locked}
          backPending={saving}
          onOpenChange={(open) => changePanel(open ? lastPanel.current : null)}
        >
          <DialogContent
            size="camera"
            closeLabel={t("closeCamera")}
            onCloseAutoFocus={(event) => {
              if (manualFocus.current) {
                const key = manualFocus.current;
                manualFocus.current = null;
                event.preventDefault();
                focusTicket({ key, field: "factoryOrder" });
                return;
              }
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
                  if (
                    acquisitionBlocked.current ||
                    panelRef.current !== "PHOTO"
                  )
                    return false;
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
            {panel === "BARCODE" && !locked && (
              <BarcodeCameraBox
                mode="PACKAGES"
                imageTarget="TICKET"
                preferCameraFallback
                onImageCodes={onImageCodes}
                {...(loadingScanCustomer || tickets.length >= MAX_JOB_SCAN_ITEMS
                  ? {}
                  : { onTypeCode: () => addManualTicket(true) })}
                onCode={onBarcode}
                closeControl={false}
                presentation="fullscreen"
                aim={t("aimTicket")}
                latest={
                  lastWrite
                    ? Object.values(lastWrite.codes).join(" · ") || undefined
                    : undefined
                }
                connectedReader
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
        <DuplicateTicketReview
          groups={duplicateGroups}
          reviews={reviews}
          onReview={reviewDuplicate}
          onJump={(key) => openTicket({ key, field: "factoryOrder" })}
          onRemove={(ticket) => flushSync(() => removeTicket(ticket))}
        />
        {tickets.length ? (
          <ol className="space-y-3">
            {tickets.map((ticket, index) => {
              const duplicate = duplicateKeys.has(ticket.key);
              const exception = [
                !isComplete(ticket) && "missing",
                ticketFieldError(ticket)?.field,
                duplicate && "duplicate",
                ticket.status === "reading" && "reading",
                ticket.notice !== "aiFilled" &&
                  ticket.notice !== "aiMock" &&
                  ticket.notice,
              ]
                .filter(Boolean)
                .join(":");
              const preference = editing[ticket.key];
              const expanded =
                preference === true ||
                (Boolean(exception) && preference !== exception);
              return (
                <TicketCard
                  key={ticket.key}
                  ticket={ticket}
                  customerNameMismatch={
                    scanCustomer !== undefined &&
                    Boolean(ticket.values.customer?.trim()) &&
                    normalizeCustomerName(ticket.values.customer ?? "") !==
                      scanCustomer.normalizedName
                  }
                  duplicate={duplicate}
                  expanded={expanded}
                  onToggle={() =>
                    setEditing((current) => ({
                      ...current,
                      [ticket.key]: expanded ? exception : true,
                    }))
                  }
                  index={index}
                  disabled={locked}
                  onScan={(field, opener) =>
                    openFieldScan(ticket, field, index, opener)
                  }
                  onChange={(field, value) => {
                    if (panelRef.current === "BARCODE") changePanel(null);
                    invalidateDuplicate(ticket.key);
                    setEditing((current) => ({
                      ...current,
                      [ticket.key]: true,
                    }));
                    update(ticket.key, (row) =>
                      editTicketField(row, field, value),
                    );
                  }}
                  onFormatChange={(storageFormat) => {
                    if (lastWrite?.key === ticket.key) setLastWrite(undefined);
                    invalidateDuplicate(ticket.key);
                    update(ticket.key, (row) => ({ ...row, storageFormat }));
                  }}
                  onRemove={() => removeTicket(ticket)}
                  onRetryReading={() =>
                    void acquisition.retryReading(ticket.key)
                  }
                  onRetryAttachment={() =>
                    void acquisition.retryAttachment(ticket.key)
                  }
                  onAttachPhoto={(file) =>
                    void acquisition.attachPhoto(ticket.key, file)
                  }
                />
              );
            })}
          </ol>
        ) : (
          !panel && <p className="text-sm text-muted">{t("noTickets")}</p>
        )}
        <TicketFieldScanner
          target={
            fieldScan &&
            !locked &&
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
      </fieldset>
      <ErrorNotice message={operation.error} />
      {resumable.conflict && (
        <p role="status" className="text-sm text-warning">
          {t("draft.conflict")}
        </p>
      )}

      {tickets.length > 0 && (
        <StickyActionBar placement="responsive">
          <div className="mx-auto max-w-3xl">
            <Button
              className="min-h-12 w-full"
              disabled={Boolean(photoBlocker) || issueCount > 0 || saving}
              onClick={() => void submit()}
            >
              {saving ? t("saving") : t("save", { count: tickets.length })}
            </Button>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 text-sm">
              <p role="status" className="min-w-0 text-muted">
                {photoBlocker ??
                  (issueCount
                    ? t("fixTickets", { count: issueCount })
                    : t("locationNotStock"))}
              </p>
              {issueKinds.length > 0 && (
                <div
                  role="group"
                  aria-label={t("ticketIssues")}
                  className="flex flex-wrap gap-x-2"
                >
                  {issueKinds.map((kind) => (
                    <Button
                      key={kind}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-10"
                      onClick={() => jumpToIssue(kind)}
                    >
                      {t(`issues.${kind}`, { count: issueGroups[kind].length })}
                    </Button>
                  ))}
                  <Button
                    type="button"
                    variant="link"
                    className="min-h-10 px-1"
                    onClick={() => {
                      const previous = issuePosition.current?.kind;
                      jumpToIssue(
                        previous && issueKinds.includes(previous)
                          ? previous
                          : issueKinds[0]!,
                        true,
                      );
                    }}
                  >
                    {t("nextIssue")}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </StickyActionBar>
      )}
    </PageContainer>
  );
}
