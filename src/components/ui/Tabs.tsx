"use client";

import {
  Children,
  useEffect,
  useRef,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

/** The strip under a page's tabs. */
const tabStripClassName =
  "flex max-w-full min-w-0 gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-border)] [scrollbar-width:none]";

export const tabClassName = (selected: boolean) =>
  cn(
    "relative inline-flex min-h-touch shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-3 text-sm whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:text-muted/55 dense:min-h-9 dense:px-2.5",
    selected
      ? "border-link font-semibold text-link"
      : "border-transparent text-muted hover:text-text",
  );

export interface TabItem<Value extends string> {
  readonly value: Value;
  readonly label: ReactNode;
  /** Usually a CountBadge. */
  readonly badge?: ReactNode;
}

function revealSelectedTab(bar: HTMLElement) {
  const tab = bar.querySelector<HTMLElement>(
    '[aria-selected="true"], [aria-current="page"]',
  );
  if (!tab) return;
  // A positioned strip is its tabs' own origin; else both share one.
  const start =
    tab.offsetParent === bar ? tab.offsetLeft : tab.offsetLeft - bar.offsetLeft;
  if (start < bar.scrollLeft) bar.scrollLeft = start;
  else if (start + tab.offsetWidth > bar.scrollLeft + bar.clientWidth)
    bar.scrollLeft = start + tab.offsetWidth - bar.clientWidth;
}

/**
 * On a phone the open tab may start outside the strip: scroll it in, also
 * when tabs join the strip after it first showed or the strip is resized.
 */
function useTabInView<Strip extends HTMLElement>(value: string, count: number) {
  const strip = useRef<Strip>(null);
  useEffect(() => {
    const bar = strip.current;
    if (!bar) return;
    revealSelectedTab(bar);
  }, [value, count]);
  useEffect(() => {
    const bar = strip.current;
    if (!bar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => revealSelectedTab(bar));
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  return strip;
}

/**
 * A `nav` that looks like TabList, for sections with their own address. Give
 * each child `tabClassName` and the open one `aria-current="page"`.
 */
export function TabNav({
  value,
  className,
  ...props
}: ComponentPropsWithoutRef<"nav"> & { readonly value: string }) {
  const strip = useTabInView<HTMLElement>(
    value,
    // Sections a person may not open render as null or false.
    Children.toArray(props.children).length,
  );
  return (
    <nav {...props} ref={strip} className={cn(tabStripClassName, className)} />
  );
}

const MOVES: Readonly<
  Record<string, (index: number, count: number) => number>
> = {
  ArrowRight: (index, count) => (index + 1) % count,
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
};

/**
 * Page tabs. The caller owns the value, so a guard may refuse a change.
 * Arrow keys, Home and End move between tabs; Enter or Space opens one, unless
 * `activation` is `automatic` and moving opens it. Give each panel
 * `tabPanelProps`, with the same `id`.
 */
export function TabList<Value extends string>({
  id,
  label,
  tabs,
  value,
  onValueChange,
  activation = "manual",
  onePanel = false,
  low = false,
  className,
}: {
  readonly id: string;
  readonly label: string;
  readonly tabs: readonly TabItem<Value>[];
  readonly value: Value;
  readonly onValueChange: (value: Value) => void;
  readonly activation?: "manual" | "automatic";
  /** Every tab fills the same panel element. */
  readonly onePanel?: boolean;
  /** Drawn 36 px high on a phone too; a tap still counts a little outside. */
  readonly low?: boolean;
  readonly className?: string;
}) {
  const strip = useTabInView<HTMLDivElement>(value, tabs.length);
  // Without an open tab the first one keeps the list in the tab order.
  const stop = tabs.some((tab) => tab.value === value) ? value : tabs[0]?.value;

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = MOVES[event.key]?.(index, tabs.length);
    if (next === undefined) return;
    event.preventDefault();
    strip.current
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [next]?.focus();
    const target = tabs[next];
    if (activation === "automatic" && target && target.value !== value)
      onValueChange(target.value);
  }

  return (
    <div
      ref={strip}
      role="tablist"
      aria-label={label}
      className={cn(
        tabStripClassName,
        // Room for the touch areas, which a scrolling strip cuts off.
        low && "-my-[5px] py-[5px]",
        className,
      )}
    >
      {tabs.map((tab, index) => {
        const selected = tab.value === value;
        return (
          <button
            key={tab.value}
            id={`${id}-tab-${tab.value}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId(id, onePanel ? undefined : tab.value)}
            tabIndex={tab.value === stop ? 0 : -1}
            onKeyDown={(event) => move(event, index)}
            onClick={() => {
              if (!selected) onValueChange(tab.value);
            }}
            className={cn(
              tabClassName(selected),
              low &&
                "min-h-9 px-2.5 after:absolute after:inset-x-0 after:-inset-y-[5px] after:content-['']",
            )}
          >
            {tab.label}
            {tab.badge ? <> {tab.badge}</> : null}
          </button>
        );
      })}
    </div>
  );
}

const panelId = (id: string, value: string | undefined) =>
  value === undefined ? `${id}-panel` : `${id}-panel-${value}`;

/** The panel element of a TabList. `shared` is for `onePanel` lists. */
export const tabPanelProps = (
  id: string,
  value: string,
  { shared = false }: { readonly shared?: boolean | undefined } = {},
) =>
  ({
    role: "tabpanel",
    id: panelId(id, shared ? undefined : value),
    "aria-labelledby": `${id}-tab-${value}`,
  }) satisfies ComponentPropsWithoutRef<"div">;
