"use client";

import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";

export const COLORS = [
  "sky",
  "teal",
  "green",
  "amber",
  "rose",
  "violet",
  "slate",
] as const;
export type ShiftColor = (typeof COLORS)[number];
const SWATCH: Readonly<Record<ShiftColor, string>> = {
  sky: "bg-sky-600",
  teal: "bg-teal-600",
  green: "bg-green-600",
  amber: "bg-amber-500",
  rose: "bg-rose-600",
  violet: "bg-violet-600",
  slate: "bg-slate-600",
};

export interface ShiftRow {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly description?: string;
  readonly color: ShiftColor;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly startTime: string;
  readonly endTime: string;
  readonly endsNextDay: boolean;
  readonly breakMinutes: number;
  readonly version: number;
}

export function Swatch({ color }: { readonly color: ShiftColor }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-2.5 shrink-0 rounded-full ${SWATCH[color] ?? SWATCH.slate}`}
    />
  );
}

const HEAD = "h-auto px-3 py-2 text-sm font-medium text-muted";
const CELL = "h-auto px-3 py-2";

/** The site's shift definitions, each with an edit action. */
export function ShiftsTable({
  items,
  disabled,
  onEdit,
}: {
  readonly items: readonly ShiftRow[];
  readonly disabled: boolean;
  readonly onEdit: (id: string) => void;
}) {
  const t = useTranslations("Hr.shifts");
  return (
    <TableScroller label={t("tableLabel")}>
      <Table scroll={false} className="min-w-[40rem]">
        <TableHeader className="bg-transparent">
          <TableRow className="text-left hover:bg-transparent">
            <TableHead scope="col" className={HEAD}>
              {t("code")}
            </TableHead>
            <TableHead scope="col" className={HEAD}>
              {t("name")}
            </TableHead>
            <TableHead scope="col" className={HEAD}>
              {t("time")}
            </TableHead>
            <TableHead scope="col" className={HEAD}>
              {t("status")}
            </TableHead>
            <TableHead scope="col" className={HEAD}>
              <span className="sr-only">{t("manage")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((row) => (
            <TableRow key={row.id}>
              <TableHead
                scope="row"
                className="h-auto px-3 py-2 text-sm text-text"
              >
                <span className="inline-flex items-center gap-2">
                  <Swatch color={row.color} />
                  {row.code}
                </span>
              </TableHead>
              <TableCell wrap className={CELL}>
                <span className="block text-text">{row.name}</span>
                {row.description ? (
                  <span className="block text-xs text-muted">
                    {row.description}
                  </span>
                ) : null}
              </TableCell>
              <TableCell className={`${CELL} tabular-nums`}>
                {t("timeValue", {
                  start: row.startTime,
                  end: row.endTime,
                  breakMinutes: row.breakMinutes,
                })}
                {row.endsNextDay ? (
                  <span className="block text-xs text-muted">
                    {t("nextDay")}
                  </span>
                ) : null}
              </TableCell>
              <TableCell className={CELL}>
                <StatusBadge
                  tone={row.status === "ACTIVE" ? "success" : "muted"}
                  label={t(row.status === "ACTIVE" ? "active" : "inactive")}
                />
              </TableCell>
              <TableCell className={`${CELL} text-right`}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={disabled}
                  aria-label={t("editLabel", { code: row.code })}
                  onClick={() => onEdit(row.id)}
                >
                  <Pencil aria-hidden="true" />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableScroller>
  );
}
