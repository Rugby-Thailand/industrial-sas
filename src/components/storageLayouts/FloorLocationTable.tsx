"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  LayoutGrid,
  List,
} from "lucide-react";
import { useStorageLayoutMobile } from "./useStorageLayoutMobile";
import { useLocale, useTranslations } from "next-intl";
import { memo, useMemo, useState, useEffect, type ReactNode } from "react";

import { DescriptionList } from "@/components/ui/DescriptionList";
import { PaginationFooter } from "@/components/system/PaginationFooter";
import { CollectionToolbar } from "@/components/system/CollectionToolbar";
import { IconButton } from "@/components/ui/IconButton";
import { SelectControl } from "@/components/ui/SelectControl";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";
import { Segmented } from "@/components/ui/Segmented";
import {
  PageSizeSelect,
  LOCAL_PAGE_SIZES,
} from "@/components/system/PageSizeSelect";

import { cn } from "@/lib/utils";
import { LocationFilters, type LocationFilter } from "./LocationFilters";
import {
  locationInventory,
  matchingStorageLocations,
} from "@/lib/storageLayouts/locationSelectors";
import type { StorageZoneRow } from "@/lib/convex/storageLayoutApi";

import {
  FloorWorkspaceLocationList,
  type LocationSort,
} from "./FloorWorkspaceLocationList";
type SortKey = LocationSort["key"];

