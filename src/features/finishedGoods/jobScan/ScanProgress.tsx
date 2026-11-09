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
    <div className="flex items-start gap-2 text-sm">
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="min-w-0 flex-1 space-y-0.5"
      >
        <p className={cn(row, "text-muted")}>
          {ticket && written
            ? t.rich(
                completePair
                  ? "scanProgressCompletePair"
                  : "scanProgressLatest",
                {
                  number: index + 1,
                  field: t(written.field),
                  value: ticket.values[written.field] ?? "",
                  // A code moves to the next line whole instead of splitting at a hyphen.
                  c: (chunks) => (
                    <span className="font-mono whitespace-nowrap">
                      {chunks}
                    </span>
                  ),
                },
              )
            : t("scanProgressWaiting")}
        </p>
        <div className="sr-only">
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
                  <span className="sr-only">
                    {t(done ? "scanProgressDone" : "scanProgressMissing")}
                  </span>
                </span>
              );
            })}
        </div>
        <p className={cn(row, "font-medium")}>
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
