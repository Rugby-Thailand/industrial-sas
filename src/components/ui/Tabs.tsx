"use client";

import {
  useEffect,
  useRef,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

/** The strip under a page's tabs; also for a `nav` of links that look the same. */
export const tabStripClassName =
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
  readonly className?: string;
}) {
  const strip = useRef<HTMLDivElement>(null);
  // On a phone the open tab may start outside the strip.
  useEffect(() => {
    const bar = strip.current;
    const tab = bar?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!bar || !tab) return;
    const start = tab.offsetLeft - bar.offsetLeft;
    if (start < bar.scrollLeft) bar.scrollLeft = start;
    else if (start + tab.offsetWidth > bar.scrollLeft + bar.clientWidth)
      bar.scrollLeft = start + tab.offsetWidth - bar.clientWidth;
  }, [value]);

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
      className={cn(tabStripClassName, className)}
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
            tabIndex={selected ? 0 : -1}
            onKeyDown={(event) => move(event, index)}
            onClick={() => {
              if (!selected) onValueChange(tab.value);
            }}
            className={tabClassName(selected)}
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