function LocationTable({
  zones,
  selectedId,
  onSelect,
  search,
  onSearchChange,
  actions,
  onClearSelection,
  groupedPositions = false,
  workspace = false,
  details,
  onShowMap,
}: {
  readonly zones: readonly StorageZoneRow[];
  readonly selectedId?: string | undefined;
  readonly onSelect: (id: string) => void;
  readonly search?: string;
  readonly onSearchChange?: (value: string) => void;
  readonly actions?: ReactNode;
  readonly onClearSelection?: () => void;
  readonly groupedPositions?: boolean;
  readonly workspace?: boolean;
  readonly details?: ReactNode;
  readonly onShowMap?: () => void;
}) {
  const locale = useLocale();
  const mobile = useStorageLayoutMobile();
  const thai = locale === "th";
  const [localSearch, setLocalSearch] = useState("");
  const query = search ?? localSearch;
  const [layout, setLayout] = useState<"table" | "grid">("table");
  const [filters, setFilters] = useState<readonly LocationFilter[]>([]);
  const [pageSize, setPageSize] = useState(25);
  const [pagination, setPagination] = useState({ page: 0, revealKey: "" });
  const [sort, setSort] = useState<LocationSort>({
    key: "code",
    descending: false,
  });
  const number = useMemo(
    () => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }),
    [locale],
  );
  const tableText = useTranslations("StorageLayouts.locationTable");
  const labels = {
    search: tableText("search"),
    filters: tableText("filters"),
    table: tableText("table"),
    grid: tableText("grid"),
    vacant: tableText("vacant"),
    stored: tableText("stored"),
    reserved: tableText("reserved"),
    unmeasured: tableText("unmeasured"),
    clear: tableText("clear"),
    sort: tableText("sort"),
    code: tableText("code"),
    label: tableText("label"),
    units: tableText("units"),
    direction: tableText("direction"),
    title: tableText("title"),
    empty: tableText("empty"),
    dimensions: tableText("dimensions"),
    incomplete: tableText("incomplete"),
    size: tableText("size"),
    previous: tableText("previous"),
    next: tableText("next"),
  };
  const sorted = useMemo(() => {
    const collator = new Intl.Collator(locale, {
      numeric: true,
      sensitivity: "base",
    });
    return matchingStorageLocations(zones, query)
      .map((zone) => ({ zone, counts: locationInventory(zone) }))
      .filter(({ counts }) => {
        return (
          !filters.length ||
          filters.some((filter) =>
            filter === "empty"
              ? counts.units === 0 && !counts.incomplete
              : counts[filter as "stored" | "reserved" | "unmeasured"] > 0,
          )
        );
      })
      .sort((a, b) => {
        const primary =
          sort.key === "units"
            ? a.counts.units - b.counts.units
            : collator.compare(a.zone[sort.key], b.zone[sort.key]);
        return (
          (sort.descending ? -primary : primary) ||
          collator.compare(a.zone.code, b.zone.code) ||
          a.zone.zoneId.localeCompare(b.zone.zoneId)
        );
      });
  }, [locale, sort, zones, query, filters]);
  const selectedIndex = sorted.findIndex(
    ({ zone }) => zone.zoneId === selectedId,
  );
  useEffect(() => {
    if (filters.length && selectedId && selectedIndex < 0) onClearSelection?.();
  }, [filters.length, selectedId, selectedIndex, onClearSelection]);
  // Only a selection/order/size change reveals the selected row. A manual
  // page change retains selection without snapping back to its page.
  const revealKey = `${selectedId ?? ""}:${selectedIndex}:${pageSize}`;
  const page =
    pagination.revealKey === revealKey
      ? pagination.page
      : selectedIndex >= 0
        ? Math.floor(selectedIndex / pageSize)
        : 0;
  if (pagination.revealKey !== revealKey) setPagination({ page, revealKey });
  function setPage(next: number) {
    setPagination({ page: next, revealKey });
  }
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const first = currentPage * pageSize;
  const visible = sorted.slice(first, first + pageSize);
  const countText = thai
    ? `${number.format(sorted.length ? first + 1 : 0)}–${number.format(first + visible.length)} จาก ${number.format(sorted.length)} ${groupedPositions ? "กลุ่มตำแหน่ง" : "จุดจัดเก็บ"}`
    : `${number.format(sorted.length ? first + 1 : 0)}–${number.format(first + visible.length)} of ${number.format(sorted.length)} ${groupedPositions ? "position groups" : "locations"}`;
  function sortHeader(key: SortKey, label: string) {
    const active = sort.key === key;
    const Icon = active ? (sort.descending ? ArrowDown : ArrowUp) : ArrowUpDown;
    return (
      <TableHead
        scope="col"
        aria-sort={
          active ? (sort.descending ? "descending" : "ascending") : "none"
        }
        numeric={key === "units"}
        className={HEAD}
      >
        <button
          type="button"
          className="inline-flex min-h-touch items-center gap-2 text-xs font-semibold"
          onClick={() => {
            setSort({ key, descending: active ? !sort.descending : false });
            setPage(0);
          }}
        >
          {label}
          <Icon aria-hidden="true" className="size-3.5" />
        </button>
      </TableHead>
    );
  }
  if (workspace)
    return (
      <FloorWorkspaceLocationList
        rows={visible}
        showLabel={sorted.some(({ zone }) => zone.code !== zone.label)}
        selection={{
          ...(selectedId === undefined ? {} : { id: selectedId }),
          onSelect,
          details,
          ...(onShowMap ? { onShowMap } : {}),
        }}
        pagination={{
          page: currentPage,
          pages,
          size: pageSize,
          countText,
          onPage: setPage,
          onSize: (size) => {
            setPageSize(size);
            setPage(0);
          },
        }}
        sorting={{
          ...sort,
          onChange: (next) => {
            setSort(next);
            setPage(0);
          },
        }}
        labels={labels}
        number={number}
        mobile={mobile}
        thai={thai}
      />
    );
  return (
    <div className="min-w-0 space-y-3">
      <p role="status" className="sr-only">
        {countText}
      </p>
      {
        <CollectionToolbar
          value={query}
          searchLabel={labels.search}
          clearLabel={thai ? "ล้างการค้นหา" : "Clear search"}
          onValueChange={(value) => {
            setLocalSearch(value);
            onSearchChange?.(value);
            setPage(0);
          }}
          actions={
            <>
              <LocationFilters
                filters={filters}
                onFilters={(next) => {
                  setFilters(next);
                  setPage(0);
                }}
              />
              <Segmented
                className="max-[580px]:hidden"
                label={thai ? "รูปแบบรายการ" : "Location view"}
                value={layout}
                onValueChange={setLayout}
                options={[
                  {
                    value: "table",
                    label: (
                      <>
                        <List aria-hidden="true" />
                        <span className="sr-only">{labels.table}</span>
                      </>
                    ),
                  },
                  {
                    value: "grid",
                    label: (
                      <>
                        <LayoutGrid aria-hidden="true" />
                        <span className="sr-only">{labels.grid}</span>
                      </>
                    ),
                  },
                ]}
              />
              {actions}
            </>
          }
        />
      }
      <div>
        {mobile ? (
          <>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm text-muted">
                {labels.sort}
                <SelectControl
                  label={labels.sort}
                  value={sort.key}
                  options={[
                    { value: "code", label: labels.code },
                    { value: "label", label: labels.label },
                    { value: "units", label: labels.units },
                  ]}
                  placeholder={labels.sort}
                  emptyLabel={labels.sort}
                  onValueChange={(key) => {
                    if (key === "code" || key === "label" || key === "units")
                      setSort({ key, descending: sort.descending });
                  }}
                />
              </label>
              <IconButton
                type="button"
                variant="ghost"
                label={labels.direction}
                onClick={() =>
                  setSort({ ...sort, descending: !sort.descending })
                }
              >
                {sort.descending ? (
                  <ArrowDown aria-hidden="true" />
                ) : (
                  <ArrowUp aria-hidden="true" />
                )}
              </IconButton>
            </div>
            <div
              role="list"
              aria-label={labels.title}
              className="divide-y divide-border overflow-hidden rounded-lg border border-border"
            >
              {visible.map(({ zone, counts }) => (
                <div role="listitem" key={zone.zoneId}>
                  <button
                    type="button"
                    aria-pressed={selectedId === zone.zoneId}
                    aria-label={`${thai ? "เลือกจุดจัดเก็บ" : "Select location"} ${zone.code} · ${zone.label}`}
                    onClick={() => onSelect(zone.zoneId)}
                    className="grid min-h-16 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 bg-surface p-3 text-left hover:bg-raised aria-pressed:bg-selected"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold break-words">
                        {zone.code}
                      </span>
                      {zone.label !== zone.code && (
                        <span className="block text-xs break-words text-muted">
                          {zone.label}
                        </span>
                      )}
                      <span className="mt-1 block text-xs text-muted">
                        {number.format(zone.widthMm / 1000)} ×{" "}
                        {number.format(zone.depthMm / 1000)} ×{" "}
                        {number.format(zone.maxStackHeightMm / 1000)} m
                      </span>
                    </span>
                    <span className="text-right text-xs">
                      <span className="block rounded-md bg-raised px-2 py-1">
                        {counts.incomplete
                          ? labels.unmeasured
                          : counts.units
                            ? labels.stored
                            : labels.vacant}
                      </span>
                      <span className="mt-1 block text-muted">
                        {counts.totalIncomplete ? "≥ " : ""}
                        {number.format(counts.units)} {labels.units}
                      </span>
                      {counts.reserved > 0 && (
                        <span className="mt-1 block text-muted">
                          {labels.reserved}: {number.format(counts.reserved)}
                        </span>
                      )}
                    </span>
                  </button>
                </div>
              ))}
              {!visible.length && (
                <p className="p-6 text-center text-muted">{labels.empty}</p>
              )}
            </div>
          </>
        ) : layout === "grid" ? (
          <>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 text-sm text-muted">
                {labels.sort}
                <SelectControl
                  label={labels.sort}
                  value={sort.key}
                  options={[
                    { value: "code", label: labels.code },
                    { value: "label", label: labels.label },
                    { value: "units", label: labels.units },
                  ]}
                  placeholder={labels.sort}
                  emptyLabel={labels.sort}
                  onValueChange={(key) => {
                    if (key === "code" || key === "label" || key === "units")
                      setSort({ key, descending: sort.descending });
                  }}
                />
              </label>
              <IconButton
                type="button"
                variant="ghost"
                label={labels.direction}
                onClick={() =>
                  setSort({ ...sort, descending: !sort.descending })
                }
              >
                {sort.descending ? (
                  <ArrowDown aria-hidden="true" />
                ) : (
                  <ArrowUp aria-hidden="true" />
                )}
              </IconButton>
            </div>
            <div
              role="list"
              aria-label={labels.title}
              className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
            >
              {visible.map(({ zone, counts }) => (
                <div
                  role="listitem"
                  key={zone.zoneId}
                  className={cn(
                    "relative space-y-3 rounded-lg border border-border p-4",
                    selectedId === zone.zoneId
                      ? "bg-selected"
                      : "bg-surface hover:bg-raised",
                  )}
                >
                  {/* A button holds text only, so the facts sit beside it;
                      its area still covers the whole card. */}
                  <button
                    type="button"
                    aria-pressed={selectedId === zone.zoneId}
                    aria-label={`${thai ? "เลือกจุดจัดเก็บ" : "Select location"} ${zone.code} · ${zone.label}`}
                    onClick={() => onSelect(zone.zoneId)}
                    className="block w-full space-y-3 text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                  >
                    {/* An equal code would repeat the name below it. */}
                    {zone.label !== zone.code && (
                      <span className="block text-xs break-words text-muted">
                        {zone.code}
                      </span>
                    )}
                    <span className="block font-medium break-words">
                      {zone.label}
                    </span>
                  </button>
                  <div className="text-sm text-muted">
                    {number.format(zone.widthMm / 1000)} ×{" "}
                    {number.format(zone.depthMm / 1000)} ×{" "}
                    {number.format(zone.maxStackHeightMm / 1000)} m
                  </div>
                  <DescriptionList
                    layout="columns"
                    className="tabular-nums"
                    items={(
                      [
                        [labels.units, counts.units, counts.totalIncomplete],
                        [labels.stored, counts.stored, counts.incomplete],
                        [labels.reserved, counts.reserved, counts.incomplete],
                        [labels.unmeasured, counts.unmeasured, false],
                      ] as const
                    ).map(([label, count, incomplete]) => ({
                      label,
                      value: `${incomplete ? "≥ " : ""}${number.format(count)}`,
                    }))}
                  />
                </div>
              ))}
            </div>
            {!visible.length ? (
              <p className="py-8 text-center text-muted">{labels.empty}</p>
            ) : null}
          </>
        ) : (
          <TableScroller label={labels.title}>
            <Table scroll={false} className="min-w-[52rem] bg-surface">
              <caption className="sr-only">{labels.title}</caption>
              <TableHeader sticky className="text-text">
                <TableRow className="hover:bg-transparent">
                  {sortHeader("code", labels.code)}
                  {sortHeader("label", labels.label)}
                  <TableHead scope="col" className={HEAD}>
                    {labels.dimensions}
                  </TableHead>
                  {sortHeader("units", labels.units)}
                  {[labels.stored, labels.reserved, labels.unmeasured].map(
                    (label) => (
                      <TableHead
                        scope="col"
                        key={label}
                        numeric
                        className={HEAD}
                      >
                        {label}
                      </TableHead>
                    ),
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map(({ zone, counts }) => (
                  <TableRow
                    key={zone.zoneId}
                    data-state={
                      selectedId === zone.zoneId ? "selected" : undefined
                    }
                    className="cursor-pointer"
                    onClick={() => onSelect(zone.zoneId)}
                  >
                    <TableCell className="h-auto max-w-48 px-3 py-0 whitespace-normal">
                      <button
                        type="button"
                        aria-pressed={selectedId === zone.zoneId}
                        aria-label={`${thai ? "เลือกจุดจัดเก็บ" : "Select location"} ${zone.code} · ${zone.label}`}
                        className="min-h-touch text-left font-medium break-words text-link"
                      >
                        {zone.code}
                      </button>
                    </TableCell>
                    <TableCell wrap className={`${CELL} max-w-80 min-w-48`}>
                      {zone.label}
                    </TableCell>
                    <TableCell className={`${CELL} text-muted tabular-nums`}>
                      {number.format(zone.widthMm / 1000)} ×{" "}
                      {number.format(zone.depthMm / 1000)} ×{" "}
                      {number.format(zone.maxStackHeightMm / 1000)}
                    </TableCell>
                    <TableCell numeric className={CELL}>
                      {counts.totalIncomplete ? "≥ " : ""}
                      {number.format(counts.units)}
                    </TableCell>
                    <TableCell numeric className={CELL}>
                      {counts.incomplete ? "≥ " : ""}
                      {number.format(counts.stored)}
                    </TableCell>
                    <TableCell numeric className={CELL}>
                      {counts.incomplete ? "≥ " : ""}
                      {number.format(counts.reserved)}
                    </TableCell>
                    <TableCell numeric className={CELL}>
                      {number.format(counts.unmeasured)}
                    </TableCell>
                  </TableRow>
                ))}
                {!visible.length ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell
                      colSpan={7}
                      className="h-auto px-4 py-8 text-center text-muted"
                    >
                      {labels.empty}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </TableScroller>
        )}
      </div>
      {visible.some(({ counts }) => counts.incomplete) ? (
        <p className="text-xs text-muted">{labels.incomplete}</p>
      ) : null}
      <PaginationFooter
        label={thai ? "หน้ารายการจุดจัดเก็บ" : "Storage location pages"}
        pageSizeControl={
          <PageSizeSelect
            label={labels.size}
            value={pageSize}
            sizes={LOCAL_PAGE_SIZES}
            onValueChange={(size) => {
              setPageSize(size);
              setPage(0);
            }}
          />
        }
        status={
          <>
            {thai ? "หน้า" : "Page"} {number.format(currentPage + 1)} /{" "}
            {number.format(pages)}
          </>
        }
        previousLabel={labels.previous}
        nextLabel={labels.next}
        canPrevious={currentPage > 0}
        canNext={currentPage < pages - 1}
        onPrevious={() => setPage(currentPage - 1)}
        onNext={() => setPage(currentPage + 1)}
      />
    </div>
  );
}

export const FloorLocationTable = memo(LocationTable);

const HEAD = "h-auto px-3 py-0";
const CELL = "h-auto px-3 py-2";
