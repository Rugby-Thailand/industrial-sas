"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { historyRefs } from "@/lib/convex/stockApi";
import { useStockCommand } from "../data/useStockCommand";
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
  const [held, setHeld] = useState(false);
  const key = message?.key;
  const waits = held || undo.busy;
  useEffect(() => {
    if (key === undefined || waits) return;
    const timer = setTimeout(dismissMessage, SHOWN_MS);
    return () => clearTimeout(timer);
  }, [key, waits, dismissMessage]);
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
          key={message.key}
          className="flex min-h-11 items-center gap-2 border-t border-border bg-raised py-1 pr-1 pl-3 text-sm [--button-height:2.25rem]"
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
        >
          <p className="min-w-0 flex-1 wrap-anywhere">{message.text}</p>
          {historyId === undefined ? null : (
            <Button
              variant="ghost"
              size="sm"
              disabled={undo.busy}
              onClick={() =>
                undo.run({ warehouseId, historyId }, () =>
                  tell({ text: t("undone", { text: message.text }) }),
                )
              }
            >
              {t("undo")}
            </Button>
          )}
          <IconButton
            variant="ghost"
            label={t("close")}
            onClick={dismissMessage}
          >
            <X aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
    </div>
  );
}
