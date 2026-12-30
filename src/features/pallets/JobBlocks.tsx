"use client";

import { PalletMini } from "./PalletMini";
import { useTranslations } from "next-intl";
import { useList } from "@/features/storageKit";
import { cn } from "@/lib/utils";

/** One pallet each while they fit on a line; above that, a number each. */
const ONE_EACH = 10;

type State = "left" | "here" | "make";
export type PalletCounts = Readonly<Record<State, number>>;
const STATES: readonly State[] = ["left", "here", "make"];

export function Block({ state }: { readonly state: State }) {
  return (
    <span
      aria-hidden="true"
      className="inline-grid shrink-0 place-items-center"
    >
      <PalletMini
        size="tiny"
        part={state === "make" ? 0 : 1}
        paint={state === "left" ? "var(--plan-stored)" : undefined}
        mark={state === "left" ? "truck" : undefined}
      />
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
  if (all === 0) return null;
  return (
    <span
      role="img"
      aria-label={said}
      title={said}
      className={cn("flex flex-wrap items-center gap-1", className)}
    >
      {STATES.filter((state) => counts[state] > 0).map((state) =>
        all <= ONE_EACH ? (
          Array.from({ length: counts[state] }, (_, i) => (
            <span key={`${state}${i}`} className="pallet-drop">
              <Block state={state} />
            </span>
          ))
        ) : (
          <span
            key={state}
            className="mr-1 inline-flex items-center gap-1 text-xs text-muted tabular-nums"
          >
            <Block state={state} />
            <span key={counts[state]} className="number-roll">
              {counts[state]}
            </span>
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
