"use client";

import { useAuth } from "@clerk/nextjs";
import { useQuery } from "@/lib/convex/react";
import {
  Bookmark,
  ChevronRight,
  Columns3,
  Funnel,
  Link2,
  Plus,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Popover } from "radix-ui";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import { CollectionToolbar } from "@/components/system/CollectionToolbar";
import { CursorPagination } from "@/components/system/CursorPagination";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { useConnectionStall } from "@/components/system/connectionStall";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { choiceTargetClassName } from "@/components/ui/CheckboxControl";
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
import { CustomerLineEntry } from "./CustomerLineEntry";
import { AppliedCustomerFilters, CustomerFilterSheet } from "./CustomerFilters";
import { CustomerTable } from "./CustomerTable";
import type { CustomerTag } from "./CustomerTags";
import {
  CUSTOMER_FIELDS,
  useCustomerBookmarks,
  type CustomerField,
} from "./customerColumns";
import {
  isReady,
  serverFilters,
  type CustomerFilterState,
  type FilterField,
} from "./customerFilterState";
import { useCustomerCatalogueState } from "./useCustomerCatalogueState";
import { CustomerGate } from "./customerAccess";
import { useCan } from "@/hooks/useCan";

export function CustomerCatalogue() {
  const t = useTranslations("Customers");
  return (
    <CustomerGate loadingLabel={t("loading")}>
      <CatalogueContent />
    </CustomerGate>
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
    <Popover.Root>
      <Popover.Trigger asChild>
        <ToolbarButton
          label={t("columns.title")}
          icon={<Columns3 aria-hidden="true" />}
        />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={t("columns.title")}
          align="end"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 w-64 max-w-[calc(100vw-1rem)] rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-lg"
        >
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
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function CatalogueContent() {
  const t = useTranslations("Customers");
  const stalled = useConnectionStall() !== null;
  const { userId, orgId } = useAuth();
  const canCreate = useCan("customers", "create");
  const canUpdate = useCan("customers", "update");
  const review = useQuery(api.customers.linking.reviewSummary, {});
  const scope = `customers:${orgId ?? "null"}:${userId ?? "anonymous"}`;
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
  const customers = kept.data?.page ?? [];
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
  const statusGroup = useId();
  const searchId = useId();
  const canViewWarehouseData = Boolean(
    review?.ok && review.value.canViewWarehouseData,
  );
  const activitySummaries = useQuery(
    api.customers.linking.listCustomerActivitySummaries,
    canViewWarehouseData && customers.length > 0
      ? { customerIds: customers.map((customer) => customer.customerId) }
      : "skip",
  );
  const activityByCustomerId = new Map(
    activitySummaries?.ok
      ? activitySummaries.value.summaries.map((item) => [item.customerId, item])
      : [],
  );
  const tagsOutcome = useQuery(api.customers.tags.listCustomerTags, {});
  const tags: readonly CustomerTag[] = tagsOutcome?.ok ? tagsOutcome.value : [];
  const tagById = new Map(tags.map((tag) => [tag.tagId as string, tag]));
  const rowDetails = useQuery(
    api.customers.catalogue.listCustomerRowDetails,
    customers.length > 0
      ? { customerIds: customers.map((customer) => customer.customerId) }
      : "skip",
  );
  const detailById = new Map(
    rowDetails?.ok
      ? rowDetails.value.rows.map((row) => [row.customerId as string, row])
      : [],
  );
  const available = CUSTOMER_FIELDS.filter(
    (field) =>
      ((field !== "products" && field !== "latestJob") ||
        canViewWarehouseData) &&
      (field !== "taxId" || canUpdate),
  );
  const {
    bookmarks,
    toggle: toggleBookmark,
    reset,
  } = useCustomerBookmarks(scope);
  const columns = bookmarks.filter((field) => available.includes(field));
  const filterFields: FilterField[] = [
    "tags",
    "province",
    "contact",
    "phone",
    "address",
    ...(canUpdate ? (["taxId"] as const) : []),
    "notes",
  ];
  const [sheetOpen, setSheetOpen] = useState(false);
  const setFilters = (next: CustomerFilterState) => update({ filters: next });
  const addTagFilter = (tag: CustomerTag) => {
    const current = filters.filters;
    const at = current.conditions.findIndex(
      (c) => c.field === "tags" && c.op !== "none",
    );
    const existing = at >= 0 ? current.conditions[at] : undefined;
    if (existing?.field === "tags") {
      if (existing.tagIds.includes(tag.tagId)) return;
      setFilters({
        ...current,
        conditions: current.conditions.map((c, i) =>
          i === at && c.field === "tags"
            ? { ...c, op: "all", tagIds: [...c.tagIds, tag.tagId] }
            : c,
        ),
      });
    } else
      setFilters({
        ...current,
        conditions: [
          ...current.conditions,
          { field: "tags", op: "any", tagIds: [tag.tagId] },
        ],
      });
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
              <fieldset className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3">
                <legend className="sr-only">{t("statusFilter")}</legend>
                {(["ACTIVE", "ARCHIVED", "ALL"] as const).map((status) => (
                  <label key={status} className={choiceTargetClassName}>
                    <input
                      type="radio"
                      name={statusGroup}
                      value={status}
                      className="size-4 accent-link focus-ring"
                      checked={filters.status === status}
                      onChange={() => update({ status })}
                    />
                    {t(
                      {
                        ACTIVE: "statusActive",
                        ARCHIVED: "statusArchived",
                        ALL: "statusAll",
                      }[status],
                    )}
                  </label>
                ))}
              </fieldset>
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
