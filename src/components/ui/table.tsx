"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

function Table({
  className,
  scroll = true,
  ...props
}: React.ComponentProps<"table"> & { scroll?: boolean }) {
  const table = (
    <table
      data-slot="table"
      className={cn("w-full caption-bottom text-sm", className)}
      {...props}
    />
  );
  if (!scroll) return table;
  return (
    <div
      data-slot="table-container"
      className="relative w-full min-w-0 overflow-x-auto"
    >
      {table}
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return (
    <thead
      data-slot="table-header"
      className={cn("bg-raised [&_tr]:border-b", className)}
      {...props}
    />
  );
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t border-border bg-raised font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b border-border transition-colors hover:bg-raised data-[state=selected]:bg-selected",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Column priority, decided by the caller per task (UX-060):
 * - `essential` (default): identity, status and the row action. Always shown.
 * - `secondary`: shown from `md` up. Below that the column is hidden, so the
 *   caller must repeat its value in the row's `TableRowDetails`.
 * Priority changes presentation only; exports keep the full authorized schema.
 */
export type ColumnPriority = "essential" | "secondary";
const priorityClass = (priority: ColumnPriority) =>
  priority === "secondary" ? "max-md:hidden" : undefined;

function TableHead({
  className,
  priority = "essential",
  ...props
}: React.ComponentProps<"th"> & { priority?: ColumnPriority }) {
  return (
    <th
      data-slot="table-head"
      data-priority={priority}
      className={cn(
        "h-12 px-4 py-3 text-left align-middle text-xs font-semibold whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
        priorityClass(priority),
        className,
      )}
      {...props}
    />
  );
}

function TableCell({
  className,
  priority = "essential",
  ...props
}: React.ComponentProps<"td"> & { priority?: ColumnPriority }) {
  return (
    <td
      data-slot="table-cell"
      data-priority={priority}
      className={cn(
        "h-14 px-4 py-3 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        priorityClass(priority),
        className,
      )}
      {...props}
    />
  );
}

/**
 * The secondary values of one row, below `md` only: a native disclosure in
 * an essential cell (usually the identity cell), so keyboard and touch open it
 * without a new history entry or overlay. `summary` names it, e.g. "Details".
 */
function TableRowDetails({
  summary,
  fields,
  className,
}: {
  summary: string;
  fields: readonly {
    readonly label: string;
    readonly value: React.ReactNode;
  }[];
  className?: string;
}) {
  if (fields.length === 0) return null;
  return (
    <details
      data-slot="table-row-details"
      className={cn("mt-1 whitespace-normal md:hidden", className)}
    >
      <summary className="inline-flex min-h-touch cursor-pointer items-center text-xs font-medium text-link focus-ring">
        {summary}
      </summary>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {fields.map((field) => (
          <React.Fragment key={field.label}>
            <dt className="text-muted">{field.label}</dt>
            <dd className="min-w-0 [overflow-wrap:anywhere] text-text">
              {field.value}
            </dd>
          </React.Fragment>
        ))}
      </dl>
    </details>
  );
}

function TableCaption({
  className,
  ...props
}: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-sm text-muted", className)}
      {...props}
    />
  );
}

export {
  Table,
  TableHeader,
  TableBody,
  TableFooter,
  TableHead,
  TableRow,
  TableCell,
  TableCaption,
  TableRowDetails,
};
