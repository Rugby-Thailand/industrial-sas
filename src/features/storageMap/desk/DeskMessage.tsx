"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FocusEvent } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { historyRefs } from "@/lib/convex/stockApi";
import { useStockCommand } from "@/features/storageKit";
import { useDesk } from "./DeskContext";

const SHOWN_MS = 8000;

/**
 * What was just done, at the foot of the panel. It waits while somebody
 * points at it, and says the same sentence again when it happened again.
 */
export function DeskMessage() {
  const t = useTranslations("StockMap");
  const { message, dismissMessage, tell, warehouseId } = useDesk();
  const undo = useStockCommand(historyRefs.undo);
  const bar = useRef<HTMLDivElement>(null);
  /** The message somebody points at. The next one starts anew. */
  const [held, setHeld] = useState<number | null>(null);
  const key = message?.key;
  const waits = (held !== null && held === key) || undo.busy;
  function dismiss() {
    // The focus must not disappear with the button that has it.
    if (bar.current?.contains(document.activeElement))
      bar.current
        .closest("[data-desk-panel]")
        ?.querySelector<HTMLElement>("h2[tabindex]")
        ?.focus({ preventScroll: true });
    dismissMessage();
  }
  const close = useRef(dismiss);
  useEffect(() => {
    close.current = dismiss;
  });
  useEffect(() => {
    if (key === undefined || waits) return;
    const timer = setTimeout(() => close.current(), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [key, waits]);
  // Why it could not be undone takes the place of the message.
  const failed = undo.failure?.message;
  const clear = undo.clear;
  useEffect(() => {
    if (failed === undefined) return;
    tell({ text: failed });
    clear();
  }, [failed, tell, clear]);
  const historyId = message?.historyId;
  return (
    <div role="status" className="shrink-0">
      {message ? (
        <div
          ref={bar}
          tabIndex={-1}
          className="flex min-h-11 items-center gap-2 border-t border-border bg-raised py-1 pr-1 pl-3 text-sm outline-none [--button-height:2.25rem]"
          onPointerEnter={() => setHeld(message.key)}
          onPointerLeave={() => setHeld(null)}
          onFocus={({ target, currentTarget }: FocusEvent) =>
            setHeld(target === currentTarget ? null : message.key)
          }
          onBlur={() => setHeld(null)}
        >
          <p key={message.key} className="min-w-0 flex-1 wrap-anywhere">
            {message.text}
          </p>
          {message.action ? (
            <Button variant="ghost" size="sm" onClick={message.action.run}>
              {message.action.label}
            </Button>
          ) : null}
          {historyId === undefined ? null : (
            <Button
              variant="ghost"
              size="sm"
              disabled={undo.busy}
              onClick={() => {
                // This button goes away; what comes next is said here.
                bar.current?.focus();
                undo.run({ warehouseId, historyId }, () =>
                  tell({ text: t("undone", { text: message.text }) }),
                );
              }}
            >
              {t("undo")}
            </Button>
          )}
          <IconButton variant="ghost" label={t("close")} onClick={dismiss}>
            <X aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
    </div>
  );
}
