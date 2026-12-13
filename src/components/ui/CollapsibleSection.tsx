"use client";

import { ChevronDown, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

/**
 * The disclosure behind `CollapsibleSection`, for a header it cannot draw
 * (a card's own title row): spread `toggle` on the button and give the
 * content `panelId`. Controlled (`open` + `onToggle`) or uncontrolled;
 * render the content only while `open`, so closed content unmounts.
 */
export function useCollapsible({
  open: controlledOpen,
  onToggle,
}: {
  readonly open?: boolean | undefined;
  readonly onToggle?: ((open: boolean) => void) | undefined;
} = {}) {
  const panelId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  return {
    open,
    panelId,
    toggle: {
      type: "button",
      "aria-expanded": open,
      "aria-controls": panelId,
      onClick: () => {
        const next = !open;
        if (controlledOpen === undefined) setUncontrolledOpen(next);
        onToggle?.(next);
      },
    } as const,
  };
}

export function CollapsibleSection({
  label,
  icon: Icon,
  badge,
  open: controlledOpen,
  onToggle,
  contentClassName,
  children,
  testId,
}: {
  readonly label: string;
  readonly icon?: LucideIcon;

  readonly badge?: string;

  readonly open?: boolean;
  readonly onToggle?: (open: boolean) => void;

  readonly contentClassName?: string;
  readonly children: ReactNode;
  readonly testId?: string;
}) {
  const { open, panelId, toggle } = useCollapsible({
    open: controlledOpen,
    onToggle,
  });

  return (
    <div className="rounded-lg border border-border bg-surface">
      <button
        {...toggle}
        className="flex min-h-touch w-full items-center gap-3 rounded-lg px-4 py-2 text-left text-sm font-semibold text-text outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        {...(testId === undefined ? {} : { "data-testid": testId })}
      >
        {Icon === undefined ? null : (
          <Icon aria-hidden="true" className="size-4 text-muted" />
        )}
        {label}
        {badge === undefined ? null : (
          <span className="rounded-full bg-raised px-2 py-0.5 text-xs font-normal text-muted">
            {badge}
          </span>
        )}
        <ChevronDown
          aria-hidden="true"
          className={`ml-auto size-4 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open ? (
        <div
          id={panelId}
          className={`border-t border-border p-4 ${contentClassName ?? ""}`}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
