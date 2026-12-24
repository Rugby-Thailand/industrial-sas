"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { IconButton } from "@/components/ui/IconButton";
import { useDesk } from "./DeskContext";

const SHOWN_MS = 8000;

/**
 * What was just done, at the foot of the panel. It waits while somebody
 * points at it, and says the same sentence again when it happened again.
 */
export function DeskMessage() {
  const t = useTranslations("StockMap");
  const { message, dismissMessage } = useDesk();
  const [held, setHeld] = useState(false);
  const key = message?.key;
  useEffect(() => {
    if (key === undefined || held) return;
    const timer = setTimeout(dismissMessage, SHOWN_MS);
    return () => clearTimeout(timer);
  }, [key, held, dismissMessage]);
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
