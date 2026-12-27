"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { useStockCommand } from "@/features/storageKit";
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
  readonly say: Dispatch<SetStateAction<Said | null>>;
}) {
  const t = useTranslations("PalletsOffice");
  const bar = useRef<HTMLParagraphElement>(null);
  const undo = useStockCommand(packJobRefs.change);
  const back = said?.undo;
  // Why Undo was refused is about what was said then, not about what came next.
  const [undone, setUndone] = useState<Said>();
  const why = undone === said ? undo.failure : undefined;
  // Another job came onto the pallet since. The form asks about that one.
  const refusal =
    why?.code === "JOB_SHARES_A_PALLET"
      ? t("sharesNow", { others: why.values?.others ?? "" })
      : why?.message;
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
            {refusal ?? said.text}
          </p>
          {back && !refusal ? (
            <Button
              variant="ghost"
              size="sm"
              pending={undo.busy}
              onClick={() => {
                // This button goes away; what comes next is said here.
                bar.current?.focus();
                setUndone(said);
                undo.run(
                  {
                    warehouseId,
                    jobId: back.jobId,
                    rev: back.rev,
                    ...back.set,
                  },
                  () =>
                    say((now) =>
                      now === said
                        ? { text: t("undone", { number: back.number }) }
                        : now,
                    ),
                );
              }}
            >
              {t("undo")}
            </Button>
          ) : null}
          <IconButton label={t("close")} onClick={() => say(null)}>
            <X aria-hidden="true" />
          </IconButton>
        </StickyActionBar>
      ) : null}
    </div>
  );
}
