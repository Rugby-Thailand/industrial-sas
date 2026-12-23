import type { ComponentProps } from "react";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * A link drawn as text that stands on its own: “View all” in a section
 * header, a date in a table, an action under a notice. A phone gets a
 * full-height tap area; a mouse gets a line, so headings and rows keep their
 * height. For a link that looks like a button, use Button with `asChild`.
 */
export function TextLink({ className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      {...props}
      className={cn(
        "inline-flex min-h-touch max-w-full items-center rounded-sm text-sm font-medium text-link underline-offset-4 focus-ring hover:underline dense:min-h-6",
        className,
      )}
    />
  );
}
