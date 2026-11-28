"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";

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
  const undo = pins.undo;
  if (undo === null) return null;
  const label = t(staticDestination(undo.key).labelKey);
  const message = {
    ready: t(undo.kind === "pinned" ? "pinnedToHome" : "unpinnedFromHome", {
      label,
    }),
    pending: t("undoing"),
    unconfirmed: t("undoUnconfirmed"),
    changed: t("undoChanged"),
    failed: t("undoFailed"),
  }[undo.phase];
  const [actionLabel, action] =
    undo.phase === "ready" || undo.phase === "pending"
      ? [t("undo"), pins.undoLast]
      : undo.phase === "unconfirmed"
        ? [t("retryUndo"), pins.retryUndo]
        : [t("dismiss"), pins.dismissUndo];
  return (
    <div
      data-pin-undo=""
      data-phase={undo.phase}
      data-testid={variant === "bar" ? "pin-undo-bar" : "pin-undo"}
      className={cn(
        "flex items-center gap-2 text-sm",
        variant === "inline"
          ? "-mt-1 px-3 text-xs"
          : "rounded-lg border border-border-strong bg-surface px-3 py-2 shadow-lg",
      )}
    >
      <p
        id={messageId}
        role="status"
        className="min-w-0 flex-1 leading-5 [overflow-wrap:anywhere]"
      >
        {message}
      </p>
      <button
        type="button"
        aria-describedby={messageId}
        aria-disabled={undo.phase === "pending" ? true : undefined}
        onClick={action}
        className="inline-flex min-h-touch shrink-0 items-center rounded-md px-2 font-semibold text-link focus-ring hover:bg-raised aria-disabled:cursor-default aria-disabled:text-muted pointer-fine:min-h-8"
      >
        {actionLabel}
      </button>
    </div>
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
    <div className="pointer-events-none fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 flex justify-center md:inset-x-auto md:end-6">
      <div className="pointer-events-auto w-full max-w-sm">
        <PinUndo pins={pins} variant="bar" />
      </div>
    </div>
  );
}
