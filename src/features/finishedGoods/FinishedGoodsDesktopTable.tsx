"use client";
import { useMemo, type ReactNode } from "react";
import {
  flexRender,
  getCoreRowModel,
  createTable,
  type ColumnDef,
  type CellContext,
} from "@tanstack/react-table";

import {
  ColumnFilter,
  type FilterControlsProps,
  filterLabel,
} from "./CatalogueFilterControls";
import { columns, sortColumn, type FilterColumn } from "./catalogueFilters";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";
import { cn } from "@/lib/utils";
import { useFGText } from "./shared";

/*
 * The wide-screen catalogue table, in its own chunk: phones list cards
 * instead (FinishedGoodsMobileList), so they never download the table engine.
 */
export type CatalogueRow = { id: string; cells: ReactNode[] };
function CatalogueCell({ getValue }: CellContext<CatalogueRow, unknown>) {
  return <>{getValue<ReactNode>()}</>;
}
function CatalogueColumnHeader({
  column,
  tab,
  filterControls,
}: {
  column: FilterColumn;
  tab: "products" | "pallets";
  filterControls?: FilterControlsProps;
}) {
  const { t, tr } = useFGText();
  const label =
    column === "quantity" && tab === "products"
      ? t("copy.total-in-storage-units")
      : filterLabel(column, tab, tr);
  return filterControls ? (
    <ColumnFilter {...filterControls} column={column}>
      {label}
    </ColumnFilter>
  ) : (
    label
  );
}
export function DesktopCatalogueTable({
  title,
  tab,
  rows,
  filterControls,
}: {
  title: string;
  tab: "products" | "pallets";
  rows: CatalogueRow[];
  filterControls?: FilterControlsProps;
}) {
  // This manual table has no internal UI state: create a fresh engine when
  // the authoritative page or column definitions change.
  // Convex owns complete-result filtering, sorting and cursor boundaries.
  const { t } = useFGText();
  const definitions = useMemo<ColumnDef<CatalogueRow>[]>(
    () => [
      ...columns(tab).map((column, index) => ({
        id: column,
        accessorFn: (row: CatalogueRow) => row.cells[index],
        cell: CatalogueCell,
      })),
      {
        id: "actions",
        accessorFn: (row: CatalogueRow) => row.cells[5],
        cell: CatalogueCell,
      },
    ],
    [tab],
  );
  const sorted = filterControls
    ? sortColumn(filterControls.filters.sort)
    : undefined;
  const table = useMemo(() => {
    const engine = createTable<CatalogueRow>({
      onStateChange: () => {},
      renderFallbackValue: null,
      data: rows,
      columns: definitions,
      getRowId: (row) => row.id,
      getCoreRowModel: getCoreRowModel(),
      manualSorting: true,
      manualFiltering: true,
      manualPagination: true,
      pageCount: -1,
      state: {
        sorting: sorted
          ? [
              {
                id: sorted,
                desc: filterControls!.filters.sort.endsWith(":desc"),
              },
            ]
          : [],
      },
    });
    engine.setOptions((previous) => ({
      ...previous,
      state: { ...engine.initialState, ...previous.state },
    }));
    return engine;
  }, [rows, definitions, sorted, filterControls]);

  return (
    <TableScroller label={title}>
      <Table scroll={false} aria-label={title} className="min-w-[720px]">
        <TableHeader>
          <TableRow className="bg-surface">
            {table.getFlatHeaders().map((header, index) => (
              <TableHead
                key={header.id}
                className={cn(
                  header.id === "actions" && "pr-4 text-right",
                  header.id === "quantity" &&
                    "text-right [&_button]:justify-end",
                  index === 0 && "pl-4",
                )}
                aria-sort={
                  header.column.getIsSorted() === "desc"
                    ? "descending"
                    : header.column.getIsSorted() === "asc"
                      ? "ascending"
                      : undefined
                }
              >
                {header.column.id === "actions" ? (
                  <span className="sr-only">{t("copy.actions")}</span>
                ) : (
                  <CatalogueColumnHeader
                    column={columns(tab)[index]!}
                    tab={tab}
                    {...(filterControls ? { filterControls } : {})}
                  />
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow key={row.id}>
              {row.getVisibleCells().map((cell, index) => (
                <TableCell
                  key={cell.id}
                  className={cn(
                    cell.column.id === "actions" && "pr-4 text-right",
                    cell.column.id === "quantity" && "text-right tabular-nums",
                    index === 0 && "max-w-80 py-2 pl-4 whitespace-normal",
                  )}
                >
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableScroller>
  );
}
