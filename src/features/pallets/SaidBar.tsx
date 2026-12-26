"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useStockCommand, valueOf } from "@/features/storageKit";
import { useQuery } from "@/lib/convex/react";
import { packJobRefs } from "@/lib/convex/stockApi";
import type { Said } from "./useJobActions";

/** What was just done, at the foot of the page, with Undo. */
export function SaidBar({
  warehouseId,
  said,
  say,
}: {
  readonly warehouseId: string;
  readonly said: Said | null;
  readonly say: (said: Said | null) => void;
}) {
  const t = useTranslations("PalletsOffice");
  const bar = useRef<HTMLParagraphElement>(null);
  const undo = useStockCommand(packJobRefs.change);
  const back = said?.undo;
  // Undo changes the job as it is now, not as it was when the row was tapped.
  const job = valueOf(
    useQuery(
      packJobRefs.get,
      back ? { warehouseId, jobId: back.jobId } : "skip",
    ),
  );
  return (
    // Not a box of its own, or the bar could not stick to the screen.
    <div role="status" className="contents">
      {said ? (
        <StickyActionBar className="flex min-h-11 items-center gap-2 py-1 pr-1 text-sm [--button-height:2.25rem]">
          <p
            ref={bar}
            tabIndex={-1}
            className="min-w-0 flex-1 wrap-anywhere outline-none"
          >
            {undo.failure?.message ?? said.text}
          </p>
          {back && !undo.failure ? (
            <Button
              variant="ghost"
              size="sm"
              pending={undo.busy}
              disabled={!job}
              onClick={() => {
                if (!job) return;
                // This button goes away; what comes next is said here.
                bar.current?.focus();
                undo.run(
                  { warehouseId, jobId: job.id, rev: job.rev, ...back.set },
                  () => say({ text: t("undone", { number: job.number }) }),
                );
              }}
            >
              {t("undo")}
            </Button>
          ) : null}
          <IconButton
            label={t("close")}
            onClick={() => {
              undo.clear();
              say(null);
            }}
          >
            <X aria-hidden="true" />
          </IconButton>
        </StickyActionBar>
      ) : null}
    </div>
  );
}
