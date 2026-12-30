"use client";

import { cn } from "@/lib/utils";
import { useCallback, useState } from "react";

interface AnimatedToggleProps {
  /** Controlled checked state */
  checked?: boolean;
  /** Additional CSS classes */
  className?: string;
  /** Default checked state for uncontrolled mode */
  defaultChecked?: boolean;
  /** Whether the toggle is disabled */
  disabled?: boolean;
  /** Accessible label for the toggle */
  label?: string;
  /** Callback when checked state changes */
  onChange?: (checked: boolean) => void;
}

const AnimatedToggle = ({
  checked: controlledChecked,
  defaultChecked = false,
  onChange,
  disabled = false,
  label,
  className,
}: AnimatedToggleProps) => {
  const [internalChecked, setInternalChecked] = useState(defaultChecked);

  const isControlled = controlledChecked !== undefined;
  const checked = isControlled ? controlledChecked : internalChecked;

  const handleToggle = useCallback(() => {
    if (disabled) {
      return;
    }

    const newValue = !checked;
    if (!isControlled) {
      setInternalChecked(newValue);
    }
    onChange?.(newValue);
  }, [checked, disabled, isControlled, onChange]);

  return (
    <button
      aria-checked={checked}
      aria-label={label}
      className={cn(
        "relative inline-flex shrink-0 cursor-pointer items-center rounded-full p-0.5 inset-ring inset-ring-border-strong transition-colors after:absolute after:inset-x-0 after:top-1/2 after:h-12 after:min-w-12 after:-translate-y-1/2",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
        checked ? "bg-primary" : "bg-muted-foreground/30",
        disabled && "cursor-not-allowed opacity-50",
        "group/switch h-6 w-11",
        className,
      )}
      disabled={disabled}
      onClick={handleToggle}
      role="switch"
      type="button"
    >
      <span
        className={cn(
          "pointer-events-none flex items-center justify-center rounded-full border border-border shadow-sm",
          "size-5 motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-[cubic-bezier(.2,.9,.3,1.15)] motion-safe:group-enabled/switch:group-active/switch:scale-x-125",
          checked
            ? "origin-right translate-x-5 bg-primary-foreground"
            : "origin-left bg-foreground",
        )}
      />
    </button>
  );
};

export default AnimatedToggle;
