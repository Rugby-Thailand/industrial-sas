"use client";

import {
  AlertTriangle,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { activeFilterNames } from "../dashboardState";
import type { DashboardContext, ReadState } from "../dashboardApi";
import { formatDay } from "../period";
import type { FilterName, WidgetDefinition, WidgetSize } from "./registry";
import { useWidgetTitle } from "./title";

export interface WidgetProps {
  readonly ctx: DashboardContext;
  readonly size: WidgetSize;
  readonly definition: WidgetDefinition;
}

/** A count as the backend reports it: null when a capped read checked its rows. */
export interface Count {
  readonly count: number | null;
  readonly capped: boolean;
}

export type Tone = "danger" | "warning" | "info" | "ok";
const TONES: Readonly<Record<Tone, { icon: LucideIcon; className: string }>> = {
  danger: {
    icon: CircleAlert,
    className: "bg-badge-danger-surface text-badge-danger",
  },
  warning: {
    icon: AlertTriangle,
    className: "bg-badge-warning-surface text-badge-warning",
  },
  info: { icon: CircleHelp, className: "bg-accent-surface text-link" },
  ok: {
    icon: CircleCheck,
    className: "bg-badge-success-surface text-badge-success",
  },
};

/** A status colour never stands alone: the icon carries it, the label names it. */
export function StatusIcon({
  tone,
  small = false,
}: {
  readonly tone: Tone;
  readonly small?: boolean;
}) {
  const { icon: Icon, className } = TONES[tone];
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center",
        small ? "size-4 rounded" : "size-7 rounded-md",
        className,
      )}
    >
      <Icon className={small ? "size-3" : "size-4"} />
    </span>
  );
}

function Tag({
  children,
  tone = "accent",
}: {
  readonly children: ReactNode;
  readonly tone?: "accent" | "muted" | "warning";
}) {
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        tone === "accent" && "bg-accent-surface text-link",
        tone === "muted" && "bg-raised text-muted",
        tone === "warning" && "bg-badge-warning-surface text-badge-warning",
      )}
    >
      {children}
    </span>
  );
}

/**
 * Live widgets answer now: with a past period they say so. Stock widgets show
 * the stock on hand today; period widgets need no tag (their title names it).
 */
function TimeTag({ ctx, definition }: Pick<WidgetProps, "ctx" | "definition">) {
  const t = useTranslations("InventoryDashboard.time");
  const locale = useLocale();
  if (ctx.page.resolved.ongoing || definition.time === "period") return null;
  if (definition.time === "stock")
    return (
      <Tag tone="warning">
        {t("asOf", { date: formatDay(ctx.today, locale, ctx.today) })}
      </Tag>
    );
  return <Tag tone="muted">{t("now")}</Tag>;
}

/**
 * The active filters a read applies (the card says "Filtered") and those it
 * cannot (a note says so).
 */
export function useFilterScope(
  ctx: DashboardContext,
  applies: readonly FilterName[],
) {
  const unappliedNote = useUnappliedNote();
  const active = activeFilterNames(ctx.filters);
  return {
    filtered: active.some((name) => applies.includes(name)),
    note: unappliedNote(active.filter((name) => !applies.includes(name))),
  };
}

/** A widget's card, titled from its registry entry. */
export function WidgetCard({
  ctx,
  definition,
  size,
  note,
  children,
  testId,
}: Pick<WidgetProps, "ctx" | "definition" | "size"> & {
  readonly note?: ReactNode;
  readonly children: ReactNode;
  readonly testId?: string;
}) {
  const t = useTranslations("InventoryDashboard");
  const title = useWidgetTitle(ctx.settings)(definition);
  const id = useId();
  const scope = useFilterScope(ctx, definition.filters);
  return (
    <section
      aria-labelledby={id}
      data-testid={testId}
      className={cn(
        "min-w-0 rounded-xl border border-border bg-surface p-4",
        size === "full" ? "col-span-2" : "col-span-1",
      )}
    >
      <header className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <h3
          id={id}
          className={cn(
            "min-w-0",
            size === "half"
              ? "text-xs font-medium text-muted"
              : "text-sm font-semibold text-text",
          )}
        >
          {title}
        </h3>
        <span className="flex flex-wrap gap-1">
          {scope.filtered ? <Tag>{t("filtered")}</Tag> : null}
          <TimeTag ctx={ctx} definition={definition} />
        </span>
      </header>
      {children}
      {note ? <p className="mt-2 text-xs text-muted">{note}</p> : null}
      {scope.note ? (
        <p className="mt-2 text-xs text-muted">{scope.note}</p>
      ) : null}
    </section>
  );
}

