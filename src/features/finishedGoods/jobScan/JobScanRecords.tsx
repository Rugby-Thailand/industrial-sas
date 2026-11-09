"use client";

import { Spinner } from "@/components/ui/spinner";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { CursorPagination } from "@/components/system/CursorPagination";
import { QueryGate } from "@/components/system/QueryGate";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useDraftKey } from "@/hooks/useDraftKey";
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
import { CollectionToolbar } from "@/components/system/CollectionToolbar";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { Panel } from "@/components/ui/Panel";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import type { RefValue } from "@/lib/convex/clientRef";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { cn } from "@/lib/utils";
import {
  ErrorNotice,
  Heading,
  Loading,
  useCanManage,
  useOperation,
  written,
} from "../shared";
import { JobScanRecordEditor } from "./JobScanRecordEditor";
import { JobScanRecordRow } from "./JobScanRecordRow";
import { pickedLocationPayload, type PickedLocation } from "./ticketDraft";
import { LocationPicker } from "./LocationPicker";
import { useJobScanRecordState } from "./useJobScanRecordState";

const hasRecordRows = (value: object) =>
  "items" in value && Array.isArray(value.items) && value.items.length > 0;

/** The header stays in place while the session and warehouse load. */
export function JobScanRecordsScreen() {
  const t = useTranslations("JobScan");
  const viewScope = useDraftKey("job-scan-records");
  const loadingLabel = t("recordList.loading");
  return (
    <PageContainer
      size="wide"
      actionInset="responsive"
      className="max-w-5xl space-y-2"
    >
      <Heading
        backFallbackHref="/finished-goods/scan"
        title={t("records")}
        // The storage caveat lives in the help popover so records start higher on phones.
        helpText={`${t("recordsSubtitle")} ${t("locationNotStock")}`}
      />
      {viewScope ? (
        <QueryGate scope="WAREHOUSE" loadingLabel={loadingLabel}>
          {(warehouseId) => (
            <Records
              key={`${viewScope}:${warehouseId}`}
              warehouseId={warehouseId}
              viewKey={`${viewScope}:${warehouseId}`}
              loadingLabel={loadingLabel}
            />
          )}
        </QueryGate>
      ) : (
        <Loading label={loadingLabel} />
      )}
    </PageContainer>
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
  const canManage = useCanManage();
  const operation = useOperation();
  const assign = useMutation(fgRefs.assignJobScanLocation);
  const deleteScans = useMutation(fgRefs.deleteJobScans);
  const { state: criteria, update: updateCriteria } =
    useJobScanRecordState(viewKey);
  const { filter, search } = criteria;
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
  const locationPanel = useRef<HTMLDivElement>(null);
  const remapCompletion = useRef<DialogCompletionHandle>(null);
  const deletionCompletion = useRef<DialogCompletionHandle>(null);
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState<RecordPage["items"][number] | null>(
    null,
  );
  const [remapReview, setRemapReview] = useState<{
    location: PickedLocation;
    records: RecordPage["items"];
    command?: Parameters<typeof assign>[0];
  } | null>(null);
  const [deletion, setDeletion] = useState<{
    ids: string[];
    requestId: string;
  } | null>(null);
  const locale = useLocale();
  const typedSearch = search.trim();
  const settledSearch = useDebouncedSearch(typedSearch);
  const settled = typedSearch === settledSearch;
  const paging = useCursorPagination({
    scope: `job-scans:${viewKey}`,
    criteria: { filter, search: typedSearch },
  });
  const requestKey = JSON.stringify([
    filter,
    settledSearch,
    paging.cursor,
    paging.pageSize,
  ]);
  const recovery = useScanRecovery(requestKey);
  // Rows answer only the settled criteria: obsolete pages are never shown.
  const outcome = useQuery(
    fgRefs.listJobScans,
    settled
      ? {
          warehouseId,
          filter,
          ...(settledSearch ? { search: settledSearch } : {}),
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
  const visibleIds = records?.map((record) => record.id) ?? [];
  const visibleIdSet = new Set(visibleIds);
  const deletionVisible =
    deletion !== null && deletion.ids.every((id) => visibleIdSet.has(id));
  if (deletion && fresh && !operation.busy && !deleting && !deletionVisible)
    setDeletion(null);
  const selectionScope = JSON.stringify([
    filter,
    settledSearch,
    paging.cursor,
    paging.pageSize,
  ]);
  if (selection.scope !== selectionScope) {
    setSelection({ scope: selectionScope, ids: [] });
    setLocationSelection(null);
  }
  // Only records visible on this page can be acted on, including live removals.
  const selected =
    selection.scope === selectionScope
      ? selection.ids.filter((id) => visibleIdSet.has(id))
      : [];
  const availablePicking =
    locationSelection?.scope === selectionScope &&
    locationSelection.ids.every((id) => visibleIdSet.has(id))
      ? locationSelection
      : null;
  const locationStep = useWorkflowStep(
    "jobRecordsLocation",
    `job-records:${warehouseId}`,
    availablePicking !== null,
    undefined,
    { blocked: operation.busy },
  );
  const picking = locationStep.active ? availablePicking : null;
  const isPicking = picking !== null;
  useEffect(() => {
    if (!isPicking) return;
    // The menu must release its focus trap before the picker receives focus.
    const opener = document.activeElement;
    const frame = requestAnimationFrame(() => {
      if (
        document.activeElement !== opener &&
        document.activeElement !== document.body
      )
        return;
      locationPanel.current?.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
      locationPanel.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [isPicking]);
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
    setLocationSelection(null);
    operation.setError("");
  }

  function openLocationPicker(ids: string[]) {
    if (!actionable || !ids.length) return;
    updateSelection(() => ids);
    setLocationSelection({ scope: selectionScope, ids: [...ids] });
    locationStep.enter();
    operation.setError("");
    operation.clearRequests();
  }

  const confirmDelete = (ids: string[]) => {
    if (!actionable || !ids.length) return;
    operation.setError("");
    setDeletion({ ids: [...ids], requestId: crypto.randomUUID() });
  };

  async function onDelete() {
    // A confirmation opened on fresh rows waits while they are being updated.
    if (!deletion || !actionable || !deletionVisible) return;
    // Live query rows can disappear as soon as the delete commits. Preserve the
    // owned confirmation until the successful operation consumes its entry.
    setDeleting(true);
    const saved = await operation.run(
      async () => written(await deleteScans({ warehouseId, ...deletion })),
      () => {
        operation.complete(() =>
          deletionCompletion.current?.complete(() => {
            updateSelection((current) =>
              current.filter((id) => !deletion.ids.includes(id)),
            );
            setLocationSelection(null);
            setDeletion(null);
            setDeleting(false);
            paging.reset();
          }),
        );
      },
    );
    if (saved === null) setDeleting(false);
  }

  return (
    <>
      <div className="space-y-2">
        <div
          role="group"
          aria-label={t("recordList.status")}
          className="grid grid-cols-3 border-b border-border sm:flex"
        >
          {(["UNMAPPED", "MAPPED", "ALL"] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              disabled={operation.busy || editing !== null}
              onClick={() => {
                updateCriteria({ filter: value });
                clearSelection();
              }}
              className={cn(
                "-mb-px min-h-12 border-b-2 px-2 text-sm font-medium transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-w-44 sm:px-6 md:min-h-9",
                filter === value
                  ? "border-link text-text"
                  : "border-transparent text-muted",
              )}
            >
              {value === "ALL"
                ? t("all")
                : value === "MAPPED"
                  ? t("mapped")
                  : t("unmapped")}
            </button>
          ))}
        </div>
        <fieldset disabled={operation.busy || editing !== null}>
          <CollectionToolbar
            value={search}
            searchType="text"
            searchLabel={t("search")}
            clearLabel={t("recordList.clearSearch")}
            onValueChange={(value) => {
              updateCriteria({ search: value.slice(0, 200) });
              clearSelection();
            }}
          />
        </fieldset>
      </div>

      {picking && (
        <div
          ref={locationPanel}
          tabIndex={-1}
          role="region"
          aria-label={t("selectLocation")}
        >
          <Panel className="space-y-3">
            <fieldset
              disabled={operation.busy || editing !== null}
              className="space-y-3"
            >
              <h2 className="text-lg font-semibold">{t("selectLocation")}</h2>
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
                  onPick={(location) => {
                    if (!actionable || !pickedLocationPayload(location)) return;
                    const chosen =
                      records?.filter((record) =>
                        picking.ids.includes(record.id),
                      ) ?? [];
                    if (chosen.length !== picking.ids.length) return;
                    setRemapReview({ location, records: chosen });
                  }}
                />
              </fieldset>
              <Button
                variant="outline"
                className="w-full"
                onClick={locationStep.back}
              >
                {t("cancel")}
              </Button>
            </fieldset>
          </Panel>
        </div>
      )}
      <div>
        {canManage && records && records.length > 0 && (
          <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border">
            <label className="flex min-h-touch min-w-0 cursor-pointer items-center gap-3 text-sm">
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
              <span aria-live="polite">
                {selected.length
                  ? t("selectedCount", { count: selected.length })
                  : t("selectAll")}
              </span>
            </label>
            <p role="status" className="ml-auto text-sm text-muted">
              {t("recordsShown", { count: records.length })}
            </p>
            {selected.length > 0 && (
              <Button
                variant="destructive"
                className="bg-danger text-destructive-foreground hover:bg-danger/90"
                aria-label={t("deleteSelected", { count: selected.length })}
                disabled={!actionable || isPicking}
                onClick={() => confirmDelete(selected)}
              >
                <Trash2 aria-hidden="true" className="size-5" />
                {t("deleteCount", { count: selected.length })}
              </Button>
            )}
          </div>
        )}
        {records && (!canManage || records.length === 0) && (
          <p role="status" className="py-2 text-sm text-muted">
            {t("recordsShown", { count: records.length })}
          </p>
        )}
        {outcome && !outcome.ok ? (
          <LedgerPanelStatus
            state={{ kind: "DENIED", requestId: outcome.requestId }}
          />
        ) : failed ? (
          <Notice tone="danger" role="alert" title={t("recordList.loadFailed")}>
            <Button variant="outline" className="mt-3" onClick={retry}>
              {t("recordList.retry")}
            </Button>
          </Notice>
        ) : !records ? (
          typedSearch ? (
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
          typedSearch ? (
            <EmptyState
              title={t("recordList.noMatches", { search: typedSearch })}
              body={t("recordList.noMatchesHint")}
              action={
                <Button
                  variant="outline"
                  disabled={operation.busy || editing !== null}
                  onClick={() => {
                    updateCriteria({ search: "" });
                    clearSelection();
                  }}
                >
                  {t("recordList.clearSearch")}
                </Button>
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
              >
                <Button variant="outline" className="mt-3" onClick={retry}>
                  {t("recordList.retry")}
                </Button>
              </Notice>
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
                    showStatus={filter === "ALL"}
                    selected={selected.includes(record.id)}
                    disabled={!actionable || picking !== null}
                    onToggle={() => toggle(record.id)}
                    onChangeLocation={() => openLocationPicker([record.id])}
                    onDelete={() => confirmDelete([record.id])}
                    onEdit={() => {
                      if (actionable) setEditing(record);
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

      {editing && (
        <JobScanRecordEditor
          key={editing.id}
          warehouseId={warehouseId}
          record={
            records?.find((record) => record.id === editing.id) ?? editing
          }
          onClose={() => setEditing(null)}
        />
      )}
      <Dialog
        open={remapReview !== null}
        completionRef={remapCompletion}
        backPending={operation.busy}
        onOpenChange={(open) => {
          if (!open && !operation.busy) setRemapReview(null);
        }}
      >
        {remapReview && (
          <DialogContent
            closeLabel={t("cancel")}
            showCloseButton={!operation.busy}
          >
            <DialogHeader>
              <DialogTitle>
                {t("remapReviewTitle", { count: remapReview.records.length })}
              </DialogTitle>
              <DialogDescription>{t("locationNotStock")}</DialogDescription>
            </DialogHeader>
            <ul className="max-h-64 space-y-2 overflow-y-auto text-sm">
              {remapReview.records.map((record) => (
                <li key={record.id}>
                  {record.factoryOrder}:{" "}
                  {record.locationCode ?? record.locationText} →{" "}
                  {remapReview.location.code}
                </li>
              ))}
            </ul>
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
                onClick={() => setRemapReview(null)}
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
                      requestId: operation.request(JSON.stringify(target)),
                      ...target,
                    };
                  }
                  const payload = command;
                  // Only this immutable attempted command may bypass live-row
                  // preflight to recover an accepted write after response loss.
                  setRemapReview((current) =>
                    current ? { ...current, command: payload } : null,
                  );
                  void operation.run(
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
                      written(outcome);
                      operation.complete(() =>
                        remapCompletion.current?.complete(() =>
                          locationStep.complete(() => {
                            clearSelection();
                            operation.clearRequests();
                          }),
                        ),
                      );
                    },
                  );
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
                {t("deleteTitle", { count: deletion.ids.length })}
              </DialogTitle>
              <DialogDescription>
                {t("deleteDescription", { count: deletion.ids.length })}
              </DialogDescription>
            </DialogHeader>
            <ul
              aria-label={t("recordsToDelete")}
              className="divide-y divide-border rounded-lg border border-border px-3"
            >
              {records
                ?.filter((record) => deletion.ids.includes(record.id))
                .slice(0, 3)
                .map((record) => (
                  <li key={record.id} className="space-y-1 py-3">
                    <p className="text-sm">
                      <span className="block text-xs text-muted">
                        {t("factoryOrder")}
                      </span>
                      <span className="block font-mono font-semibold break-all slashed-zero">
                        {record.factoryOrder}
                      </span>
                    </p>
                    <p className="text-sm break-words text-muted">
                      <span className="block">
                        {t(
                          record.locationCode
                            ? "location"
                            : "savedLocationLabel",
                        )}
                      </span>
                      <span
                        className={cn(
                          "block font-medium text-foreground",
                          record.locationCode && "font-mono slashed-zero",
                        )}
                      >
                        {record.locationCode ?? record.locationText}
                      </span>
                    </p>
                  </li>
                ))}
            </ul>
            {deletion.ids.length > 3 && (
              <p className="text-sm text-muted">
                {t("moreSelectedRecords", { count: deletion.ids.length - 3 })}
              </p>
            )}
            <ErrorNotice message={operation.error} />
            {!fresh && (
              <p role="status" className="text-sm text-muted">
                {t("recordList.actionsWait")}
              </p>
            )}
            {/* Default footer order keeps Cancel in the phone's thumb position. */}
            <DialogFooter>
              <Button
                variant="outline"
                disabled={operation.busy || editing !== null}
                onClick={() => setDeletion(null)}
              >
                {t("cancel")}
              </Button>
              <Button
                variant="destructive"
                disabled={!actionable}
                onClick={onDelete}
              >
                <Trash2 aria-hidden="true" />
                {operation.busy ? t("deleting") : t("delete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      {canManage && selected.length > 0 && !picking && (
        <StickyActionBar placement="responsive">
          <div className="mx-auto max-w-3xl">
            <Button
              className="w-full whitespace-normal"
              disabled={!actionable}
              onClick={() => openLocationPicker(selected)}
            >
              {t("mapSelected", { count: selected.length })}
            </Button>
          </div>
        </StickyActionBar>
      )}
    </>
  );
}
