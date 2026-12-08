"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { PackingRow } from "./packingRows";

/** Desktop summary of packed units; phones show the card list instead. */
export function PackingSummaryTable({
  rows,
  rowName,
  onSelect,
}: {
  readonly rows: readonly PackingRow[];
  readonly rowName: (index: number) => string;
  readonly onSelect: (id: string) => void;
}) {
  const t = useTranslations("FinishedGoods.copy");
  return (
    <Table className="text-left">
      <caption className="sr-only">{t("packing-summary")}</caption>
      <TableHeader className="bg-transparent">
        <TableRow className="hover:bg-transparent">
          {[
            t("unit"),
            t("quantity"),
            t("outer-dimensions-m"),
            t("dimensions"),
          ].map((label, column) => (
            <TableHead
              key={label}
              scope="col"
              numeric={column === 1 || column === 2}
              className="h-auto pt-0 pr-3 pb-3 pl-0 text-sm font-medium text-muted"
            >
              {label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={r.id} className="border-t border-b-0">
            <TableCell className="h-auto py-3 pr-3 pl-0">
              <Button
                type="button"
                variant="link"
                size="sm"
                className="text-link underline"
                onClick={() => onSelect(r.id)}
              >
                {rowName(i)}
              </Button>
            </TableCell>
            <TableCell numeric className="h-auto py-0 pr-3 pl-0">
              {r.quantity || "—"}
            </TableCell>
            <TableCell numeric className="h-auto py-0 pr-3 pl-0">
              {r.length || "—"} × {r.width || "—"} × {r.height || "—"}
            </TableCell>
            <TableCell wrap className="h-auto p-0">
              {r.checked ? t("checked") : t("needs-checking")}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
