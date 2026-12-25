"use client";

import type { LucideIcon } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

export interface ActionTile {
  readonly icon: LucideIcon;
  /** One word under the picture. */
  readonly label: string;
  /** The whole sentence; it has the word in it. */
  readonly said?: string;
  /** It takes something away. */
  readonly danger?: boolean;
  /** How many things wait there. */
  readonly badge?: number | undefined;
  /** A page outside the map, in place of `onPress`. */
  readonly href?: string;
  readonly onPress?: () => void;
}

const TILE =
  "flex min-h-12 w-full min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border border-border bg-surface px-0.5 py-1 text-xs leading-4 font-medium text-text focus-ring transition-colors hover:bg-raised";

/** Two rows at most, and no lonely last one. */
const columnsFor = (count: number) => (count <= 4 ? count : count <= 6 ? 3 : 4);

/** The less common things to do here, as pictures with one word. */
export function ActionTiles({
  actions,
}: {
  readonly actions: readonly (ActionTile | false)[];
}) {
  const shown = actions.filter((action) => action !== false);
  if (shown.length === 0) return null;
  return (
    <ul
      className="grid gap-1.5"
      style={{
        gridTemplateColumns: `repeat(${columnsFor(shown.length)}, minmax(0, 1fr))`,
      }}
    >
      {shown.map(
        ({ icon: Icon, label, said, danger, badge, href, onPress }) => {
          const content = (
            <>
              <span className="relative">
                <Icon
                  aria-hidden="true"
                  className={cn(
                    "size-[1.125rem] shrink-0",
                    danger ? "text-danger" : "text-link",
                  )}
                />
                {badge ? (
                  <span
                    aria-hidden="true"
                    className="absolute -top-1.5 left-3 min-w-4 rounded-full bg-warning-surface px-1 text-center text-[0.625rem] leading-4 font-semibold text-warning tabular-nums"
                  >
                    {badge}
                  </span>
                ) : null}
              </span>
              <span className="max-w-full truncate tracking-tight">
                {label}
              </span>
            </>
          );
          return (
            <li key={label}>
              {href === undefined ? (
                <button
                  type="button"
                  aria-label={said}
                  title={said}
                  onClick={onPress}
                  className={TILE}
                >
                  {content}
                </button>
              ) : (
                <Link
                  href={href}
                  aria-label={said}
                  title={said}
                  className={TILE}
                >
                  {content}
                </Link>
              )}
            </li>
          );
        },
      )}
    </ul>
  );
}
