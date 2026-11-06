"use client";

import { Check, Circle, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  REQUIRED_FIELDS,
  isComplete,
  type TicketDraft,
  type TicketWrite,
} from "./ticketDraft";

/**
 * Shows which ticket the last scan filled and the specific next missing code.
 * Guidance may wrap on phones; Undo remains beside the live status.
 */
export function ScanProgress({
  tickets,
  written,
  onUndo,
}: {
  tickets: readonly TicketDraft[];
  written: TicketWrite | undefined;
  /** Reverts the latest scan; absent when there is nothing to undo. */
  onUndo?: (() => void) | undefined;
}) {
  const t = useTranslations("JobScan");
  const index = written
    ? tickets.findIndex((ticket) => ticket.key === written.key)
    : -1;
  const ticket = index < 0 ? undefined : tickets[index];
  const completePair = ticket && isComplete(ticket);
  const incomplete = tickets.filter((row) => !isComplete(row)).length;
  const nextIndex = tickets.findIndex((item) => !isComplete(item));
  const nextTicket = tickets[nextIndex];
  const nextField =
    nextTicket &&
    REQUIRED_FIELDS.find((field) => !nextTicket.values[field]?.trim());
  const row = "min-h-5 break-words leading-5";
  return (
    <div className="flex items-center gap-2 rounded-md border border-border py-2 pr-2 pl-3 text-sm">
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="min-w-0 flex-1 space-y-0.5"
      >
        <p className={cn(row, "font-medium")}>
          {completePair && written
            ? t("scanProgressCompletePair", {
                number: index + 1,
                field: t(written.field),
              })
            : ticket && written
              ? t("scanProgressLatest", {
                  number: index + 1,
                  field: t(written.field),
                  code: ticket.values[written.field] ?? "",
                })
              : t("scanProgressWaiting")}
        </p>
        <div
          className={cn(
            row,
            completePair ? "grid gap-1" : "flex gap-4 whitespace-nowrap",
          )}
        >
          {ticket &&
            REQUIRED_FIELDS.map((field) => {
              const done = Boolean(ticket.values[field]?.trim());
              const Icon = done ? Check : Circle;
              return (
                <span
                  key={field}
                  className={cn(
                    "flex min-w-0 flex-wrap items-center gap-1",
                    done ? "text-success" : "text-muted",
                  )}
                >
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  {t(field)}
                  {completePair && (
                    <span className="font-mono font-medium break-all text-text">
                      {ticket.values[field]}
                    </span>
                  )}
                  <span className="sr-only">
                    {t(done ? "scanProgressDone" : "scanProgressMissing")}
                  </span>
                </span>
              );
            })}
        </div>
        <p className={cn(row, "text-muted")}>
          {nextField
            ? t("scanNextField", { number: nextIndex + 1, field: t(nextField) })
            : tickets.length > 0 &&
              t("scanProgressIncomplete", { count: incomplete })}
        </p>
      </div>
      {ticket && onUndo && (
        <Button
          variant="outline"
          size="sm"
          aria-label={t("undoScan", { number: index + 1 })}
          onClick={onUndo}
        >
          <Undo2 className="size-4" aria-hidden="true" />
          {t("undoScanShort")}
        </Button>
      )}
    </div>
  );
}
