"use client";

import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { CheckboxControl } from "@/components/ui/CheckboxControl";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "@/lib/utils";

/** A row to tick, with its own button to open what it stands for. */
export function TickRow({
  before,
  title,
  facts,
  value,
  status,
  checked,
  onCheckedChange,
  onOpen,
  openLabel,
  disabled = false,
  onPoint,
  footer,
}: {
  /** A button of its own in front of the box. */
  readonly before?: ReactNode;
  readonly title: ReactNode;
  readonly facts?: ReactNode;
  /** A figure at the end. */
  readonly value?: ReactNode;
  readonly status?: ReactNode;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly onOpen?: () => void;
  /** Needed with `onOpen`, such as "Open P-000012". */
  readonly openLabel?: string;
  readonly disabled?: boolean;
  /** Somebody points at the row, to outline it on the map. */
  readonly onPoint?: (on: boolean) => void;
  readonly footer?: ReactNode;
}) {
  return (
    <li
      className={cn("min-w-0", checked && "bg-selected")}
      onPointerEnter={() => onPoint?.(true)}
      onPointerLeave={() => onPoint?.(false)}
      onFocus={() => onPoint?.(true)}
      onBlur={() => onPoint?.(false)}
    >
      <div className="flex min-w-0 items-center">
        {before}
        <label
          className={cn(
            "flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 py-1 pr-3 has-disabled:cursor-not-allowed has-disabled:opacity-60 dense:min-h-10",
            !before && "pl-3",
          )}
        >
          <CheckboxControl
            checked={checked}
            disabled={disabled}
            onChange={(event) => onCheckedChange(event.target.checked)}
          />
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-sm leading-5 font-semibold wrap-anywhere text-text">
              {title}
            </span>
            {facts ? (
              <span className="line-clamp-2 text-xs leading-4 wrap-anywhere text-muted">
                {facts}
              </span>
            ) : null}
          </span>
          {value || status ? (
            <span className="flex max-w-[45%] shrink-0 flex-col items-end gap-0.5 text-right">
              {value ? (
                <span className="text-sm font-medium tabular-nums">
                  {value}
                </span>
              ) : null}
              {status}
            </span>
          ) : null}
        </label>
        {onOpen ? (
          <IconButton
            variant="ghost"
            label={openLabel ?? ""}
            className="mr-1 shrink-0 text-muted"
            onClick={onOpen}
          >
            <ChevronRight aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      {footer ? <div className="px-3 pb-2">{footer}</div> : null}
    </li>
  );
}
