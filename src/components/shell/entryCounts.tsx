"use client";

import { createContext, useContext, type Ref } from "react";

import { cn } from "@/lib/utils";
import { unreadBadgeText } from "../../../convex/model/home/quickMenu";

/**
 * What waits behind a menu entry, by its registry key, such as
 * `{ "hr.approvals": 3 }`. The menu and the bottom bar draw the number beside
 * the entry's icon. `ApprovalsCount` supplies the one there is now.
 */
export const EntryCounts = createContext<Readonly<Record<string, number>>>({});

/**
 * Whether the reader looks after somebody else's team today, while that person
 * is away. Undefined until the server said; `ApprovalsCount` asks it with the
 * number above.
 */
export const StandsInForTime = createContext<boolean | undefined>(false);

/** The entry's number as shown ("99+" from a hundred), or null for none. */
export function useEntryCount(key: string): string | null {
  return unreadBadgeText(useContext(EntryCounts)[key] ?? 0);
}

/** A waiting number. Its words belong to the control it sits in. */
export function CountPill({
  ref,
  text,
  className,
}: {
  readonly ref?: Ref<HTMLSpanElement>;
  readonly text: string;
  readonly className?: string;
}) {
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={cn(
        "inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground tabular-nums",
        className,
      )}
    >
      {text}
    </span>
  );
}
