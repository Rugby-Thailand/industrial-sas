"use client";

import type { LucideIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useRef, type ReactElement } from "react";
import { cn } from "@/lib/utils";

export interface MenuAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: LucideIcon;
  /** When the label is in another language than the page. */
  readonly lang?: string;
  /** The one that holds now, such as the language somebody reads. */
  readonly current?: boolean;
  readonly tone?: "default" | "destructive";
  readonly onSelect: () => void;
}

/**
 * A button that opens a short list of actions. An action runs after the menu
 * has closed and focus is back on the button, so a dialog or sheet it opens
 * returns there. `children` is the button. For choosing a value use
 * SelectControl; for anything with its own controls use Popover.
 */
export function ActionMenu({
  actions,
  children,
}: {
  readonly actions: readonly MenuAction[];
  readonly children: ReactElement;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const chosen = useRef<(() => void) | null>(null);
  if (actions.length === 0) return null;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild ref={trigger}>
        {children}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          onCloseAutoFocus={(event) => {
            const run = chosen.current;
            if (!run) return;
            chosen.current = null;
            event.preventDefault();
            trigger.current?.focus();
            run();
          }}
          className="z-50 max-h-(--radix-dropdown-menu-content-available-height) max-w-[calc(100vw-1rem)] min-w-44 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {actions.map(
            ({ id, label, lang, current, icon: Icon, tone, onSelect }) => (
              <DropdownMenu.Item
                key={id}
                lang={lang}
                aria-current={current || undefined}
                onSelect={() => {
                  chosen.current = onSelect;
                }}
                className={cn(
                  "flex min-h-touch cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 text-sm outline-none data-highlighted:bg-raised dense:min-h-control dense:py-1",
                  tone === "destructive" && "text-danger",
                )}
              >
                {Icon ? (
                  <Icon aria-hidden="true" className="size-4 shrink-0" />
                ) : null}
                {label}
              </DropdownMenu.Item>
            ),
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
