"use client";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { initialsOf } from "@/lib/initials";
import { cn } from "@/lib/utils";

const TINT = [
  "bg-cat-1/15 ring-cat-1/40",
  "bg-cat-2/15 ring-cat-2/40",
  "bg-cat-3/15 ring-cat-3/40",
  "bg-cat-4/20 ring-cat-4/45",
  "bg-cat-5/15 ring-cat-5/40",
  "bg-cat-6/15 ring-cat-6/40",
  "bg-cat-7/15 ring-cat-7/40",
];
const SIZE = {
  sm: "size-8 text-xs",
  md: "size-9 text-xs",
  lg: "size-12 text-base",
} as const;

/**
 * Initials for a person (round) or a company (square). Decorative: the name
 * is always written beside it. A `seed`, such as a code, picks a tint so
 * neighbours in a list differ; without one it is the plain accent.
 */
export function EntityAvatar({
  name,
  seed,
  shape = "person",
  size = "md",
  className,
}: {
  readonly name: string;
  readonly seed?: string;
  readonly shape?: "person" | "company";
  readonly size?: keyof typeof SIZE;
  readonly className?: string;
}) {
  const corner = shape === "company" ? "rounded-lg" : "rounded-full";
  const tint =
    seed === undefined
      ? "bg-accent-surface text-link ring-transparent"
      : TINT[
          [...seed].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % TINT.length
        ];
  return (
    <Avatar
      className={cn("shrink-0", SIZE[size], corner, className)}
      aria-hidden="true"
    >
      <AvatarFallback
        className={cn(
          "text-[1em] font-semibold ring-1 ring-inset",
          corner,
          tint,
        )}
      >
        {initialsOf(name)}
      </AvatarFallback>
    </Avatar>
  );
}
