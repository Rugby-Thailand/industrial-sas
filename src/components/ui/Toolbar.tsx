import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The row of filters and actions above a list, without a box of its own.
 * With a search box use CollectionToolbar instead.
 */
export function Toolbar({
  children,
  label,
  className,
}: {
  readonly children: ReactNode;
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}) {
  return (
    <div
      role={label === undefined ? undefined : "group"}
      aria-label={label}
      className={cn("flex flex-wrap items-end gap-2", className)}
    >
      {children}
    </div>
  );
}