/** One headline number and the line that says what it counts. */
export function Figure({
  value,
  unit,
  tone,
}: {
  readonly value: ReactNode;
  readonly unit: ReactNode;
  readonly tone?: "danger" | "warning" | undefined;
}) {
  return (
    <div className="min-w-0">
      <div
        className={cn(
          "text-2xl leading-tight font-bold tracking-tight",
          tone === "danger" && "text-danger",
          tone === "warning" && "text-badge-warning",
        )}
      >
        {value}
      </div>
      <div className="text-xs text-muted">{unit}</div>
    </div>
  );
}

/** Numbers in the page's locale: "1,234", "2,000+", "95%". */
export function useNumbers() {
  const locale = useLocale();
  const format = new Intl.NumberFormat(locale === "th" ? "th-TH" : "en-GB", {
    maximumFractionDigits: 1,
  });
  return {
    number: (value: number) => format.format(value),
    atLeast: (value: number) => `${format.format(value)}+`,
    pct: (value: number) => `${format.format(value)}%`,
  };
}

/** A count of jobs (or zones) that is honest about a capped read. */
export function useCountText() {
  const t = useTranslations("InventoryDashboard.count");
  const numbers = useNumbers();
  return {
    /** "12" / "2,000+" / "—" */
    figure: ({ count, capped }: Count) =>
      count === null
        ? "—"
        : capped
          ? numbers.atLeast(count)
          : numbers.number(count),
    /** "12 jobs" / "2,000+ jobs" / "Too many to count" */
    jobs: ({ count, capped }: Count) =>
      count === null
        ? t("tooMany")
        : capped
          ? t("jobsAtLeast", { count })
          : t("jobs", { count }),
    tooManyHint: t("narrowFilters"),
  };
}

/** Loading, denied and refused reads inside a widget, keeping its frame. */
export function ReadStatus({ state }: { readonly state: ReadState<unknown> }) {
  const t = useTranslations("InventoryDashboard.read");
  if (state.status === "ready") return null;
  if (state.status === "loading")
    return (
      <p role="status" className="py-2 text-sm text-muted">
        {t("loading")}
      </p>
    );
  if (state.status === "denied")
    return (
      <p role="alert" className="py-2 text-sm text-danger">
        {t("denied", { requestId: state.requestId })}
      </p>
    );
  const known = [
    "TOO_MANY_ROWS",
    "HISTORY_TOO_LARGE",
    "RANGE_TOO_LARGE",
    "FILTER_TOO_LARGE",
    "PERIOD_IN_FUTURE",
  ];
  return (
    <p role="status" className="py-2 text-sm text-muted">
      {t(known.includes(state.code) ? state.code : "UNAVAILABLE")}
    </p>
  );
}

/** A widget body once its read is ready, or the read's status in its place. */
export function WhenReady<Value>({
  state,
  children,
}: {
  readonly state: ReadState<Value>;
  readonly children: (value: Value) => ReactNode;
}) {
  return state.status === "ready" ? (
    <>{children(state.value)}</>
  ) : (
    <ReadStatus state={state} />
  );
}

/** "Building and storage type filters don't apply here." */
function useUnappliedNote() {
  const t = useTranslations("InventoryDashboard.filters");
  const locale = useLocale();
  return (names: readonly string[]) => {
    if (!names.length) return undefined;
    const labels = names.map((name) => t(`names.${name}`));
    return t("notApplied", {
      count: labels.length,
      filters: new Intl.ListFormat(locale, { type: "conjunction" }).format(
        labels,
      ),
    });
  };
}
