"use client";

import {
  CircleAlert,
  CircleCheck,
  Clock,
  ClockAlert,
  TreePalm,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import type { TimeGroup } from "../../../../convex/model/hr/timeStatus";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

/** The groups with a number of their own, in reading order. */
export const COUNTED_GROUPS = [
  "FIX",
  "LATE",
  "IN",
  "AWAY",
  "LATER",
] as const satisfies readonly TimeGroup[];
export type CountedGroup = (typeof COUNTED_GROUPS)[number];
export type GroupCounts = Readonly<Record<TimeGroup, number>>;

export const GROUP_LOOK: Readonly<
  Record<CountedGroup, { readonly icon: LucideIcon; readonly ink: string }>
> = {
  FIX: { icon: CircleAlert, ink: "text-danger" },
  LATE: { icon: ClockAlert, ink: "text-warning" },
  IN: { icon: CircleCheck, ink: "text-success" },
  AWAY: { icon: TreePalm, ink: "text-pending" },
  LATER: { icon: Clock, ink: "text-muted" },
};
const PART: Readonly<Record<CountedGroup, string>> = {
  FIX: "bg-[repeating-linear-gradient(135deg,var(--token-danger)_0_4px,transparent_4px_6px)] inset-ring inset-ring-danger",
  LATE: "bg-warning",
  IN: "bg-data-1",
  AWAY: "bg-[repeating-linear-gradient(135deg,var(--token-pending)_0_2px,transparent_2px_5px)] inset-ring inset-ring-pending",
  LATER: "bg-data-track inset-ring inset-ring-data-1/60",
};

/** Everybody as one bar, one part per group. */
export function StatusBar({
  counts,
  className,
}: {
  readonly counts: GroupCounts;
  readonly className?: string;
}) {
  const t = useTranslations("Hr.groups");
  const shown = COUNTED_GROUPS.filter((group) => counts[group] > 0);
  return (
    <span
      role="img"
      aria-label={
        shown.length === 0
          ? t("nobody")
          : shown
              .map((group) =>
                t("spoken", {
                  name: t(`names.${group}`),
                  count: counts[group],
                }),
              )
              .join(", ")
      }
      className={cn("flex h-2.5 gap-0.5", className)}
    >
      {shown.map((group) => (
        <span
          key={group}
          data-group={group}
          className={cn(
            "min-w-[5px] basis-0 rounded-[3px] forced-colors:border forced-colors:border-[CanvasText]",
            PART[group],
          )}
          style={{ flexGrow: counts[group] }}
        />
      ))}
      {shown.length === 0 ? (
        <span className="flex-1 rounded-[3px] bg-data-track" />
      ) : null}
    </span>
  );
}

/** One choice of a filter: how many, its picture, and one word. */
function NumberBody({
  icon: Icon,
  ink,
  count,
  name,
}: {
  readonly icon: LucideIcon;
  readonly ink: string;
  readonly count: number | undefined;
  readonly name: string;
}) {
  return (
    <>
      <span className="flex items-center gap-1 text-lg leading-6 font-semibold text-text tabular-nums">
        <Icon aria-hidden="true" className={cn("size-[18px]", ink)} />
        {count ?? null}
      </span>{" "}
      <span className="block text-xs leading-[1.125rem]">{name}</span>
    </>
  );
}
const numberLook = (pressed: boolean) =>
  cn(
    "min-w-0 border-b-2 border-transparent px-0.5 pb-1 text-left text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    "transition-colors hover:text-text",
    pressed && "border-link text-text",
  );
const NUMBERS =
  "flex flex-wrap justify-between gap-x-1 gap-y-2 sm:justify-start sm:gap-x-7";

/** A row of such choices, of which one is taken. */
export function NumberChoices<Value extends string>({
  label,
  choices,
  selected,
  onSelect,
}: {
  readonly label: string;
  readonly choices: readonly {
    readonly value: Value;
    readonly icon: LucideIcon;
    readonly ink: string;
    /** Not known yet, or never: the choice stays, without a number. */
    readonly count: number | undefined;
    readonly name: string;
  }[];
  readonly selected: Value;
  readonly onSelect: (value: Value) => void;
}) {
  return (
    <div role="group" aria-label={label} className={NUMBERS}>
      {choices.map(({ value, ...body }) => (
        <button
          key={value}
          type="button"
          aria-pressed={selected === value}
          onClick={() => onSelect(value)}
          className={numberLook(selected === value)}
        >
          <NumberBody {...body} />
        </button>
      ))}
    </div>
  );
}

/**
 * The same groups as numbers with an icon and a word. With `onSelect` they
 * filter a list; with `hrefOf` they open one.
 */
export function GroupNumbers({
  counts,
  total,
  selected,
  onSelect,
  hrefOf,
  className,
}: {
  /** Null while they are unknown: the choices stay, without a number. */
  readonly counts: GroupCounts | null;
  /** With a total, "all" is the first choice. */
  readonly total?: number | undefined;
  readonly selected?: CountedGroup | "ALL";
  readonly onSelect?: (group: CountedGroup | "ALL") => void;
  readonly hrefOf?: (group: CountedGroup) => string;
  readonly className?: string;
}) {
  const t = useTranslations("Hr.groups");
  const item = (group: CountedGroup | "ALL", count: number | undefined) => {
    const { icon, ink } =
      group === "ALL" ? { icon: Users, ink: "text-muted" } : GROUP_LOOK[group];
    const pressed = selected === group;
    const body = (
      <NumberBody
        icon={icon}
        ink={ink}
        count={count}
        name={t(`names.${group}`)}
      />
    );
    const look = numberLook(pressed);
    return hrefOf && group !== "ALL" ? (
      <Link key={group} href={hrefOf(group)} className={look}>
        {body}
      </Link>
    ) : (
      <button
        key={group}
        type="button"
        aria-pressed={pressed}
        onClick={() => onSelect?.(group)}
        className={look}
      >
        {body}
      </button>
    );
  };
  return (
    <div
      role="group"
      aria-label={t("label")}
      className={cn(NUMBERS, className)}
    >
      {hrefOf ? null : item("ALL", total)}
      {COUNTED_GROUPS.map((group) => item(group, counts?.[group]))}
    </div>
  );
}
