"use client";

import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import {
  Fragment,
  createContext,
  useContext,
  useId,
  useState,
  type ReactNode,
} from "react";
import { useCollapsible } from "@/components/ui/CollapsibleSection";
import { IconButton } from "@/components/ui/IconButton";
import { InfoDialog } from "@/components/ui/InfoDialog";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";
import { activeFilterNames } from "../dashboardState";
import type { DashboardContext, ReadState } from "../dashboardApi";
import { formatDay } from "../period";
import { ChartViewScope, useChartView } from "./charts";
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
const TONES: Readonly<
  Record<Tone, { icon: LucideIcon; className: string; ink: string }>
> = {
  danger: {
    icon: CircleAlert,
    className: "bg-badge-danger-surface text-badge-danger",
    ink: "text-danger",
  },
  warning: {
    icon: AlertTriangle,
    className: "bg-badge-warning-surface text-badge-warning",
    ink: "text-warning",
  },
  info: {
    icon: CircleHelp,
    className: "bg-accent-surface text-link",
    ink: "text-link",
  },
  ok: {
    icon: CircleCheck,
    className: "bg-badge-success-surface text-badge-success",
    ink: "text-success",
  },
};

/**
 * A status colour never stands alone: the icon carries it, the label names
 * it. `plain` draws the 18 px icon in its status ink, without a tile.
 */
