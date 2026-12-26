"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

/**
 * Steps on one line: filled and ticked when done, outlined for the one to do
 * now. `current` is null once every step is done.
 */
export function StepTrack<Step extends string>({
  steps,
  current,
  label,
}: {
  readonly steps: readonly { readonly key: Step; readonly name: string }[];
  readonly current: Step | null;
  readonly label: string;
}) {
  const t = useTranslations("Hr.payRun");
  const at =
    current === null
      ? steps.length
      : steps.findIndex((step) => step.key === current);
  return (
    <ol
      aria-label={label}
      className="isolate grid auto-cols-fr grid-flow-col text-center text-xs leading-5 text-muted"
    >
      {steps.map((step, index) => {
        const done = index < at;
        const now = index === at;
        return (
          <li
            key={step.key}
            aria-current={now ? "step" : undefined}
            className={cn(
              "relative flex min-w-0 flex-col items-center gap-1",
              now && "font-semibold text-text",
            )}
          >
            {index === 0 ? null : (
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-[9px] right-1/2 h-0.5 w-full",
                  index <= at ? "bg-data-1" : "bg-border-strong",
                )}
              />
            )}
            <span
              aria-hidden="true"
              className={cn(
                "relative z-1 grid size-5 place-items-center rounded-full border-2 bg-canvas",
                done
                  ? "border-data-1 bg-data-1 text-canvas"
                  : now
                    ? "border-data-1"
                    : "border-border-strong",
              )}
            >
              {done ? <Check className="size-3" strokeWidth={3.5} /> : null}
            </span>
            <span className="max-w-full">
              {step.name}
              {done ? <span className="sr-only"> {t("stepDone")}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
