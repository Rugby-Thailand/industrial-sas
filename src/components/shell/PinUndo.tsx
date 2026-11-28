"use client";

import { useTranslations } from "next-intl";
import { useId, useRef } from "react";

import {
  useQuickMenuPins,
  type QuickMenuPinning,
} from "@/features/dashboard/useQuickMenuPinning";
import { staticDestination } from "@/lib/navigation";
import { cn } from "@/lib/utils";

/**
 * The last direct pin change and its timed Undo. One action button stays
 * mounted through every phase (Undo, Undoing…, Undo again, Retry undo,
 * Dismiss) so keyboard focus never falls to the page.
 */
export function PinUndo({
  pins,
  variant,
}: {
  readonly pins: QuickMenuPinning;
  readonly variant: "inline" | "bar";
}) {
  const t = useTranslations("Navigation");
  const messageId = useId();
  const actionButton = useRef<HTMLButtonElement>(null);
  const undo = pins.undo;
  const message = undo
    ? {
        ready: t(undo.kind === "pinned" ? "pinnedToHome" : "unpinnedFromHome", {
          label: t(staticDestination(undo.key).labelKey),
        }),
        pending: t("undoing"),
        unconfirmed: t("undoUnconfirmed"),
        changed: t("undoChanged"),
        failed: t("undoFailed"),
        limit: t("undoLimit"),
      }[undo.phase]
    : "";
  const announcement = (
    <p
      role="status"
      aria-atomic="true"
      className="sr-only"
      data-testid="pin-undo-announcement"
    >
      {message}
    </p>
  );
  if (undo === null) return <>{announcement}</>;
  const dismiss = () => {
    if (document.activeElement === actionButton.current) {
      const nav = actionButton.current
        ?.closest('[data-slot="sidebar"]')
        ?.querySelector<HTMLElement>("nav");
      const previousPin = nav?.querySelector<HTMLButtonElement>(
        `[data-home-pin="${undo.key}"]`,
      );
      (previousPin ?? nav ?? document.getElementById("main-content"))?.focus();
    }
    pins.dismissUndo();
  };
  const [actionLabel, action] =
    undo.phase === "ready" || undo.phase === "pending"
      ? [t("undo"), pins.undoLast]
      : undo.phase === "unconfirmed"
        ? [t("retryUndo"), pins.retryUndo]
        : [t("dismiss"), dismiss];
  return (
    <>
      {announcement}
      <div
        data-pin-undo=""
        data-phase={undo.phase}
        data-testid={variant === "bar" ? "pin-undo-bar" : "pin-undo"}
        className={cn(
          "flex items-center gap-2 text-sm",
          variant === "inline" ? "text-xs" : "py-0.5",
        )}
      >
        <p
          id={messageId}
          className="min-w-0 flex-1 leading-5 [overflow-wrap:anywhere]"
        >
          {message}
        </p>
        <button
          ref={actionButton}
          type="button"
          aria-describedby={messageId}
          aria-disabled={pins.pending !== null ? true : undefined}
          onClick={pins.pending === null ? action : undefined}
          className="inline-flex min-h-touch shrink-0 items-center rounded-md px-2 font-semibold text-link focus-ring hover:bg-raised aria-disabled:cursor-default aria-disabled:text-muted pointer-fine:min-h-8"
        >
          {actionLabel}
        </button>
      </div>
    </>
  );
}

/**
 * The shell's Undo when no open menu hosts it: after the phone drawer that
 * made the change closes, or on another page.
 */
export function PinUndoBar() {
  const pins = useQuickMenuPins();
  if (pins === null || pins.undoHosted || pins.undo === null) return null;
  return (
    <div className="shrink-0 border-b border-border bg-surface px-3 py-1 lg:px-6">
      <PinUndo pins={pins} variant="bar" />
    </div>
  );
}
