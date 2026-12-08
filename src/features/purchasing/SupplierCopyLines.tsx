"use client";

import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableRow,
} from "@/components/ui/table";

const CELL = "h-auto py-1 pr-2 pl-0 align-top wrap-anywhere";

/**
 * The supplier copy's order lines. It prints, so it never scrolls: fixed
 * column shares keep it inside the page and long text wraps.
 */
export function SupplierCopyLines({
  caption,
  lines,
}: {
  readonly caption: string;
  readonly lines: readonly {
    readonly key: string;
    readonly description: string;
    readonly terms: string;
    readonly amount: string;
  }[];
}) {
  return (
    <Table
      scroll={false}
      className="table-fixed border-b border-border text-left tabular-nums"
    >
      <TableCaption className="sr-only">{caption}</TableCaption>
      <colgroup>
        <col className="w-[12%]" />
        <col className="w-[32%]" />
        <col className="w-[28%]" />
        <col className="w-[28%]" />
      </colgroup>
      <TableBody>
        {lines.map((line) => (
          <TableRow key={line.key} className="hover:bg-transparent">
            <TableCell wrap className={CELL}>
              {line.key}
            </TableCell>
            <TableCell wrap className={CELL}>
              {line.description}
            </TableCell>
            <TableCell wrap className={CELL}>
              {line.terms}
            </TableCell>
            <TableCell wrap numeric className={`${CELL} pr-0`}>
              {line.amount}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
