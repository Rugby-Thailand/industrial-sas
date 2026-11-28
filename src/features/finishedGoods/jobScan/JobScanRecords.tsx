"use client";

import { Spinner } from "@/components/ui/spinner";

import { useRef, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { Archive, MapPin, RotateCcw, Trash2, XIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { CursorPagination } from "@/components/system/CursorPagination";
import { QueryGate } from "@/components/system/QueryGate";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useEffectiveWarehouse } from "@/lib/workspace/useEffectiveWarehouse";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useDraftKey } from "@/hooks/useDraftKey";
import { drafts } from "@/lib/browser/storage";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { useScanRecovery } from "@/hooks/useScanRecovery";
import { Button } from "@/components/ui/button";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import {
  Dialog,
  type DialogCompletionHandle,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import type { RefValue } from "@/lib/convex/clientRef";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { requireWritten } from "@/lib/convex/mutationOutcome";
import { guardedNavigate } from "@/lib/navigationGuard";
import { cn } from "@/lib/utils";
import {
  ErrorNotice,
  Heading,
  Loading,
  useCanManage,
  useOperation,
} from "../shared";
import { JobScanRecordEditor } from "./JobScanRecordEditor";
import { JobScanRecordAssist } from "./JobScanRecordAssist";
import { JobScanLinkDialog } from "./JobScanLinkDialog";
import { JobScanRecordRow } from "./JobScanRecordRow";
import { JobScanRecordSearch } from "./JobScanRecordSearch";
import { pickedLocationPayload, type PickedLocation } from "./ticketDraft";
import { LocationPicker } from "./LocationPicker";
import {
  queriedJobScanFilter,
  useJobScanRecordState,
} from "./useJobScanRecordState";

const JOB_SCAN_RECORDS_PATH = "/finished-goods/scan/records";

/** FNV-1a digest of an archive reason, so durable keys never store its text. */
/**
 * SHA-256 of an archive/purge command (kind, reviewed IDs and versions, exact
 * trimmed reason). Durable request keys store only this digest: never the
 * reason, IDs or other job data.
 */
async function commandDigest(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** A pending archive/purge whose result this device has not confirmed. */
const PENDING_ARCHIVE_MS = 24 * 60 * 60 * 1000;
type PendingArchive = { kind: "ARCHIVE" | "PURGE"; count: number; at: number };
const readPending = (value: unknown): PendingArchive | null => {
  if (!value || typeof value !== "object") return null;
  const { kind, count, at } = value as Record<string, unknown>;
  return (kind === "ARCHIVE" || kind === "PURGE") &&
    Number.isSafeInteger(count) &&
    Number.isSafeInteger(at)
    ? { kind, count: count as number, at: at as number }
    : null;
};

const hasRecordRows = (value: object) =>
  "items" in value && Array.isArray(value.items) && value.items.length > 0;

/** The header stays in place while the session and warehouse load. */
export function JobScanRecordsScreen({
  requestedWarehouseId,
}: {
  readonly requestedWarehouseId?: string;
} = {}) {
  const t = useTranslations("JobScan");
  const viewScope = useDraftKey("job-scan-records");
  const loadingLabel = t("recordList.loading");
  return (
    <PageContainer size="wide" actionInset="responsive">
      <Heading
        backFallbackHref="/finished-goods/scan"
        title={t("records")}
        helpText={t("recordsSubtitle")}
        description={t("locationNotStock")}
      />
      {viewScope ? (
        <QueryGate scope="WAREHOUSE" loadingLabel={loadingLabel}>
          {(activeWarehouseId) => (
            <JobScanRecordsWarehouseView
              viewScope={viewScope}
              activeWarehouseId={activeWarehouseId}
              loadingLabel={loadingLabel}
              {...(requestedWarehouseId ? { requestedWarehouseId } : {})}
            />
          )}
        </QueryGate>
      ) : (
        <Loading label={loadingLabel} />
      )}
    </PageContainer>
  );
}

function JobScanRecordsWarehouseView({
  viewScope,
  activeWarehouseId,
  loadingLabel,
  requestedWarehouseId,
}: {
  readonly viewScope: string;
  readonly activeWarehouseId: string;
  readonly loadingLabel: string;
  readonly requestedWarehouseId?: string;
}) {
  const { warehouseId } = useEffectiveWarehouse(
    activeWarehouseId,
    requestedWarehouseId,
  );
  return (
    <Records
      key={`${viewScope}:${warehouseId}`}
      warehouseId={warehouseId}
      viewKey={`${viewScope}:${warehouseId}`}
      loadingLabel={loadingLabel}
    />
  );
}

type RecordPage = RefValue<typeof fgRefs.listJobScans>;

function Records({
  warehouseId,
  viewKey,
  loadingLabel,
}: {
  warehouseId: string;
  viewKey: string;
  loadingLabel: string;
}) {
  const t = useTranslations("JobScan");
  const appT = useTranslations("App");
  const canManage = useCanManage();
  const convex = useConvex();
  // Scoped per actor (added by useOperation) and warehouse, so durable
  // archive/purge identities survive a remount for this user only.
  const operation = useOperation(`fg-job-scan-records:${warehouseId}`);
  const pendingKey = useDraftKey(`fg-job-scan-archive-pending:${warehouseId}`);
  const [pendingArchive, setPendingArchive] = useState<
    PendingArchive | null | undefined
  >(undefined);
  // The mount time bounds a pending marker's life (24 h).
  const [mountedAt] = useState(() => Date.now());
  if (pendingArchive === undefined && pendingKey) {
    const found = drafts.read(pendingKey, readPending, null);
    const live =
      found && mountedAt - found.at < PENDING_ARCHIVE_MS ? found : null;
    if (found && !live) drafts.remove(pendingKey);
    setPendingArchive(live);
  }
  const assign = useMutation(fgRefs.assignJobScanLocation);
  const purgeScans = useMutation(fgRefs.purgeArchivedJobScans);
  const archiveScans = useMutation(fgRefs.archiveJobScans);
  const restoreScans = useMutation(fgRefs.restoreJobScans);
  const { state: criteria, update: updateCriteria } =
    useJobScanRecordState(viewKey);
  const { search, searchField, exactCode, locationId, facets, receipt } =
    criteria;
  // Archived rows are reversibly removed; their view never reads a receipt.
  // The backend also refuses archived reads without manage permission.
  const archivedView = !receipt && criteria.archived === true && canManage;
  // A search escape reads every record; the queue tab stays remembered.
  const filter = queriedJobScanFilter(criteria);
  const queue = criteria.filter;
  const [selection, setSelection] = useState<{
    scope: string;
    ids: string[];
  }>({
    scope: "",
    ids: [],
  });
  const [locationSelection, setLocationSelection] = useState<{
    scope: string;
    ids: string[];
  } | null>(null);
  const locationCompletion = useRef<DialogCompletionHandle>(null);
  const locationOpener = useRef<HTMLElement | null>(null);
  const lastLocationSelection = useRef<{
    scope: string;
    ids: string[];
  } | null>(null);
  const [locationEpoch, setLocationEpoch] = useState(0);
  const [assigning, setAssigning] = useState(false);
  const remapCompletion = useRef<DialogCompletionHandle>(null);
  const deletionCompletion = useRef<DialogCompletionHandle>(null);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState<RecordPage["items"][number] | null>(
    null,
  );
  const finishManualEdit = useRef<
    { settle: () => void; close: () => void } | undefined
  >(undefined);
  const [linking, setLinking] = useState<RecordPage["items"][number] | null>(
    null,
  );
  const [assisting, setAssisting] = useState<
    RecordPage["items"][number] | null
  >(null);
  const [remapReview, setRemapReview] = useState<{
    location: PickedLocation;
    records: RecordPage["items"];
    command?: Parameters<typeof assign>[0];
  } | null>(null);
  const retainedRemap = useRef<{
    picker: NonNullable<typeof locationSelection>;
    review: NonNullable<typeof remapReview>;
  } | null>(null);
  const [remapEpoch, setRemapEpoch] = useState(0);
  const [deletion, setDeletion] = useState<{
    ids: string[];
    requestId: string;
    /** Live rows are archived (reversible); archived rows are purged. */
    kind: "ARCHIVE" | "PURGE";
    expectedVersions: { id: string; version: number }[];
    reason: string;
    /** The attempted archive: retries after a lost response resend it. */
    sent?: true;
  } | null>(null);
  // The last archive, reversible in one step from this page.
  const [lastArchive, setLastArchive] = useState<{
    ids: string[];
    expectedVersions: { id: string; version: number }[];
    requestId: string;
  } | null>(null);
  const locale = useLocale();
  const typedSearch = receipt ? "" : search.trim();
  const searching = Boolean(!receipt && (typedSearch || facets));
  const settledSearch = useDebouncedSearch(typedSearch);
  const settled = typedSearch === settledSearch;
  const paging = useCursorPagination({
    scope: `job-scans:${viewKey}`,
    criteria: {
      receipt,
      archivedView,
      filter,
      search: typedSearch,
      searchField,
      exactCode,
      locationId,
      facets,
    },
  });
  const requestKey = JSON.stringify([
    receipt,
    archivedView,
    filter,
    settledSearch,
    searchField,
    exactCode,
    locationId,
    facets,
    paging.cursor,
    paging.pageSize,
  ]);
  const recovery = useScanRecovery(requestKey);
  // Rows answer only the settled criteria: obsolete pages are never shown.
  const outcome = useQuery(
    fgRefs.listJobScans,
    settled
      ? receipt
        ? {
            // A receipt lists exactly one save, in every status.
            warehouseId,
            filter: "ALL" as const,
            saveRequestId: receipt,
            progressive: true,
            ...(recovery.attempt ? { attempt: recovery.attempt } : {}),
          }
        : {
            warehouseId,
            filter,
            ...(archivedView ? { archived: true as const } : {}),
            ...(settledSearch ? { search: settledSearch } : {}),
            ...(searchField && settledSearch ? { searchField } : {}),
            ...(exactCode && settledSearch ? { exactCode } : {}),
            ...(locationId ? { locationId } : {}),
            ...(facets ? { facets } : {}),
            cursor: paging.cursor,
            pageSize: paging.pageSize,
            progressive: true,
            ...(recovery.cursor ? { scanCursor: recovery.cursor } : {}),
            ...(recovery.attempt ? { attempt: recovery.attempt } : {}),
          }
      : "skip",
  );
  const tracked = recovery.track(outcome);
  useCatalogueSync({
    outcome: tracked.outcome,
    continuation: tracked.continuation,
    paging,
    resetKey: recovery.key,
    hasRows: hasRecordRows,
  });
  // Keep rows already found for this page visible while its scan continues.
  // Those retained rows are read-only until the next answer arrives: their
  // membership may have changed, so no action may target them.
  const [shown, setShown] = useState<{
    key: string;
    progress: string;
    value: RecordPage;
  } | null>(null);
  const latest = outcome?.ok ? outcome.value : undefined;
  const progress = latest
    ? JSON.stringify([
        latest.status,
        latest.scanned,
        latest.continueCursor,
        latest.items.length,
      ])
    : "";
  if (
    settled &&
    latest &&
    (shown?.key !== recovery.key || shown.progress !== progress)
  )
    setShown({ key: recovery.key, progress, value: latest });
  const current =
    !settled || (outcome && !outcome.ok)
      ? undefined
      : (latest ?? (shown?.key === recovery.key ? shown.value : undefined));
  // Rows from the current subscription's own answer, not a retained one.
  const fresh = Boolean(settled && latest);
  const scanning = current?.status === "scanning";
  const checked = current?.status === "scanning" ? current.scanned : 0;
  const failed = current?.status === "reset";
  const retry = () => {
    paging.reset();
    // Same-page retries need new arguments, hence a fresh subscription.
    recovery.retry();
  };
  const ready = current?.status === "ready" ? current : undefined;
  const result = current && current.status !== "reset" ? current : undefined;
  // Every mutation entry point requires fresh rows and an idle operation.
  const actionable = canManage && fresh && !operation.busy;
  const records = result?.items;
  const receiptInfo = (
    result as
      | {
          receipt?:
            | { found: false }
            | { found: true; total: number; archived: number; removed: number };
        }
      | undefined
  )?.receipt;
  const visibleIds = records?.map((record) => record.id) ?? [];
  const visibleIdSet = new Set(visibleIds);
  const deletionVisible =
    deletion !== null && deletion.ids.every((id) => visibleIdSet.has(id));
  // An attempted command is pinned: its committed rows leaving the live list
  // must not discard the exact command a lost response needs to replay.
  if (
    deletion &&
    !deletion.sent &&
    fresh &&
    !operation.busy &&
    !deleting &&
    !deletionVisible
  )
    setDeletion(null);
  const selectionScope = requestKey;
  if (selection.scope !== selectionScope) {
    setSelection({ scope: selectionScope, ids: [] });
    if (locationSelection) setLocationEpoch((epoch) => epoch + 1);
    setLocationSelection(null);
  }
  // Only records visible on this page can be acted on, including live removals.
  const selected =
    selection.scope === selectionScope
      ? selection.ids.filter((id) => visibleIdSet.has(id))
      : [];
  const locationVisible =
    locationSelection !== null &&
    locationSelection.scope === selectionScope &&
    locationSelection.ids.every((id) => visibleIdSet.has(id));
  if (
    locationSelection &&
    fresh &&
    !operation.busy &&
    !assigning &&
    !remapReview &&
    !locationVisible
  ) {
    setLocationEpoch((epoch) => epoch + 1);
    setLocationSelection(null);
  }
  const picking =
    locationSelection?.scope === selectionScope ? locationSelection : null;
  const isPicking = picking !== null;
  const pickingRecords = picking
    ? (records?.filter((record) => picking.ids.includes(record.id)) ?? [])
    : [];
  const singlePickingRecord =
    picking?.ids.length === 1 && pickingRecords.length === 1
      ? pickingRecords[0]
      : undefined;
  const pickerTitle = singlePickingRecord
    ? singlePickingRecord.mapped
      ? t("changeLocation")
      : t("setLocation")
    : t("setSelectedLocation");
  const destination = remapReview?.location;
  const destinationDetails = [
    destination?.buildingName,
    destination?.floorNumber !== undefined
      ? t("floorNumber", { number: destination.floorNumber })
      : undefined,
    destination?.name !== destination?.code ? destination?.name : undefined,
    destination?.layoutPending ? t("layoutPending") : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  const queueLabel = (value: typeof queue) =>
    value === "ALL"
      ? t("all")
      : value === "MAPPED"
        ? t("mapped")
        : t("unmapped");
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));
  const someVisibleSelected = visibleIds.some((id) => selected.includes(id));

  function updateSelection(update: (ids: string[]) => string[]) {
    setSelection((current) => ({
      scope: selectionScope,
      ids: update(
        current.scope === selectionScope
          ? current.ids.filter((id) => visibleIdSet.has(id))
          : [],
      ),
    }));
  }

  const toggle = (id: string) => {
    if (!actionable) return;
    updateSelection((ids) =>
      ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id],
    );
  };

  function clearSelection() {
    updateSelection(() => []);
    if (lastLocationSelection.current) retireLocationPicker();
    operation.setError("");
  }

  function openLocationPicker(ids: string[], opener?: HTMLElement | null) {
    if (!actionable || !ids.length) return;
    if (retainedRemap.current) discardRemapReview();
    locationOpener.current =
      opener ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    const next = { scope: selectionScope, ids: [...ids] };
    updateSelection(() => ids);
    lastLocationSelection.current = next;
    setLocationSelection(next);
    operation.setError("");
  }

  function retireLocationPicker() {
    lastLocationSelection.current = null;
    if (retainedRemap.current) discardRemapReview();
    setLocationSelection(null);
    setLocationEpoch((epoch) => epoch + 1);
  }

  function dismissLocationPicker() {
    if (operation.busy || !picking) return;
    guardedNavigate(() => {
      if (!locationCompletion.current?.completeOwned?.(retireLocationPicker))
        retireLocationPicker();
    });
  }

  function discardRemapReview() {
    retainedRemap.current = null;
    setRemapReview(null);
    setRemapEpoch((epoch) => epoch + 1);
  }

  function dismissRemapReview() {
    if (operation.busy || !remapReview) return;
    if (!remapCompletion.current?.completeOwned?.(discardRemapReview))
      discardRemapReview();
  }

  // A pinned attempt may retry without fresh rows; a new one needs them.
  const canConfirmDeletion =
    deletion?.sent === true ? canManage && !operation.busy : actionable;
  const versionsOf = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const record = records?.find((row) => row.id === id);
      return record ? [{ id, version: record.version }] : [];
    });

  const confirmDelete = (ids: string[]) => {
    if (!actionable || !ids.length) return;
    const expectedVersions = versionsOf(ids);
    if (expectedVersions.length !== ids.length) return;
    operation.setError("");
    setDeletion({
      ids: [...ids],
      requestId: crypto.randomUUID(),
      kind: archivedView ? "PURGE" : "ARCHIVE",
      expectedVersions,
      reason: "",
    });
  };

  async function onDelete() {
    // A confirmation opened on fresh rows waits while they are being updated.
    if (!deletion || !canManage || operation.busy) return;
    if (!deletion.sent && (!actionable || !deletionVisible)) return;
    // Live query rows can disappear as soon as the write commits. Preserve the
    // owned confirmation until the successful operation consumes its entry.
    setDeleting(true);
    // The first attempt mints a request identity keyed by the exact reviewed
    // selection; every retry resends that same immutable command.
    // The key is a SHA-256 of the exact command, including the trimmed
    // reason: a different reason is a different command, never a replay of
    // one with another reason, and storage never holds its text.
    const command = deletion.sent
      ? deletion
      : {
          ...deletion,
          sent: true as const,
          requestId: operation.request(
            `${deletion.kind}:${await commandDigest([
              deletion.kind,
              deletion.expectedVersions,
              deletion.reason.trim(),
            ])}`,
            "durable",
          ),
        };
    const reason = command.reason.trim();
    setDeletion(command);
    // Until the result is confirmed, this device remembers (count only) that
    // an archive may have completed, so it stays discoverable after the rows
    // leave the live list and the page remounts.
    if (!deletion.sent && pendingKey) {
      const pending = {
        kind: command.kind,
        count: command.ids.length,
        at: Date.now(),
      };
      drafts.write(pendingKey, pending);
      setPendingArchive(pending);
    }
    const saved = await operation.run(
      async () =>
        requireWritten(
          command.kind === "PURGE"
            ? await purgeScans({
                warehouseId,
                requestId: command.requestId,
                ids: command.ids,
                expectedVersions: command.expectedVersions,
              })
            : await archiveScans({
                warehouseId,
                requestId: command.requestId,
                ids: command.ids,
                expectedVersions: command.expectedVersions,
                ...(reason ? { reason } : {}),
              }),
        ),
      () => {
        operation.complete(() =>
          deletionCompletion.current?.complete(() => {
            updateSelection((current) =>
              current.filter((id) => !command.ids.includes(id)),
            );
            setLocationSelection(null);
            setDeletion(null);
            setDeleting(false);
            operation.clearRequests();
            if (pendingKey) drafts.remove(pendingKey);
            setPendingArchive(null);
            setLastArchive(
              command.kind === "ARCHIVE"
                ? {
                    ids: command.ids,
                    // Archiving advanced each reviewed version by one.
                    expectedVersions: command.expectedVersions.map((item) => ({
                      ...item,
                      version: item.version + 1,
                    })),
                    requestId: crypto.randomUUID(),
                  }
                : null,
            );
            paging.reset();
          }),
        );
      },
    );
    if (saved === null) setDeleting(false);
  }

  async function restore(
    target: {
      ids: string[];
      expectedVersions: { id: string; version: number }[];
    },
    requestId: string,
    onRestored: () => void,
  ) {
    if (!canManage || operation.busy) return;
    operation.setError("");
    await operation.run(
      async () =>
        requireWritten(
          await restoreScans({ warehouseId, requestId, ...target }),
        ),
      () => {
        onRestored();
        operation.clearRequests();
      },
    );
  }

  function restoreVisible(ids: string[]) {
    if (!actionable || !archivedView) return;
    const expectedVersions = versionsOf(ids);
    if (expectedVersions.length !== ids.length) return;
    const target = { ids: [...ids], expectedVersions };
    void restore(
      target,
      operation.request(`restore:${JSON.stringify(target)}`, "ephemeral"),
      () =>
        updateSelection((current) => current.filter((id) => !ids.includes(id))),
    );
  }

  function undoArchive() {
    const archived = lastArchive;
    if (!archived) return;
    void restore(archived, archived.requestId, () => setLastArchive(null));
  }

  return (
    <>
      {receipt ? (
        <Notice
          tone="accent"
          role="status"
          title={
            !records || !receiptInfo
              ? t("recordList.receiptLoading")
              : receiptInfo.found
                ? t("recordList.receiptTitle", { count: records.length })
                : t("recordList.receiptUnavailable")
          }
          {...(receiptInfo?.found &&
          (receiptInfo.archived > 0 || receiptInfo.removed > 0)
            ? {
                body: t("recordList.receiptChanged", {
                  total: receiptInfo.total,
                  archived: receiptInfo.archived,
                  removed: receiptInfo.removed,
                }),
              }
            : {})}
          action={
            <Button asChild variant="outline">
              <Link href={JOB_SCAN_RECORDS_PATH}>
                {t("recordList.showAllRecords")}
              </Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {archivedView ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2">
              <div>
                <h2 className="text-base font-semibold">
                  {t("archive.title")}
                </h2>
                <p className="text-sm text-muted">{t("archive.hint")}</p>
              </div>
              <Button
                variant="outline"
                disabled={operation.busy || editing !== null}
                onClick={() => {
                  updateCriteria({ archived: undefined });
                  clearSelection();
                }}
              >
                {t("archive.backToLive")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-x-3 border-b border-border">
              <div
                role="group"
                aria-label={t("recordList.status")}
                className="-mb-px grid flex-1 grid-cols-3 sm:flex"
              >
                {(["UNMAPPED", "MAPPED", "ALL"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={filter === value}
                    disabled={operation.busy || editing !== null}
                    onClick={() => {
                      updateCriteria({ filter: value, allRecords: undefined });
                      clearSelection();
                    }}
                    className={cn(
                      "-mb-px min-h-11 border-b-2 px-2 text-sm font-medium transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-w-44 sm:px-6 md:min-h-9",
                      filter === value
                        ? "border-link text-text"
                        : "border-transparent text-muted",
                    )}
                  >
                    {queueLabel(value)}
                  </button>
                ))}
              </div>
              {canManage && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mb-1 text-muted"
                  disabled={operation.busy || editing !== null}
                  onClick={() => {
                    updateCriteria({ archived: true });
                    clearSelection();
                    setLastArchive(null);
                  }}
                >
                  <Archive aria-hidden="true" />
                  {t("archive.open")}
                </Button>
              )}
            </div>
          )}
          <JobScanRecordSearch
            warehouseId={warehouseId}
            criteria={criteria}
            canManage={canManage}
            disabled={operation.busy || editing !== null || assisting !== null}
            onChange={(next) => {
              updateCriteria(next);
              clearSelection();
            }}
            interpret={async (prompt) => {
              const outcome = await convex.action(
                fgRefs.interpretJobScanSearch,
                {
                  warehouseId,
                  prompt,
                },
              );
              return outcome.ok && outcome.value.ok
                ? outcome.value.value
                : null;
            }}
            readTicketPhoto={async (imageDataUrl) => {
              const outcome = await convex.action(
                fgRefs.readJobTicketForSearch,
                {
                  warehouseId,
                  imageDataUrl,
                },
              );
              return outcome.ok
                ? outcome.value
                : { ok: false, error: { code: "AI_DENIED" } };
            }}
          />
          {searching && (
            <p
              data-testid="job-scan-search-scope"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted"
            >
              <span>
                {filter === "ALL"
                  ? t("recordList.scopeAll")
                  : t("recordList.scopeQueue", { queue: queueLabel(queue) })}
              </span>
              {criteria.allRecords && (
                <Button
                  variant="link"
                  size="sm"
                  className="px-0"
                  disabled={operation.busy || editing !== null}
                  onClick={() => {
                    updateCriteria({ allRecords: undefined });
                    clearSelection();
                  }}
                >
                  {t("recordList.backToQueue", { queue: queueLabel(queue) })}
                </Button>
              )}
            </p>
          )}
        </div>
      )}

      {pendingArchive && !deletion && canManage && (
        <Notice
          tone="warning"
          role="status"
          title={t("archive.pendingTitle", {
            count: pendingArchive.count,
            kind: pendingArchive.kind,
          })}
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  updateCriteria({ archived: true });
                  clearSelection();
                }}
              >
                {t("archive.pendingCheck")}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (pendingKey) drafts.remove(pendingKey);
                  setPendingArchive(null);
                }}
              >
                {t("archive.pendingDismiss")}
              </Button>
            </div>
          }
        />
      )}
      {lastArchive && !archivedView && (
        <Notice
          tone="success"
          role="status"
          title={t("archive.done", { count: lastArchive.ids.length })}
          action={
            <Button
              variant="outline"
              disabled={!canManage || operation.busy}
              onClick={undoArchive}
            >
              <RotateCcw aria-hidden="true" />
              {t("archive.undo")}
            </Button>
          }
        />
      )}

      <div>
        {canManage && records && records.length > 0 && (
          <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border py-2">
            <label className="flex min-h-touch min-w-0 cursor-pointer items-center gap-4 text-sm sm:text-base">
              <CheckboxControl
                className="size-6 shrink-0 accent-primary"
                aria-label={t("selectAll")}
                checked={allVisibleSelected}
                ref={(input) => {
                  if (input)
                    input.indeterminate =
                      someVisibleSelected && !allVisibleSelected;
                }}
                disabled={!actionable || isPicking}
                onChange={() => {
                  if (actionable)
                    updateSelection(() =>
                      allVisibleSelected ? [] : visibleIds,
                    );
                }}
              />
              <span>
                {selected.length
                  ? t("selectedCount", { count: selected.length })
                  : t("selectAll")}
              </span>
            </label>
          </div>
        )}
        {outcome && !outcome.ok ? (
          <LedgerPanelStatus
            state={{ kind: "DENIED", requestId: outcome.requestId }}
          />
        ) : failed ? (
          <Notice
            tone="danger"
            role="alert"
            title={t("recordList.loadFailed")}
            action={
              <Button variant="outline" onClick={retry}>
                {t("recordList.retry")}
              </Button>
            }
          />
        ) : !records ? (
          searching ? (
            <p
              role="status"
              className="flex min-h-12 items-center gap-2 text-sm text-muted"
            >
              <Spinner aria-hidden="true" className="size-4" />
              {t("recordList.searching")}
            </p>
          ) : (
            <Loading label={loadingLabel} />
          )
        ) : !records.length && !scanning ? (
          searching ? (
            <EmptyState
              title={
                filter !== "ALL"
                  ? t("recordList.noQueueMatches", { queue: queueLabel(queue) })
                  : typedSearch
                    ? t("recordList.noMatches", { search: typedSearch })
                    : t("recordTools.noFacetMatches")
              }
              body={
                filter !== "ALL"
                  ? t("recordList.noQueueMatchesHint")
                  : t("recordList.noMatchesHint")
              }
              action={
                filter !== "ALL" ? (
                  <Button
                    disabled={operation.busy || editing !== null}
                    onClick={() => {
                      updateCriteria({ allRecords: true });
                      clearSelection();
                    }}
                  >
                    {t("recordList.searchAll")}
                  </Button>
                ) : !searchField && !exactCode && !locationId && !facets ? (
                  <Button
                    variant="outline"
                    disabled={operation.busy || editing !== null}
                    onClick={() => {
                      updateCriteria({
                        search: "",
                        searchField: undefined,
                        exactCode: undefined,
                        locationId: undefined,
                        facets: undefined,
                      });
                      clearSelection();
                    }}
                  >
                    {t("recordList.clearSearch")}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <EmptyState title={t("empty")} />
          )
        ) : (
          <>
            {tracked.stalled && (
              <Notice
                tone="danger"
                role="alert"
                title={t("recordList.stalled")}
                className="mb-3"
                action={
                  <Button variant="outline" onClick={retry}>
                    {t("recordList.retry")}
                  </Button>
                }
              />
            )}
            {records.length > 0 && (
              <ul
                aria-busy={scanning}
                className="divide-y divide-border border-b border-border"
              >
                {records.map((record) => (
                  <JobScanRecordRow
                    key={record.id}
                    record={record}
                    canManage={canManage}
                    selected={selected.includes(record.id)}
                    disabled={!actionable || picking !== null}
                    onToggle={() => toggle(record.id)}
                    onChangeLocation={(opener) =>
                      openLocationPicker([record.id], opener)
                    }
                    onDelete={() => confirmDelete([record.id])}
                    {...(archivedView
                      ? { onRestore: () => restoreVisible([record.id]) }
                      : {})}
                    onEdit={() => {
                      if (actionable) setEditing(record);
                    }}
                    onAssist={() => {
                      if (actionable) setAssisting(record);
                    }}
                    onLink={() => {
                      if (actionable) setLinking(record);
                    }}
                  />
                ))}
              </ul>
            )}
            {tracked.paused ? (
              <div className="flex flex-wrap items-center gap-3 py-3 text-sm text-muted">
                <p role="status">
                  {t("recordList.paused", { count: checked })}
                </p>
                <Button variant="outline" onClick={recovery.resume}>
                  {t("recordList.continue")}
                </Button>
              </div>
            ) : (
              scanning &&
              !tracked.stalled && (
                <p
                  role="status"
                  className="flex min-h-12 items-center gap-2 text-sm text-muted"
                >
                  <Spinner aria-hidden="true" className="size-4" />
                  {t("recordList.searchProgress", { count: checked })}
                  {!fresh ? ` ${t("recordList.actionsWait")}` : ""}
                </p>
              )
            )}
          </>
        )}
      </div>
      {result && (paging.canPrevious || !result.isDone) && (
        <CursorPagination
          onFirst={paging.reset}
          historyTruncated={paging.historyTruncated}
          page={paging.page}
          pageSize={paging.pageSize}
          onPageSizeChange={paging.setPageSize}
          onPrevious={paging.previous}
          onNext={() => {
            if (ready && !ready.isDone) paging.next(ready.continueCursor);
          }}
          canPrevious={paging.canPrevious}
          canNext={Boolean(ready && !ready.isDone)}
          loading={!ready || operation.busy}
          locale={locale}
        />
      )}

      {!deletion && <ErrorNotice message={operation.error} />}

      {assisting && (
        <JobScanRecordAssist
          key={assisting.id}
          record={assisting}
          warehouseId={warehouseId}
          enabled={
            actionable &&
            Boolean(
              records?.some(
                (record) =>
                  record.id === assisting.id &&
                  record.version === assisting.version,
              ),
            )
          }
          interpret={async (prompt) => {
            const outcome = await convex.action(fgRefs.proposeJobScanEdit, {
              warehouseId,
              prompt,
            });
            return outcome.ok && outcome.value.ok ? outcome.value.value : null;
          }}
          onClose={() => setAssisting(null)}
          onManualEdit={(completion) => {
            const record = records?.find(
              (record) => record.id === assisting.id,
            );
            if (record && actionable) {
              finishManualEdit.current = completion;
              setEditing(record);
            }
          }}
        />
      )}
      {linking && (
        <JobScanLinkDialog
          key={`link:${linking.id}`}
          record={linking}
          warehouseId={warehouseId}
          onClose={() => setLinking(null)}
        />
      )}
      {editing && (
        <JobScanRecordEditor
          key={`manual:${editing.id}`}
          warehouseId={warehouseId}
          record={
            records?.find((record) => record.id === editing.id) ?? editing
          }
          onClose={() => {
            finishManualEdit.current = undefined;
            setEditing(null);
          }}
          onSaveSuccess={() => finishManualEdit.current?.settle()}
          onSaved={() => {
            const finish = finishManualEdit.current;
            finishManualEdit.current = undefined;
            setEditing(null);
            finish?.close();
          }}
        />
      )}
      <Dialog
        open={picking !== null}
        completionRef={locationCompletion}
        backPending={operation.busy}
        backRevocationEpoch={locationEpoch}
        onOpenChange={(open) => {
          if (operation.busy) return;
          if (!open) {
            setLocationSelection(null);
          } else {
            const previous = lastLocationSelection.current;
            if (
              canManage &&
              previous &&
              previous.scope === selectionScope &&
              previous.ids.every((id) => visibleIdSet.has(id))
            ) {
              setLocationSelection(previous);
            } else {
              retireLocationPicker();
            }
          }
        }}
      >
        {picking && (
          <DialogContent
            size="sm"
            closeLabel={appT("close")}
            showCloseButton={false}
            className="gap-4"
            onEscapeKeyDown={(event) => {
              event.preventDefault();
              dismissLocationPicker();
            }}
            onPointerDownOutside={(event) => {
              event.preventDefault();
              dismissLocationPicker();
            }}
            onCloseAutoFocus={(event) => {
              const target = locationOpener.current;
              if (target?.isConnected) {
                event.preventDefault();
                target.focus();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <MapPin
                  aria-hidden="true"
                  className="size-5 shrink-0 text-link"
                />
                <span>{pickerTitle}</span>
              </DialogTitle>
              <DialogDescription asChild>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
                  {singlePickingRecord ? (
                    <>
                      <span className="font-mono font-semibold break-all text-text">
                        {singlePickingRecord.factoryOrder}
                      </span>
                      <span>
                        {t("currentLocation", {
                          location:
                            singlePickingRecord.locationCode ??
                            (singlePickingRecord.locationText ||
                              t("statusUnmapped")),
                        })}
                      </span>
                    </>
                  ) : (
                    <span className="font-medium text-text">
                      {t("selectedCount", { count: picking.ids.length })}
                    </span>
                  )}
                </div>
              </DialogDescription>
            </DialogHeader>
            <fieldset
              disabled={operation.busy || editing !== null}
              className="space-y-3"
            >
              {!fresh && (
                <p role="status" className="text-sm text-muted">
                  {t("recordList.actionsWait")}
                </p>
              )}
              <fieldset disabled={!fresh} className="contents">
                <LocationPicker
                  warehouseId={warehouseId}
                  allowUnmapped={false}
                  canReadImage={canManage}
                  browseWithoutSearch
                  presentation="compact"
                  onPick={(location) => {
                    if (!actionable || !pickedLocationPayload(location)) return;
                    const chosen =
                      records?.filter((record) =>
                        picking.ids.includes(record.id),
                      ) ?? [];
                    if (chosen.length !== picking.ids.length) return;
                    const review = { location, records: chosen };
                    retainedRemap.current = { picker: picking, review };
                    setRemapReview(review);
                  }}
                />
              </fieldset>
            </fieldset>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={operation.busy || editing !== null}
                onClick={dismissLocationPicker}
              >
                {t("cancel")}
              </Button>
            </DialogFooter>
            {!operation.busy && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute top-3 right-3"
                disabled={editing !== null}
                onClick={dismissLocationPicker}
              >
                <XIcon aria-hidden="true" className="size-4" />
                <span className="sr-only">{appT("close")}</span>
              </Button>
            )}
          </DialogContent>
        )}
      </Dialog>

      <Dialog
        open={remapReview !== null}
        completionRef={remapCompletion}
        backPending={operation.busy}
        backRevocationEpoch={remapEpoch}
        onOpenChange={(open) => {
          if (operation.busy) return;
          const retained = retainedRemap.current;
          if (!open) {
            if (retained && remapReview) retained.review = remapReview;
            setRemapReview(null);
          } else if (
            retained &&
            canManage &&
            picking === retained.picker &&
            retained.review.records.every((record) =>
              visibleIdSet.has(record.id),
            )
          ) {
            setRemapReview(retained.review);
          } else {
            discardRemapReview();
          }
        }}
      >
        {remapReview && (
          <DialogContent
            size="sm"
            closeLabel={appT("close")}
            showCloseButton={false}
            className="gap-4"
            onEscapeKeyDown={(event) => {
              event.preventDefault();
              dismissRemapReview();
            }}
            onPointerDownOutside={(event) => {
              event.preventDefault();
              dismissRemapReview();
            }}
          >
            {!operation.busy && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute top-3 right-3"
                onClick={dismissRemapReview}
              >
                <XIcon aria-hidden="true" className="size-4" />
                <span className="sr-only">{appT("close")}</span>
              </Button>
            )}
            <DialogHeader>
              <DialogTitle>
                {t("remapReviewTitle", { count: remapReview.records.length })}
              </DialogTitle>
              <DialogDescription className="break-words">
                {destinationDetails && (
                  <span className="mb-1 block">{destinationDetails}</span>
                )}
                <span className="block">{t("locationNotStock")}</span>
              </DialogDescription>
            </DialogHeader>
            <RemapSummary
              review={remapReview}
              isCurrent={(snapshot) =>
                Boolean(remapReview.command) ||
                Boolean(
                  records?.some(
                    (record) =>
                      record.id === snapshot.id &&
                      record.version === snapshot.version,
                  ),
                )
              }
            />
            <ErrorNotice message={operation.error} />
            {!remapReview.command &&
              remapReview.records.some(
                (snapshot) =>
                  !records?.some(
                    (record) =>
                      record.id === snapshot.id &&
                      record.version === snapshot.version,
                  ),
              ) && (
                <p role="alert" className="text-sm text-warning">
                  {t("recordConflict")}
                </p>
              )}
            {remapReview.command && !operation.busy && (
              <p role="status" className="text-sm text-muted">
                {t("locationChangeRecovery")}
              </p>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                disabled={operation.busy || editing !== null}
                onClick={dismissRemapReview}
              >
                {t("cancel")}
              </Button>
              <Button
                disabled={
                  !canManage ||
                  operation.busy ||
                  (!remapReview.command &&
                    (!actionable ||
                      remapReview.records.some(
                        (snapshot) =>
                          !records?.some(
                            (record) =>
                              record.id === snapshot.id &&
                              record.version === snapshot.version,
                          ),
                      )))
                }
                onClick={() => {
                  if (!canManage || operation.busy) return;
                  let command = remapReview.command;
                  if (!command) {
                    const location = pickedLocationPayload(
                      remapReview.location,
                    );
                    if (!location || !actionable) return;
                    const target = {
                      ids: remapReview.records.map((record) => record.id),
                      location,
                      expectedVersions: remapReview.records.map((record) => ({
                        id: record.id,
                        version: record.version,
                      })),
                    };
                    command = {
                      warehouseId,
                      requestId: operation.request(
                        JSON.stringify(target),
                        "ephemeral",
                      ),
                      ...target,
                    };
                  }
                  const payload = command;
                  // Only this immutable attempted command may bypass live-row
                  // preflight to recover an accepted write after response loss.
                  setRemapReview((current) =>
                    current ? { ...current, command: payload } : null,
                  );
                  setAssigning(true);
                  void operation
                    .run(
                      async () => assign(payload),
                      (outcome) => {
                        setRemapReview((current) =>
                          current
                            ? {
                                location: current.location,
                                records: current.records,
                              }
                            : null,
                        );
                        let completed = false;
                        try {
                          requireWritten(outcome);
                          completed = true;
                        } finally {
                          if (!completed) setAssigning(false);
                        }
                        operation.complete(() =>
                          remapCompletion.current?.complete(
                            () =>
                              locationCompletion.current?.complete(
                                () => {
                                  clearSelection();
                                  setAssigning(false);
                                  operation.clearRequests();
                                },
                                () => setAssigning(false),
                              ),
                            () => setAssigning(false),
                          ),
                        );
                      },
                    )
                    .then((saved) => {
                      if (saved === null) setAssigning(false);
                    });
                }}
              >
                {remapReview.command && !operation.busy
                  ? t("retryLocationChange")
                  : t("remapConfirm", { count: remapReview.records.length })}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <Dialog
        open={deletion !== null}
        completionRef={deletionCompletion}
        backPending={operation.busy}
        onOpenChange={(open) => {
          if (!open && !operation.busy) setDeletion(null);
        }}
      >
        {deletion && (
          <DialogContent
            size="sm"
            closeLabel={t("cancel")}
            showCloseButton={false}
          >
            <DialogHeader className="pr-0">
              <DialogTitle>
                {deletion.kind === "ARCHIVE"
                  ? t("archive.confirmTitle", { count: deletion.ids.length })
                  : t("deleteTitle", { count: deletion.ids.length })}
              </DialogTitle>
              <DialogDescription>
                {deletion.kind === "ARCHIVE"
                  ? t("archive.confirmDescription")
                  : t("archive.purgeDescription")}
              </DialogDescription>
            </DialogHeader>
            {deletion.kind === "ARCHIVE" && (
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{t("archive.reason")}</span>
                <Input
                  value={deletion.reason}
                  maxLength={200}
                  // An attempted archive keeps its exact command for retry.
                  disabled={operation.busy || deletion.sent === true}
                  onChange={(event) => {
                    const reason = event.target.value;
                    setDeletion((current) =>
                      current ? { ...current, reason } : null,
                    );
                  }}
                />
              </label>
            )}
            <ErrorNotice message={operation.error} />
            {!fresh && (
              <p role="status" className="text-sm text-muted">
                {t("recordList.actionsWait")}
              </p>
            )}
            {deletion.sent && !operation.busy && operation.error && (
              <p role="status" className="text-sm text-muted">
                {t("archive.recovery")}
              </p>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                disabled={operation.busy || editing !== null}
                onClick={() => setDeletion(null)}
              >
                {t("cancel")}
              </Button>
              {deletion.kind === "ARCHIVE" ? (
                <Button disabled={!canConfirmDeletion} onClick={onDelete}>
                  <Archive aria-hidden="true" />
                  {operation.busy
                    ? t("archive.archiving")
                    : t("archive.confirm")}
                </Button>
              ) : (
                <Button
                  variant="destructive"
                  disabled={!canConfirmDeletion}
                  onClick={onDelete}
                >
                  <Trash2 aria-hidden="true" />
                  {operation.busy ? t("deleting") : t("archive.purge")}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {canManage && selected.length > 0 && (
        // One contextual strip: the remedy leads, the destructive action
        // follows, and the page-scoped count stays visible while scrolling.
        <StickyActionBar
          placement="responsive"
          className="md:sticky md:bottom-0 md:mt-4 md:border-t md:bg-surface/95 md:py-3 md:backdrop-blur"
          role="toolbar"
          aria-label={t("selectionActions")}
        >
          <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 md:max-w-none">
            <p
              aria-live="polite"
              className="me-auto min-w-0 text-sm font-medium text-text"
            >
              {t("selectedOnPage", { count: selected.length })}
            </p>
            <Button
              variant="ghost"
              size="sm"
              disabled={operation.busy || isPicking}
              onClick={clearSelection}
            >
              {t("clearSelection")}
            </Button>
            {archivedView ? (
              <>
                <Button
                  variant="destructive"
                  size="sm"
                  aria-label={t("purgeSelected", { count: selected.length })}
                  disabled={!actionable}
                  onClick={() => confirmDelete(selected)}
                >
                  <Trash2 aria-hidden="true" />
                  {t("purgeCount", { count: selected.length })}
                </Button>
                <Button
                  className="w-full whitespace-normal sm:w-auto"
                  disabled={!actionable}
                  onClick={() => restoreVisible(selected)}
                >
                  <RotateCcw aria-hidden="true" />
                  {t("restoreSelected", { count: selected.length })}
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={t("archiveSelected", { count: selected.length })}
                  disabled={!actionable || isPicking}
                  onClick={() => confirmDelete(selected)}
                >
                  <Archive aria-hidden="true" />
                  {t("archiveCount", { count: selected.length })}
                </Button>
                <Button
                  className="w-full whitespace-normal sm:w-auto"
                  disabled={!actionable || isPicking}
                  onClick={(event) =>
                    openLocationPicker(selected, event.currentTarget)
                  }
                >
                  <MapPin aria-hidden="true" />
                  {t("mapSelected", { count: selected.length })}
                </Button>
              </>
            )}
          </div>
        </StickyActionBar>
      )}
    </>
  );
}

type RemapRecord = RecordPage["items"][number];

/** The destination once, then the chosen tickets grouped by where they were. */
function RemapSummary({
  review,
  isCurrent,
}: {
  readonly review: {
    location: PickedLocation;
    records: readonly RemapRecord[];
  };
  readonly isCurrent: (record: RemapRecord) => boolean;
}) {
  const t = useTranslations("JobScan");
  const groups = new Map<string, RemapRecord[]>();
  for (const record of review.records) {
    const from =
      record.locationCode ?? (record.locationText || t("statusUnmapped"));
    groups.set(from, [...(groups.get(from) ?? []), record]);
  }
  return (
    <div className="space-y-2 text-sm">
      <p className="font-medium text-text">
        {t("remapSummary", { count: review.records.length })}{" "}
        <span className="font-mono font-semibold break-all text-link">
          {review.location.code}
        </span>
      </p>
      <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {[...groups].map(([from, members]) => {
          const stale = members.filter((record) => !isCurrent(record));
          return (
            <li key={from}>
              <details>
                <summary className="flex min-h-touch cursor-pointer items-center gap-2 px-3 py-2 dense:min-h-control">
                  <span className="min-w-0 flex-1 break-all text-text">
                    {t("remapFrom", { location: from })}
                  </span>
                  <span className="shrink-0 text-muted">
                    {t("ticketCount", { count: members.length })}
                  </span>
                  {stale.length > 0 && (
                    <span className="shrink-0 text-warning">
                      {t("remapGroupChanged", { count: stale.length })}
                    </span>
                  )}
                </summary>
                <ul className="space-y-1 px-3 pb-2">
                  {members.map((record) => (
                    <li
                      key={record.id}
                      className="flex flex-wrap items-baseline gap-x-2 font-mono font-semibold break-all text-text"
                    >
                      {record.factoryOrder}
                      {!isCurrent(record) && (
                        <span className="font-sans text-xs font-normal text-warning">
                          {t("remapRecordChanged")}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
