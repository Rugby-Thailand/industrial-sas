"use client";

import { useConnectionStall } from "@/components/system/connectionStall";
import { cn } from "@/lib/utils";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  // While the shell's connection has stalled nothing is on its way, so the
  // placeholder holds still instead of pulsing.
  const waiting = useConnectionStall() !== null;
  return (
    <div
      data-slot="skeleton"
      className={cn(
        "rounded-md bg-raised",
        waiting ? undefined : "animate-pulse",
        className,
      )}
      {...props}
    />
  );
}

/** Reserve the same two lines and leading mark as a list of records. */
export function SkeletonRows({ count = 3 }: { readonly count?: number }) {
  return (
    <div aria-hidden="true" className="divide-y divide-border">
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          className="flex min-h-14 items-center gap-3 px-1 dense:min-h-11"
        >
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="grid min-w-0 flex-1 gap-1.5">
            <Skeleton
              className={
                index % 2 ? "h-3.5 w-24 max-w-full" : "h-3.5 w-36 max-w-full"
              }
            />
            <Skeleton className="h-3 w-3/4 max-w-60" />
          </div>
          <Skeleton className="h-4 w-12 shrink-0" />
        </div>
      ))}
    </div>
  );
}

export { Skeleton };
