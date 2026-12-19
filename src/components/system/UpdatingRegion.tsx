import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * The last result of a list while its next result loads (see
 * `useKeptResult`): dimmed, busy for assistive technology, and inert, so its
 * rows keep the layout but cannot be opened or acted on until the new answer
 * replaces them.
 */
export function UpdatingRegion({
  updating,
  className,
  testId,
  children,
}: {
  readonly updating: boolean;
  readonly className?: string;
  readonly testId?: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      aria-busy={updating || undefined}
      inert={updating}
      data-updating={updating || undefined}
      data-testid={testId}
      className={cn(className, updating && "opacity-60 transition-opacity")}
    >
      {children}
    </div>
  );
}
