import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Shared field presentation; callers retain input type, value, and validation. */
export function FormField({
  id,
  label,
  required = false,
  hint,
  error,
  announceError = true,
  srOnlyLabel = false,
  className,
  labelClassName,
  children,
}: {
  readonly id: string;
  readonly label: ReactNode;
  readonly required?: boolean;
  readonly hint?: ReactNode;
  readonly error?: ReactNode;
  /**
   * Announce the error as an alert (default). Pass false when an error summary
   * owns focus and announces the failure; the message still describes the input.
   */
  readonly announceError?: boolean;
  readonly srOnlyLabel?: boolean;
  readonly className?: string;
  readonly labelClassName?: string;
  readonly children: (props: {
    id: string;
    name?: string;
    "aria-required": true | undefined;
    "aria-describedby": string | undefined;
    "aria-invalid": true | undefined;
  }) => ReactNode;
}) {
  const describedBy =
    [hint ? `${id}-hint` : undefined, error ? `${id}-error` : undefined]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <div className={cn("grid min-w-0 content-start", className)}>
      <Label
        htmlFor={id}
        className={cn(
          "mb-label text-xs leading-[1.125rem] font-medium text-text",
          srOnlyLabel && "sr-only",
          labelClassName,
        )}
      >
        {label}
        {required ? (
          <span className="text-danger" aria-hidden="true">
            {" "}
            *
          </span>
        ) : null}
      </Label>
      {children({
        id,
        "aria-required": required ? true : undefined,
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : undefined,
      })}
      {hint ? (
        <p
          id={`${id}-hint`}
          className="mt-field text-xs leading-relaxed text-muted"
        >
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={`${id}-error`}
          className="mt-field text-xs leading-relaxed text-danger"
          {...(announceError ? { role: "alert" } : {})}
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
