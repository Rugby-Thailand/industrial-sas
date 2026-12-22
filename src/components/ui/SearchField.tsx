"use client";

import { Search, X } from "lucide-react";
import { useRef, type ComponentProps, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { IconButton } from "./IconButton";
import { Input } from "./input";

/**
 * The search box of a list: icon, text, and a clear button once there is
 * something to clear. The name is spoken, and shown as the placeholder.
 * Enter doesn't submit a surrounding form unless `onKeyDown` handles it.
 */
export function SearchField({
  value,
  onValueChange,
  label,
  placeholder = label,
  clearLabel,
  onClear,
  className,
  inputClassName,
  type = "search",
  inputRef,
  onKeyDown,
  ...props
}: Omit<
  ComponentProps<"input">,
  "value" | "onChange" | "aria-label" | "type" | "ref"
> & {
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly label: string;
  readonly clearLabel: string;
  /** Runs instead of `onValueChange("")`. */
  readonly onClear?: () => void;
  readonly inputClassName?: string;
  readonly type?: "search" | "text";
  readonly inputRef?: RefObject<HTMLInputElement | null> | undefined;
}) {
  const own = useRef<HTMLInputElement>(null);
  const input = inputRef ?? own;
  return (
    <div className={cn("relative min-w-0", className)}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted"
      />
      <Input
        {...props}
        ref={input}
        type={type}
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        className={cn(
          "min-h-button py-1.5 pr-10 pl-8 dense:py-1 dense:pr-8 [&::-webkit-search-cancel-button]:appearance-none",
          inputClassName,
        )}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (event.key === "Enter") event.preventDefault();
        }}
      />
      {value && !props.disabled ? (
        <IconButton
          label={clearLabel}
          variant="ghost"
          className="absolute inset-y-0 right-0 z-10 my-auto text-muted"
          onClick={() => {
            if (onClear) onClear();
            else onValueChange("");
            input.current?.focus();
          }}
        >
          <X aria-hidden="true" />
        </IconButton>
      ) : null}
    </div>
  );
}
