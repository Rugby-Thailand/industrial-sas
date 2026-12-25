"use client";

import { CircleAlert, Clock, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useId, useState, type Key, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/SectionHeader";
import type { BadgeTone } from "@/components/ui/StatusBadge";
import { STATUS_TONES } from "@/components/ui/statusTones";
import { cn } from "@/lib/utils";

/** Enough for three lines on a phone. */
const FIRST = 12;

/**
 * A titled list of short names that open something, such as the codes of
 * spots: beside each other, where rows would take a screen.
 */
export function ChipGroup<Item>({
  title,
  meta,
  actions,
  items,
  keyOf,
  first = FIRST,
  children,
}: {
  readonly title: string;
  /** The count when left out; `null` for none. */
  readonly meta?: ReactNode;
  readonly actions?: ReactNode;
  readonly items: readonly Item[];
  readonly keyOf: (item: Item) => Key;
  readonly first?: number;
  /** One `Chip`. */
  readonly children: (item: Item) => ReactNode;
}) {
  const t = useTranslations("StockMap");
  const id = useId();
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  // "Show all 13" would take more room than the thirteenth.
  const short = !all && items.length > first + 2;
  return (
    <section aria-labelledby={id} className="space-y-1.5">
      <SectionHeader
        id={id}
        level={3}
        title={title}
        meta={meta === undefined ? items.length : meta}
        actions={actions}
      />
      <ul className="flex flex-wrap gap-2">
        {(short ? items.slice(0, first) : items).map((item) => (
          <Fragment key={keyOf(item)}>{children(item)}</Fragment>
        ))}
        {short ? (
          <li>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t("showAll", { count: items.length })}
              onClick={() => setAll(true)}
            >
              {`+${items.length - first}`}
            </Button>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

/** One of them: a name, a small figure, and a mark when something is wrong. */
export function Chip({
  name,
  figure,
  mark,
  said,
  onOpen,
  onPoint,
  className,
}: {
  readonly name: ReactNode;
  readonly figure?: ReactNode;
  /** An icon. `said` has to say what it means. */
  readonly mark?: ReactNode;
  /** What the figure and the mark mean, for a screen reader and on hover. */
  readonly said?: string | undefined;
  /** Without it the chip only shows something. */
  readonly onOpen?: (() => void) | undefined;
  readonly onPoint?: (on: boolean) => void;
  readonly className?: string | undefined;
}) {
  const look = cn(
    "relative inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-md border border-border-strong/40 bg-surface px-2.5 text-sm font-semibold text-text tabular-nums dense:min-h-8",
    className,
  );
  const content = (
    <>
      {mark}
      <span className="min-w-0 truncate">{name}</span>
      {figure === undefined || figure === null ? null : (
        <span aria-hidden="true" className="text-xs font-normal text-muted">
          {figure}
        </span>
      )}
      {said ? <span className="sr-only">{said}</span> : null}
    </>
  );
  return (
    <li
      className="max-w-full"
      onPointerEnter={() => onPoint?.(true)}
      onPointerLeave={() => onPoint?.(false)}
      onFocus={() => onPoint?.(true)}
      onBlur={() => onPoint?.(false)}
    >
      {onOpen ? (
        <button
          type="button"
          title={said}
          onClick={onOpen}
          className={cn(
            look,
            "cursor-pointer focus-ring transition-colors after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] hover:bg-raised dense:after:hidden",
          )}
        >
          {content}
        </button>
      ) : (
        <span title={said} className={look}>
          {content}
        </span>
      )}
    </li>
  );
}

/** The mark of a status without its words, for a chip that says them itself. */
export function Mark({ tone }: { readonly tone: BadgeTone }) {
  const Icon =
    tone === "warning"
      ? TriangleAlert
      : tone === "danger"
        ? CircleAlert
        : Clock;
  return (
    <Icon
      aria-hidden="true"
      className={cn("size-3.5 shrink-0", STATUS_TONES[tone].mark)}
    />
  );
}
