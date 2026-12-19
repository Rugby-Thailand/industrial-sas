"use client";

import type { RefObject } from "react";
import { useTranslations } from "next-intl";
import { Notice } from "@/components/ui/Notice";
import { Button } from "@/components/ui/button";

/**
 * Says that unsaved tickets came back from an earlier visit, with a Discard
 * that asks first, or that another tab holds this warehouse's tickets.
 */
export function JobScanDraftNotice({
  restored,
  contended,
  confirm,
  discard,
  focusAfter,
}: {
  restored: number;
  contended: boolean;
  /** The navigation guard's prompt; it runs `action` once discarding is approved. */
  confirm: (action: () => void) => void;
  discard: () => void;
  /** Takes focus once the restored tickets, and this notice, are gone. */
  focusAfter: RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("JobScan");
  if (contended)
    return (
      <Notice testId="job-scan-draft-other-tab" title={t("draftOtherTab")} />
    );
  if (!restored) return null;
  return (
    <Notice
      tone="accent"
      testId="job-scan-draft-restored"
      title={t("draftRestored", { count: restored })}
      action={
        <Button
          variant="link"
          className="px-0"
          onClick={() =>
            confirm(() => {
              discard();
              // After the prompt closes; this button has gone by then.
              setTimeout(() => focusAfter.current?.focus());
            })
          }
        >
          {t("draftDiscard")}
        </Button>
      }
    />
  );
}
