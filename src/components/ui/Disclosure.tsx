"use client";

import { ChevronRight, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The state behind `Disclosure`, for a header it cannot draw (a card's own
 * title row): spread `toggle` on the button and give the content `panelId`.
 * Controlled (`open` + `onToggle`) or uncontrolled.
 */
export function useDisclosure({
  open: controlledOpen,
  defaultOpen = false,
  onToggle,
}: {
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean | undefined;
  readonly onToggle?: ((open: boolean) => void) | undefined;
} = {}) {
  const panelId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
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

/**
 * Secondary detail behind one row. Framed for a page or form section; `plain`
 * inside a card. Closed content unmounts unless `keepMounted`, which a form
 * inside needs to keep its typed draft and unsaved-work guard.
 */
export function Disclosure({
  label,
  icon: Icon,
  badge,
  level,
  open: controlledOpen,
  defaultOpen,
  onToggle,
  plain = false,
  keepMounted = false,
  id,
  className,
  contentClassName,
  children,
  testId,
}: {
  readonly label: string;
  readonly icon?: LucideIcon;
  /** A short count or state at the end of the row. */
  readonly badge?: ReactNode;
  /** Makes the label a heading, for a whole section that starts closed. */
  readonly level?: 2 | 3;
  readonly open?: boolean | undefined;
  readonly defaultOpen?: boolean;
  readonly onToggle?: (open: boolean) => void;
  readonly plain?: boolean;
  readonly keepMounted?: boolean;
  /** Placed on the wrapper, such as a deep link's focus target. */
  readonly id?: string;
  readonly className?: string | undefined;
  readonly contentClassName?: string | undefined;
  readonly children: ReactNode;
  readonly testId?: string;
}) {
  const { open, panelId, toggle } = useDisclosure({
    open: controlledOpen,
    defaultOpen,
    onToggle,
  });
  const button = (
    <button
      {...toggle}
      className={cn(
        "flex min-h-touch w-full items-center gap-2 rounded-lg py-1.5 text-left text-sm font-semibold text-text focus-ring transition-colors dense:min-h-9",
        plain ? "hover:text-link" : "px-3 hover:bg-raised",
      )}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      <ChevronRight
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 text-muted transition-transform motion-reduce:transition-none",
          open && "rotate-90",
        )}
      />
      {Icon === undefined ? null : (
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted" />
      )}
      <span className="min-w-0 break-words">{label}</span>
      {badge === undefined ? null : (
        <span className="ml-auto shrink-0 text-xs font-normal text-muted tabular-nums">
          {badge}
        </span>
      )}
    </button>
  );
  return (
    <div
      id={id}
      className={cn(
        "min-w-0 rounded-lg",
        !plain && "border border-border bg-surface",
        className,
      )}
    >
      {level === undefined ? (
        button
      ) : level === 2 ? (
        <h2>{button}</h2>
      ) : (
        <h3>{button}</h3>
      )}
      {open || keepMounted ? (
        <div
          id={panelId}
          role={keepMounted ? "group" : undefined}
          aria-label={keepMounted ? label : undefined}
          hidden={!open}
          className={cn(
            plain ? "pt-1 pb-1" : "border-t border-border p-3",
            contentClassName,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
