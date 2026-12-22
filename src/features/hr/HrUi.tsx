"use client";

/**
 * HR-scoped presentation primitives: the toolbar, statistic strip, recorded
 * time cell and identity mark shared by the HR screens. Self-contained (no
 * HR data hooks) so every screen can compose them without new behaviour.
 */
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type Tone = "neutral" | "accent" | "success" | "warning" | "danger" | "pending";

const TONE_SURFACE: Readonly<Record<Tone, string>> = {
  neutral: "border-border bg-surface",
  accent: "border-link/30 bg-accent-surface",
  success: "border-success/40 bg-success-surface",
  warning: "border-warning/50 bg-warning-surface",
  danger: "border-danger/50 bg-danger-surface",
  pending: "border-pending/40 bg-pending-surface",
};

const TONE_TEXT: Readonly<Record<Tone, string>> = {
  neutral: "text-text",
  accent: "text-link",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  pending: "text-pending",
};

/** A grouped filter/action bar; wraps on narrow screens. */
export function HrToolbar({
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
      className={cn(
        "flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface p-3",
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface HrStat {
  readonly label: string;
  readonly value: ReactNode;
  readonly tone?: Tone;
  /** The focal figure; shown larger and first on narrow screens. */
  readonly focal?: boolean;
}

/** Compact statistic strip: one focal figure plus small honest counts. */
export function HrStatStrip({
  items,
  label,
  compact = false,
}: {
  readonly items: readonly HrStat[];
  readonly label: string;
  /** Small secondary counts: several per row even on phones. */
  readonly compact?: boolean;
}) {
  return (
    <dl
      aria-label={label}
      className={cn(
        "grid gap-2",
        compact
          ? "grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))]"
          : "grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))]",
      )}
    >
      {items.map((item) => (
        <div
          key={item.label}
          className={cn(
            "min-w-0 rounded-lg border",
            compact ? "px-2.5 py-1.5" : "px-3 py-2",
            TONE_SURFACE[item.tone ?? "neutral"],
            item.focal && "col-span-2 sm:col-span-1",
          )}
        >
          <dt className="truncate text-xs text-muted">{item.label}</dt>
          <dd
            className={cn(
              "font-semibold tabular-nums",
              TONE_TEXT[item.tone ?? "neutral"],
              item.focal
                ? "text-2xl leading-8"
                : compact
                  ? "text-base leading-6"
                  : "text-lg leading-7",
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** One recorded time (clock-in/out) shown as a prominent receipt cell. */
export function HrTimeCell({
  label,
  value,
  hint,
  recorded,
  testId,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly hint?: ReactNode;
  readonly recorded: boolean;
  readonly testId?: string;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-xl border p-3 sm:p-4",
        recorded
          ? "border-success/40 bg-success-surface"
          : "border-dashed border-border-strong bg-raised",
      )}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <p className="text-xs font-medium text-muted">{label}</p>
      <p
        className={cn(
          "font-mono text-3xl leading-10 font-semibold tabular-nums sm:text-4xl sm:leading-[3rem]",
          recorded ? "text-text" : "text-muted",
        )}
      >
        {value}
      </p>
      {hint === undefined ? null : <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** A tone pill for the current state of a record. */
export function HrStateChip({
  tone,
  children,
  testId,
}: {
  readonly tone: Tone;
  readonly children: ReactNode;
  readonly testId?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold whitespace-nowrap",
        TONE_SURFACE[tone],
        TONE_TEXT[tone],
      )}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <span aria-hidden="true" className="size-2 rounded-full bg-current" />
      {children}
    </span>
  );
}

/** Initials mark for a person; decorative, the name is always shown too. */
export function HrInitials({
  name,
  size = "md",
}: {
  readonly name: string;
  readonly size?: "sm" | "md" | "lg";
}) {
  const initials =
    name
      .replace(/\(.*?\)/g, "")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => [...part][0] ?? "")
      .join("")
      .toUpperCase() || "?";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-accent-surface font-semibold text-link",
        size === "sm" && "size-8 text-xs",
        size === "md" && "size-10 text-sm",
        size === "lg" && "size-14 text-lg",
      )}
    >
      {initials}
    </span>
  );
}
