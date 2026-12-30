"use client";

import { Truck } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { allowsMotion, RollingText } from "@/components/ui/changeMotion";
import { useList } from "@/features/storageKit";
import { cn } from "@/lib/utils";

/** One pallet each while they fit on a line; above that, a number each. */
const ONE_EACH = 10;

type State = "left" | "here" | "make";
export type PalletCounts = Readonly<Record<State, number>>;
const STATES: readonly State[] = ["left", "here", "make"];

const DROP_FRAMES: Keyframe[] = [
  { transform: "translateY(-1.5rem) scale(1.12)", opacity: 0 },
  { transform: "none", opacity: 1, offset: 0.6 },
  { transform: "scale(1.08, 0.9)", offset: 0.78 },
  { transform: "none", opacity: 1 },
];

/** One element, unless it left: a long list of jobs draws thousands. */
export function Block({ state }: { readonly state: State }) {
  if (state !== "left")
    return (
      <span
        aria-hidden="true"
        data-pallet={state}
        className={cn(
          "tiny-pallet shrink-0 origin-bottom",
          state === "make" && "tiny-pallet-make",
        )}
      />
    );
  return (
    <span
      aria-hidden="true"
      data-pallet={state}
      className="relative block shrink-0 origin-bottom"
    >
      <span className="tiny-pallet opacity-35" />
      <span className="absolute right-0 bottom-0 grid size-3.5 place-items-center rounded-xs bg-background text-success">
        <Truck className="size-3" />
      </span>
    </span>
  );
}

/** The pallets of a job at a glance: which left, are here, are to be made. */
export function JobBlocks({
  counts,
  className,
}: {
  readonly counts: PalletCounts;
  readonly className?: string;
}) {
  const said = useBlockWords()(counts);
  const all = STATES.reduce((sum, state) => sum + counts[state], 0);
  const host = useRef<HTMLSpanElement>(null);
  const previous = useRef<PalletCounts>(counts);
  const { left, here, make } = counts;

  // By number: the row may render again while a pallet still drops.
  useLayoutEffect(() => {
    const before = previous.current;
    const now = { left, here, make };
    previous.current = now;
    const more = STATES.some((state) => now[state] > before[state]);
    const root = host.current;
    if (!more || !root || all > ONE_EACH || !allowsMotion()) return;
    const running: Animation[] = [];
    for (const state of STATES) {
      if (now[state] <= before[state]) continue;
      const items = root.querySelectorAll<HTMLElement>(
        `[data-pallet="${state}"]`,
      );
      for (let i = before[state]; i < items.length; i++) {
        const animation = items[i]?.animate?.(DROP_FRAMES, {
          duration: 340,
          easing: "ease-out",
        });
        if (animation) running.push(animation);
      }
    }
    return () => {
      for (const animation of running) animation.cancel();
    };
  }, [all, left, here, make]);

  if (all === 0) return null;
  return (
    <span
      ref={host}
      role="img"
      aria-label={said}
      title={said}
      className={cn("flex flex-wrap items-center gap-1", className)}
    >
      {STATES.filter((state) => counts[state] > 0).map((state) =>
        all <= ONE_EACH ? (
          Array.from({ length: counts[state] }, (_, i) => (
            <Block key={`${state}${i}`} state={state} />
          ))
        ) : (
          <span
            key={state}
            className="mr-1 inline-flex items-center gap-1 text-xs text-muted tabular-nums"
          >
            <Block state={state} />
            <RollingText value={counts[state]}>{counts[state]}</RollingText>
          </span>
        ),
      )}
    </span>
  );
}

/** "2 left, 1 here and 3 to make". */
function useBlockWords() {
  const t = useTranslations("PalletsFloor.blocks");
  const list = useList();
  return (counts: PalletCounts) =>
    list(
      STATES.filter((state) => counts[state] > 0).map((state) =>
        t(`count.${state}`, { count: counts[state] }),
      ),
    );
}

/** What the blocks mean, once at the foot of a page. */
export function BlocksLegend() {
  const t = useTranslations("PalletsFloor.blocks");
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {STATES.map((state) => (
        <li key={state} className="inline-flex items-center gap-1.5">
          <Block state={state} />
          {t(state)}
        </li>
      ))}
    </ul>
  );
}