export function StatusIcon({
  tone,
  small = false,
  plain = false,
}: {
  readonly tone: Tone;
  readonly small?: boolean;
  readonly plain?: boolean;
}) {
  const { icon: Icon, className, ink } = TONES[tone];
  if (plain)
    return <Icon aria-hidden className={cn("size-[18px] shrink-0", ink)} />;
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
  title,
}: {
  readonly children: ReactNode;
  readonly tone?: "accent" | "muted" | "warning";
  readonly title?: string;
}) {
  return (
    <span
      title={title}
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
 * "Whole warehouse": the active filters `note` names don't narrow this
 * card. The short word shows; the full sentence is its title, and what
 * screen readers hear.
 */
export function WholeWarehouseTag({ note }: { readonly note: string }) {
  const t = useTranslations("InventoryDashboard");
  return (
    <Tag tone="muted" title={note}>
      <span aria-hidden>{t("wholeWarehouse")}</span>
      <span className="sr-only">{note}</span>
    </Tag>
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
 * cannot (`note`: the card says "Whole warehouse", and its ⓘ says which).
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

/** Below Tailwind's `sm` (40rem): the phone layout. */
const PHONE = "(width < 40rem)";
/** A phone's width, where secondary cards fold and trends start small. */
export const usePhone = () => useMediaQuery(PHONE);

type Disclosure = ReturnType<typeof useCollapsible>;

/**
 * A secondary card's fold: on a phone it starts as its header row alone
 * (`startFolded`) until the reader opens it; from `sm` up, and for a card
 * that never folds (`folds` false), nothing folds (null). The choice is this
 * page's only: never saved to the layout or the link.
 */
export function useFold(folds: boolean, startFolded = true): Disclosure | null {
  const phone = usePhone();
  const [chosen, setChosen] = useState<boolean | null>(null);
  const disclosure = useCollapsible({
    open: chosen ?? !startFolded,
    onToggle: setChosen,
  });
  return folds && phone ? disclosure : null;
}

/** A folded card skips its read: the query it would subscribe to otherwise. */
export const isFolded = (fold: Disclosure | null) => fold?.open === false;

const CardTitle = createContext("");
/** The title of the card around: sheets and toggles opened from it name it. */
export const useCardTitle = () => useContext(CardTitle);

/**
 * A widget's card, titled from its registry entry: 12 px padding on a phone,
 * a 4 px header gap. `info` is the definition behind its ⓘ; a chart inside
 * adds a Chart / Table switch. The header's 32 px icons sit 16 px apart and
 * 8 px above the body, so their 48 px tap areas never overlap. With `fold`
 * (`useFold`), a chevron last in the header shows or hides the body, which
 * unmounts while folded.
 */
export function WidgetCard({
  ctx,
  definition,
  size,
  count,
  info,
  fold = null,
  children,
  testId,
}: Pick<WidgetProps, "ctx" | "definition" | "size"> & {
  /** A muted total beside the title, with its unit: "10 jobs". */
  readonly count?: string | undefined;
  readonly info?: ReactNode;
  readonly fold?: Disclosure | null;
  readonly children: ReactNode;
  readonly testId?: string;
}) {
  const t = useTranslations("InventoryDashboard");
  const title = useWidgetTitle(ctx.settings)(definition);
  const id = useId();
  const scope = useFilterScope(ctx, definition.filters);
  const chart = useChartView();
  const folded = fold?.open === false;
  const body = (
    <CardTitle.Provider value={title}>
      <ChartViewScope value={chart.view}>{children}</ChartViewScope>
    </CardTitle.Provider>
  );
  const about =
    info || scope.note ? (
      <>
        {typeof info === "string" ? <p>{info}</p> : info}
        {scope.note ? <p>{scope.note}</p> : null}
      </>
    ) : null;
  return (
    <section
      aria-labelledby={id}
      data-testid={testId}
      className={cn(
        "min-w-0 rounded-xl border border-border bg-surface p-3 sm:p-4",
        size === "full" ? "col-span-2" : "col-span-1",
      )}
    >
      <header
        className={cn(
          "-mt-1.5 -mr-1.5 flex min-h-8 items-start gap-x-1",
          folded ? "-mb-1.5" : "mb-2",
        )}
      >
        {/* The title, then its tags; tags that don't fit wrap under the
            title, never squeezing it, and the icons stay on the first row. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-0.5">
          <div className="flex min-h-8 min-w-0 flex-auto items-center gap-1.5">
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
            {count ? (
              <span className="text-sm font-medium text-muted tabular-nums">
                {count}
              </span>
            ) : null}
          </div>
          {scope.filtered ? <Tag>{t("filtered")}</Tag> : null}
          {scope.note ? <WholeWarehouseTag note={scope.note} /> : null}
          <TimeTag ctx={ctx} definition={definition} />
        </div>
        {chart.toggle || about || fold ? (
          <div className="flex items-center gap-4">
            {chart.toggle}
            {about ? (
              <InfoDialog compact label={t("about", { title })} title={title}>
                {about}
              </InfoDialog>
            ) : null}
            {fold ? (
              <IconButton
                {...fold.toggle}
                variant="ghost"
                label={title}
                className="relative size-8 min-h-8! min-w-8! rounded-lg text-muted after:absolute after:-inset-2"
              >
                <ChevronDown
                  aria-hidden
                  className={cn(
                    "size-4 transition-transform",
                    fold.open && "rotate-180",
                  )}
                />
              </IconButton>
            ) : null}
          </div>
        ) : null}
      </header>
      {folded ? null : fold ? <div id={fold.panelId}>{body}</div> : body}
    </section>
  );
}

/**
 * A key number: the value first, big, with an optional unit, one muted line
 * and one delta chip. The card title is its short label; the definition sits
 * behind the card's ⓘ.
 */
export function KpiTile({
  qualifier,
  value,
  unit,
  tone,
  sub,
  delta,
}: {
  /** A muted word before the value: "avg". */
  readonly qualifier?: ReactNode;
  readonly value: ReactNode;
  readonly unit?: ReactNode;
  readonly tone?: "danger" | "warning" | undefined;
  readonly sub?: ReactNode;
  readonly delta?: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div
        className={cn(
          "text-[26px] leading-8 font-semibold tracking-tight",
          tone === "danger" && "text-danger",
          tone === "warning" && "text-badge-warning",
        )}
      >
        {qualifier ? (
          <>
            <span className="text-[13px] font-medium tracking-normal text-muted">
              {qualifier}
            </span>{" "}
          </>
        ) : null}
        {value}
        {unit ? (
          <span className="ml-1 text-[13px] font-medium tracking-normal text-muted">
            {unit}
          </span>
        ) : null}
      </div>
      {sub ? <div className="text-xs text-muted">{sub}</div> : null}
      {delta}
    </div>
  );
}

/**
 * The change since the period before: its direction as an arrow and a sign,
 * green when it is good and red when it is bad; a muted dash when there is
 * nothing to compare with. Screen readers hear `label`.
 */
export function DeltaChip({
  trend,
  change,
  label,
}: {
  readonly trend: { readonly up: boolean; readonly good: boolean } | null;
  /** "+3 points": signed, short. */
  readonly change: string;
  /** "3 points better vs the previous month". */
  readonly label: string;
}) {
  const Icon = trend?.up ? ArrowUp : ArrowDown;
  return (
    <span
      data-tone={trend ? (trend.good ? "good" : "bad") : undefined}
      title={label}
      className={cn(
        "mt-0.5 inline-flex items-center gap-0.5 rounded-[5px] px-1.5 py-px text-[11px] font-semibold",
        !trend
          ? "bg-raised text-muted"
          : trend.good
            ? "bg-success-surface text-badge-success"
            : "bg-danger-surface text-badge-danger",
      )}
    >
      {trend ? <Icon aria-hidden className="size-3" /> : null}
      <span aria-hidden>{change}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** A row line's parts, " · " apart; empty parts are left out. */
export function joinDots(
  parts: readonly ReactNode[],
  separator = " · ",
): ReactNode[] {
  return parts.filter(Boolean).map((part, index) => (
    <Fragment key={index}>
      {index ? separator : null}
      {part}
    </Fragment>
  ));
}

/** A zone or location code on one line: "A-03", never "A-" / "03". */
export function Code({ children }: { readonly children: ReactNode }) {
  return <span className="whitespace-nowrap">{children}</span>;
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
    /** The hint alone, beside a count that already says "Too many to count". */
    narrow: t("narrow"),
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

/** "The building and storage type filters don't apply here." */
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
