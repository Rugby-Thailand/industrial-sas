"use client";

import { useId, type Ref } from "react";

/**
 * Lists every field a submission rejected. Callers render it only for two or
 * more errors and move focus to it (one error focuses its input instead).
 * Each entry focuses its input without navigating, so history is untouched.
 */
export function ErrorSummary({
  ref,
  title,
  errors,
}: {
  readonly ref?: Ref<HTMLDivElement>;
  readonly title: string;
  readonly errors: readonly {
    readonly id: string;
    readonly label: string;
    readonly message: string;
  }[];
}) {
  const titleId = useId();
  return (
    <div
      ref={ref}
      tabIndex={-1}
      aria-labelledby={titleId}
      data-testid="error-summary"
      className="rounded-lg border border-danger bg-danger-surface px-3 py-3 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <p id={titleId} className="leading-5 font-semibold text-danger">
        {title}
      </p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {errors.map((error) => (
          <li key={error.id}>
            <button
              type="button"
              className="min-h-6 text-left text-text underline underline-offset-2"
              onClick={() => {
                const input = document.getElementById(error.id);
                input?.closest("details")?.setAttribute("open", "");
                input?.focus();
              }}
            >
              {error.label}: {error.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
