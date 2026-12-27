"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery } from "@/lib/convex/react";
import {
  Bookmark,
  ChevronRight,
  Columns3,
  Funnel,
  Link2,
  Palette,
  Plus,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useId,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { api } from "../../../convex/_generated/api";
import { CollectionToolbar } from "@/components/system/CollectionToolbar";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useConnectionStall } from "@/components/system/connectionStall";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Segmented } from "@/components/ui/Segmented";
import { UpdatingRegion } from "@/components/system/UpdatingRegion";
import { useCatalogueSync } from "@/hooks/useCatalogueSync";
import { useKeptResult } from "@/hooks/useKeptResult";
import { useCursorPagination } from "@/hooks/useCursorPagination";
import {
  useDebouncedSearch,
  useScanContinuation,
} from "@/hooks/useScanContinuation";
import { Link } from "@/i18n/navigation";
import { ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import {
  CustomerDueList,
  DueCount,
  DueSummaryBadge,
  useDueCustomers,
} from "./CustomerDueList";
import { CustomerLineEntry } from "./CustomerLineEntry";
import { AppliedCustomerFilters, CustomerFilterSheet } from "./CustomerFilters";
import { CustomerTable } from "./CustomerTable";
import type { CustomerTag } from "./CustomerTags";
import {
  useCustomerBookmarks,
  visibleCustomerFields,
  type CustomerField,
} from "./customerColumns";
import {
  appendTagFilter,
  isReady,
  serverFilters,
  visibleFilterFields,
  type CustomerFilterState,
} from "./customerFilterState";
import { useCustomerCatalogueState } from "./useCustomerCatalogueState";
import { CustomerGate } from "./customerAccess";
import { useCan } from "@/hooks/useCan";

const EMPTY_CUSTOMERS: readonly never[] = [];

export function CustomerCatalogue() {
  const t = useTranslations("Customers");
  return (
    <CustomerGate loadingLabel={t("loading")}>
      <CustomerModes />
    </CustomerGate>
  );
}

const useCatalogueScope = () => {
  const { userId, orgId } = useAuth();
  return `customers:${orgId ?? "null"}:${userId ?? "anonymous"}`;
};

/** All customers, or the ones with something due. Back returns to the last one. */
function CustomerModes() {
  const t = useTranslations("Customers");
  const { state, update } = useCustomerCatalogueState(useCatalogueScope());
  const inDueMode = state.mode === "DUE";
  const due = useDueCustomers({ enabled: inDueMode });
  if (!due.available) return <CatalogueContent />;
  return (
    <div className="space-y-3">
      <Segmented
        label={t("due.mode")}
        value={state.mode}
        onValueChange={(mode) => update({ mode })}
        options={[
          { value: "ALL", label: t("due.all") },
          {
            value: "DUE",
            label: (
              <>
                {t("due.title")}
                {inDueMode ? (
                  <DueCount outcome={due.outcome} />
                ) : (
                  <DueSummaryBadge />
                )}
              </>
            ),
          },
        ]}
      />
      {inDueMode ? (
        <CustomerDueList outcome={due.outcome} />
      ) : (
        <CatalogueContent />
      )}
    </div>
  );
}

/** The customers' colours on the factory's wall, for who may change them. */
function SignsLink() {
  const t = useTranslations("Customers");
  return (
    <IconButton asChild label={t("signsLink")} className="shrink-0">
      <Link
        href={`${ROUTES.customers}/signs`}
        data-testid="customer-signs-link"
      >
        <Palette aria-hidden="true" />
      </Link>
    </IconButton>
  );
}

function NewCustomerAction() {
  const t = useTranslations("Customers");
  return (
    <Button asChild className="shrink-0 max-sm:px-0">
      <Link href={`${ROUTES.customers}/new`} data-testid="new-customer-action">
        <Plus aria-hidden="true" className="size-4" />
        <span className="max-sm:sr-only">{t("newCustomer")}</span>
      </Link>
    </Button>
  );
}

/** Labelled beside the search on wider screens; a square icon on a phone. */
function ToolbarButton({
  label,
  icon,
  count = 0,
  ...props
}: Omit<ComponentProps<typeof Button>, "children"> & {
  readonly label: string;
  readonly icon: ReactNode;
  readonly count?: number;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      aria-label={count ? `${label} (${count})` : label}
      className="relative max-sm:px-0"
      {...props}
    >
      {icon}
      <span aria-hidden="true" className="max-sm:hidden">
        {label}
      </span>
      {count > 0 ? (
        <span
          aria-hidden="true"
          className="min-w-4 rounded-full bg-primary px-1 text-center text-[0.6875rem] leading-4 font-semibold text-primary-foreground tabular-nums max-sm:absolute max-sm:top-1 max-sm:right-1"
        >
          {count}
        </span>
      ) : null}
    </Button>
  );
}

function CustomerReviewLink({
  names,
  scans,
  hasMore,
  canReview,
}: {
  readonly names: number;
  readonly scans: number;
  readonly hasMore: boolean;
  readonly canReview: boolean;
}) {
  const t = useTranslations("Customers");
  const title = canReview
    ? t(scans === 0 ? "reviewTitle" : "reviewUnlinkedNames")
    : t("reviewViewNames");
  return (
    <Link
      href={ROUTES.customerReview}
      data-testid="customer-review-banner"
      className={
        scans > 0
          ? "group flex min-h-touch min-w-0 items-center gap-2.5 rounded-md border border-l-[3px] border-link/70 border-l-link bg-accent-surface px-3 py-1.5 focus-ring hover:bg-selected dense:min-h-control"
          : "group flex min-h-touch min-w-0 items-center gap-2.5 rounded-md border border-border bg-surface px-3 py-1.5 focus-ring hover:bg-raised dense:min-h-control"
      }
    >
      <Link2 aria-hidden="true" className="size-4 shrink-0 text-link" />
      <span className="min-w-0 flex-1 text-sm leading-5 wrap-anywhere">
        <span className="block font-semibold text-link group-hover:underline">
          {title}
        </span>
        {scans === 0 ? null : (
          <span className="block text-muted tabular-nums">
            {t(hasMore ? "reviewCountsPartial" : "reviewCounts", {
              names,
              scans,
            })}
          </span>
        )}
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted" />
    </Link>
  );
}

function ColumnsMenu({
  available,
  bookmarks,
  onToggle,
  onReset,
}: {
  readonly available: readonly CustomerField[];
  readonly bookmarks: readonly CustomerField[];
  readonly onToggle: (field: CustomerField) => void;
  readonly onReset: () => void;
}) {
  const t = useTranslations("Customers");
  return (
    <Popover>
      <PopoverTrigger asChild>
        <ToolbarButton
          label={t("columns.title")}
          icon={<Columns3 aria-hidden="true" />}
        />
      </PopoverTrigger>
      <PopoverContent aria-label={t("columns.title")}>
        <p className="px-2 pt-1 pb-1.5 text-sm font-semibold">
          {t("columns.title")}
        </p>
        <ul className="max-h-[min(28rem,55dvh)] overflow-y-auto">
          {available.map((field) => {
            const at = bookmarks.indexOf(field);
            return (
              <li key={field}>
                <button
                  type="button"
                  aria-pressed={at >= 0}
                  onClick={() => onToggle(field)}
                  className="flex min-h-touch w-full items-center gap-2 rounded-md px-2 text-left text-sm focus-ring hover:bg-raised dense:min-h-control"
                >
                  <Bookmark
                    aria-hidden="true"
                    className={cn(
                      "size-3.5 shrink-0",
                      at >= 0 ? "fill-current text-link" : "text-muted",
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {t(`fields.${field}`)}
                  </span>
                  {at >= 0 ? (
                    <span
                      aria-hidden="true"
                      className="text-xs text-muted tabular-nums"
                    >
                      {at + 1}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
        <p className="px-2 pt-2 text-xs text-muted">{t("columns.hint")}</p>
        <Button
          type="button"
          variant="link"
          size="sm"
          className="mt-1"
          onClick={onReset}
        >
          {t("columns.reset")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function CatalogueContent() {
  const t = useTranslations("Customers");
  const stalled = useConnectionStall() !== null;
  const canCreate = useCan("customers", "create");
  const canUpdate = useCan("customers", "update");
  const review = useQuery(api.customers.linking.reviewSummary, {});
  const scope = useCatalogueScope();
  const { state: filters, update } = useCustomerCatalogueState(scope);
  const settled = useDebouncedSearch(filters.search);
  const applied = serverFilters(filters.filters);
  const criteria = {
    search: settled,
    status: filters.status,
    filters: applied ?? null,
  };
  const paging = useCursorPagination({ scope, criteria });
  const scan = useScanContinuation(
    JSON.stringify([criteria, paging.cursor, paging.pageSize]),
  );
  const outcome = useQuery(
    api.customers.catalogue.listCustomersPage,
    filters.search === settled
      ? {
          search: settled,
          ...(filters.status === "ALL" ? {} : { status: filters.status }),
          ...(applied ? { filters: applied } : {}),
          pageSize: paging.pageSize,
          ...(paging.cursor ? { cursor: paging.cursor } : {}),
          ...(scan.cursor ? { scanCursor: scan.cursor } : {}),
        }
      : "skip",
  );
  const sync = useCatalogueSync({
    outcome,
    continuation: scan,
    paging,
    resetKey: JSON.stringify(criteria),
    hasRows: (value) => Boolean(value.page?.length),
  });
  const live =
    outcome?.ok && outcome.value.status === "ready" ? outcome.value : undefined;
  // While a search, status or page loads, the last page stays dimmed.
  const kept = useKeptResult(
    live,
    outcome?.ok === false ? null : scope,
    JSON.stringify([
      filters.search,
      filters.status,
      applied ?? null,
      paging.cursor ?? null,
      paging.pageSize,
    ]),
  );
  const ready = live !== undefined;
  const failed = outcome?.ok === true && outcome.value.status === "reset";
  const customers = kept.data?.page ?? EMPTY_CUSTOMERS;
  const emptyRead =
    outcome?.ok && live?.page.length === 0
      ? JSON.stringify([scope, outcome.requestId])
      : null;
  const [staleEmptyRead, setStaleEmptyRead] = useState<string | null>(null);
  // Reopening the socket does not refresh the last query response.
  if (stalled && emptyRead !== null && staleEmptyRead !== emptyRead)
    setStaleEmptyRead(emptyRead);
  else if (
    !stalled &&
    ready &&
    staleEmptyRead !== null &&
    staleEmptyRead !== emptyRead
  )
    setStaleEmptyRead(null);
  const lastResult =
    stalled || (emptyRead !== null && staleEmptyRead === emptyRead);
  const filtered =
    settled.trim() !== "" ||
    filters.status !== "ACTIVE" ||
    applied !== undefined;
  const searchId = useId();
  const canViewWarehouseData = Boolean(
    review?.ok && review.value.canViewWarehouseData,
  );
  const available = visibleCustomerFields(canViewWarehouseData, canUpdate);
  const {
    bookmarks,
    toggle: toggleBookmark,
    reset,
  } = useCustomerBookmarks(scope);
  const columns = bookmarks.filter((field) => available.includes(field));
  const [expandedRows, setExpandedRows] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const visibleCustomerIds = useMemo(
    () => customers.map((customer) => customer.customerId),
    [customers],
  );
  const expandedVisibleIds = useMemo(
    () =>
      customers
        .filter((customer) => expandedRows.has(customer.customerId))
        .map((customer) => customer.customerId),
    [customers, expandedRows],
  );
  const needsActivityColumns =
    columns.includes("products") || columns.includes("latestJob");
  const activityCustomerIds = needsActivityColumns
    ? visibleCustomerIds
    : expandedVisibleIds;
  const activitySummaries = useQuery(
    api.customers.linking.listCustomerActivitySummaries,
    canViewWarehouseData && activityCustomerIds.length > 0
      ? { customerIds: activityCustomerIds }
      : "skip",
  );
  const activityByCustomerId = useMemo(
    () =>
      new Map(
        activitySummaries?.ok
          ? activitySummaries.value.summaries.map((item) => [
              item.customerId,
              item,
            ])
          : [],
      ),
    [activitySummaries],
  );
  const tagsOutcome = useQuery(api.customers.tags.listCustomerTags, {});
  const tags: readonly CustomerTag[] = useMemo(
    () => (tagsOutcome?.ok ? tagsOutcome.value : []),
    [tagsOutcome],
  );
  const tagById = useMemo(
    () => new Map(tags.map((tag) => [tag.tagId as string, tag])),
    [tags],
  );
  const needsDetailColumns = columns.some(
    (field) =>
      field !== "province" && field !== "products" && field !== "latestJob",
  );
  const detailCustomerIds = needsDetailColumns
    ? visibleCustomerIds
    : expandedVisibleIds;
  const rowDetails = useQuery(
    api.customers.catalogue.listCustomerRowDetails,
    detailCustomerIds.length > 0 ? { customerIds: detailCustomerIds } : "skip",
  );
  const detailById = useMemo(
    () =>
      new Map(
        rowDetails?.ok
          ? rowDetails.value.rows.map((row) => [row.customerId as string, row])
          : [],
      ),
    [rowDetails],
  );
  const filterFields = visibleFilterFields(canUpdate);
  const [sheetOpen, setSheetOpen] = useState(false);
  const setFilters = (next: CustomerFilterState) => update({ filters: next });
  const addTagFilter = (tag: CustomerTag) => {
    const next = appendTagFilter(filters.filters, tag.tagId);
    if (next !== filters.filters) setFilters(next);
  };
  const filterCount = filters.filters.conditions.filter(isReady).length;
  const unresolvedNames = review?.ok ? review.value.unresolvedNameCount : 0;
  const unresolvedScans = review?.ok ? review.value.unresolvedScanCount : 0;
  const reviewHasMore = Boolean(review?.ok && review.value.hasMore);
  return (
    <div className="space-y-3">
      <CollectionToolbar
        value={filters.search}
        // A search-only patch: typing coalesces into one history entry.
        onValueChange={(search) => update({ search })}
        searchLabel={t(canUpdate ? "search" : "searchWithoutTaxId")}
        clearLabel={t("clearSearch")}
        searchId={searchId}
        actions={
          // Filters and Columns stay beside the search; on a phone, status
          // and Add share the next line.
          <>
            <div className="flex shrink-0 items-center gap-2">
              <ToolbarButton
                label={t("filters.title")}
                icon={<Funnel aria-hidden="true" />}
                count={filterCount}
                aria-expanded={sheetOpen}
                onClick={() => setSheetOpen(true)}
              />
              <ColumnsMenu
                available={available}
                bookmarks={columns}
                onToggle={toggleBookmark}
                onReset={reset}
              />
            </div>
            <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
              <Segmented
                label={t("statusFilter")}
                value={filters.status}
                onValueChange={(status) => update({ status })}
                options={[
                  { value: "ACTIVE", label: t("statusActive") },
                  { value: "ARCHIVED", label: t("statusArchived") },
                  { value: "ALL", label: t("statusAll") },
                ]}
                className="mr-auto sm:mr-0"
              />
              {canUpdate ? <SignsLink /> : null}
              <CustomerLineEntry />
              {canCreate ? <NewCustomerAction /> : null}
            </div>
          </>
        }
      />
      <AppliedCustomerFilters
        filters={filters.filters}
        tags={tagById}
        onEdit={() => setSheetOpen(true)}
        onChange={setFilters}
      />
      <CustomerFilterSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        filters={filters.filters}
        onApply={setFilters}
        tags={tags}
        fields={filterFields}
      />
      {review?.ok &&
      review.value.canViewWarehouseData &&
      (unresolvedScans > 0 || reviewHasMore) ? (
        <CustomerReviewLink
          names={unresolvedNames}
          scans={unresolvedScans}
          hasMore={reviewHasMore}
          canReview={review.value.canReview}
        />
      ) : null}
      {outcome !== undefined && !outcome.ok ? (
        // A refused read is an access decision, not a connection problem.
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: outcome.denial.requestId }}
        />
      ) : failed ? (
        // The list changed under a continuation more often than the automatic
        // reset allows; reloading from the first page is the person's call.
        <Notice
          tone="warning"
          role="alert"
          title={t("loadError")}
          body={t("loadErrorBody")}
          testId="customer-list-changed"
          action={
            <Button type="button" variant="outline" onClick={sync.retry}>
              {t("reload")}
            </Button>
          }
        />
      ) : kept.data === undefined ||
        // A kept empty answer is no help: show the loading state instead.
        (kept.stale && customers.length === 0) ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      ) : customers.length === 0 ? (
        <EmptyState
          compact
          announce={!lastResult}
          title={t(
            lastResult
              ? "lastResultEmpty"
              : filtered
                ? "noMatches"
                : "emptyTitle",
          )}
          body={
            lastResult
              ? undefined
              : t(
                  filtered
                    ? "noMatchesBody"
                    : canCreate
                      ? "emptyBody"
                      : "emptyBodyViewOnly",
                )
          }
          action={
            // Only Archived and advanced filters narrow below the default
            // Active list; All already includes it.
            filters.status === "ARCHIVED" || applied !== undefined ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  update({
                    status:
                      filters.status === "ARCHIVED" ? "ACTIVE" : filters.status,
                    filters: { ...filters.filters, conditions: [] },
                  });
                  document.getElementById(searchId)?.focus();
                }}
              >
                {t("clearFilters")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <UpdatingRegion updating={kept.stale} testId="customer-list-updating">
          <CustomerTable
            customers={customers}
            columns={columns}
            available={available}
            bookmarks={bookmarks}
            onBookmark={toggleBookmark}
            details={detailById}
            activity={activityByCustomerId}
            tags={tagById}
            tagOptions={tags}
            canEdit={canUpdate}
            onTagFilter={addTagFilter}
            open={expandedRows}
            onOpenChange={setExpandedRows}
            detailsLoading={
              rowDetails === undefined && detailCustomerIds.length > 0
            }
          />
        </UpdatingRegion>
      )}
      {failed ? null : (
        <CursorPagination
          page={paging.page}
          pageSize={paging.pageSize}
          onPageSizeChange={paging.setPageSize}
          onPrevious={paging.previous}
          onNext={() => {
            if (live) paging.next(live.continueCursor);
          }}
          canPrevious={paging.canPrevious}
          canNext={Boolean(live && !live.isDone)}
          loading={!ready}
        />
      )}
    </div>
  );
}
