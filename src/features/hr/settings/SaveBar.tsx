"use client";

import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { cn } from "@/lib/utils";

import { WriteFeedback } from "../HrShared";
import type { HrWriteState } from "../useHrWrite";

/**
 * The end of every settings page: when the change applies, and Save. While
 * Save is off, the reason stands in the same place.
 */
export function SaveBar({
  state,
  onRetry,
  note,
  problem,
  locked,
  start,
  onCancel,
  label,
}: {
  readonly state: HrWriteState<unknown>;
  readonly onRetry: () => void;
  readonly note?: ReactNode;
  /** Why it cannot be saved now. */
  readonly problem?: ReactNode;
  readonly locked: boolean;
  /** The day the change starts, where a rule has one. */
  readonly start?: ReactNode;
  /** A way out of a question the bar asks. */
  readonly onCancel?: (() => void) | undefined;
  readonly label?: string | undefined;
}) {
  const t = useTranslations("Hr.settingsPages");
  const form = useTranslations("Hr.form");
  const id = useId();
  const text = problem ?? note;
  return (
    <StickyActionBar className="grid gap-2">
      <WriteFeedback state={state} onRetry={onRetry} />
      <div
        className={cn(
          "flex items-center gap-x-3 gap-y-2",
          start !== undefined && "flex-wrap sm:flex-nowrap",
        )}
      >
        <p
          id={`${id}-note`}
          {...(problem === undefined ? {} : { role: "status" })}
          className={cn(
            "min-w-0 flex-1 text-xs leading-5 empty:hidden",
            start !== undefined && "basis-full sm:basis-0",
            problem === undefined ? "text-muted" : "font-medium text-text",
          )}
        >
          {text}
        </p>
        {start}
        {onCancel === undefined ? null : (
          <Button
            type="button"
            variant="outline"
            className="ml-auto"
            onClick={onCancel}
          >
            {form("cancel")}
          </Button>
        )}
        <Button
          type="submit"
          className={cn("shrink-0", onCancel === undefined && "ml-auto")}
          aria-describedby={text === undefined ? undefined : `${id}-note`}
          disabled={problem !== undefined || locked}
          pending={state.kind === "PENDING"}
          saved={state.kind === "SAVED"}
        >
          {label ?? t("save")}
        </Button>
      </div>
    </StickyActionBar>
  );
}
