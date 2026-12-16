"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

function Table({
  className,
  scroll = true,
  containerClassName,
  ...props
}: React.ComponentProps<"table"> & {
  scroll?: boolean;
  /** Extra classes for the scroll wrapper, such as a max height. */
  containerClassName?: string | undefined;
}) {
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
      className={cn(
        "relative w-full min-w-0 overflow-x-auto",
        containerClassName,
      )}
    >
      {table}
    </div>
  );
}

function TableHeader({
  className,
  sticky = false,
  ...props
}: React.ComponentProps<"thead"> & {
  /** Pin the header to the top of a vertically scrolling container. */
  sticky?: boolean | undefined;
}) {
  return (
    <thead
      data-slot="table-header"
      className={cn(
        "bg-raised [&_tr]:border-b [&_tr]:border-border-strong/35",
        sticky && "sticky top-0 z-10",
        className,
      )}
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

type CellOptions = {
  /** Right-align with tabular figures for numbers. */
  numeric?: boolean | undefined;
  /** Let long text, such as Thai descriptions, wrap. */
  wrap?: boolean | undefined;
};

function cellOptions({ numeric, wrap }: CellOptions) {
  return cn(
    numeric && "text-right tabular-nums",
    wrap && "whitespace-normal break-words",
  );
}

function TableHead({
  className,
  numeric,
  wrap,
  ...props
}: React.ComponentProps<"th"> & CellOptions) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-12 px-4 py-3 text-left align-middle text-xs font-semibold whitespace-nowrap text-foreground dense:h-9 dense:px-3 dense:py-1.5 [&:has([role=checkbox])]:pr-0",
        cellOptions({ numeric, wrap }),
        className,
      )}
      {...props}
    />
  );
}

function TableCell({
  className,
  numeric,
  wrap,
  ...props
}: React.ComponentProps<"td"> & CellOptions) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "h-14 px-4 py-3 align-middle whitespace-nowrap dense:h-10 dense:px-3 dense:py-1.5 [&:has([role=checkbox])]:pr-0",
        cellOptions({ numeric, wrap }),
        className,
      )}
      {...props}
    />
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
};
