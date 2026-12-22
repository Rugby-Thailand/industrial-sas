import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * The theme's own sizes (`--spacing-*` in globals.css). Without them the
 * merger keeps both `min-h-touch` and a caller's `min-h-8`, and stylesheet
 * order picks the winner instead of the caller.
 */
export const THEME_SPACING = [
  "touch",
  "button",
  "control",
  "row",
  "label",
  "field",
  "section",
  "group",
] as const;

const twMerge = extendTailwindMerge({
  extend: { theme: { spacing: [...THEME_SPACING] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
