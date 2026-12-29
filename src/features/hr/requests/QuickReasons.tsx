"use client";

import { useTranslations } from "next-intl";

import { optionClasses } from "@/components/ui/optionClasses";
import { cn } from "@/lib/utils";

const REASONS = ["forgot", "broken"] as const;

/** The two reasons that explain most missing times, one tap each. */
export function QuickReasons({
  value,
  disabled,
  onChange,
}: {
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (reason: string) => void;
}) {
  const t = useTranslations("Hr.requestForm.quickReasons");
  return (
    <div role="group" aria-label={t("label")} className="flex flex-wrap gap-2">
      {REASONS.map((reason) => {
        const text = t(reason);
        const chosen = value.trim() === text;
        return (
          <button
            key={reason}
            type="button"
            aria-pressed={chosen}
            disabled={disabled}
            onClick={() => onChange(chosen ? "" : text)}
            className={cn(
              "relative min-h-9 rounded-full border px-3 text-sm focus-ring after:absolute after:inset-x-0 after:-inset-y-1 dense:min-h-control dense:after:hidden",
              optionClasses(chosen),
            )}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}
