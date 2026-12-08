"use client";

import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import { cn } from "@/lib/utils";

/**
 * Shared presentation; callers retain cursor or numbered-page state.
 *
 * Keyboard focus never falls to the page body. An unavailable control is
 * natively disabled only while it is not focused; the focused one stays
 * focusable with `aria-disabled` (and `aria-busy` while a page loads). When
 * the focused control becomes unavailable, focus moves to the other one, and
 * after First it lands on Next (or Previous).
 */
export function PaginationFooter({
  label,
  pageSizeControl,
  status,
  previousLabel,
  nextLabel,
  canPrevious,
  canNext,
  onPrevious,
  onNext,
  loading = false,
  disabled = false,
  first,
  separated = false,
  hideOnSinglePage = false,
  testIdPrefix,
}: {
  readonly label: string;
  /** Omit for a fixed-size list. */
  readonly pageSizeControl?: ReactNode;
  readonly status: ReactNode;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  /** A page is loading: navigation waits without dropping focus. */
  readonly loading?: boolean;
  /** Navigation is blocked (e.g. a pending save) without changing the page. */
  readonly disabled?: boolean;
  /** An explicit return to page 1, e.g. when Previous cannot reach it. */
  readonly first?:
    { readonly label: string; readonly onClick: () => void } | undefined;
  readonly separated?: boolean;
  /** Render nothing for a single complete page. */
  readonly hideOnSinglePage?: boolean;
  /** Adds `-first`, `-previous`, `-next` and `-pager-status` test ids. */
  readonly testIdPrefix?: string | undefined;
}) {
  const firstRef = useRef<HTMLButtonElement>(null);
  const previousRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const afterFirst = useRef(false);
  const previousAvailable = canPrevious && !disabled;
  const nextAvailable = canNext && !disabled;

  useEffect(() => {
    if (loading) return;
    const active = document.activeElement;
    const stranded =
      (active === nextRef.current && !nextAvailable) ||
      (active === previousRef.current && !previousAvailable) ||
      (afterFirst.current && (active === null || active === document.body));
    afterFirst.current = false;
    if (stranded) (nextAvailable ? nextRef : previousRef).current?.focus();
  });

  if (hideOnSinglePage && !canPrevious && !canNext && !loading && !first)
    return null;

  return (
    <Pagination
      aria-label={label}
      className={cn(
        "flex flex-wrap items-center justify-between gap-3",
        separated && "mt-6 border-t border-border pt-4",
      )}
    >
      {pageSizeControl}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
        {first ? (
          <StepButton
            ref={firstRef}
            available={!disabled}
            loading={loading}
            data-testid={testIdPrefix && `${testIdPrefix}-first`}
            onActivate={() => {
              afterFirst.current = document.activeElement === firstRef.current;
              first.onClick();
            }}
          >
            {first.label}
          </StepButton>
        ) : null}
        <span
          aria-live="polite"
          aria-atomic="true"
          className="text-sm text-muted tabular-nums"
          data-testid={testIdPrefix && `${testIdPrefix}-pager-status`}
        >
          {status}
        </span>
        <StepButton
          ref={previousRef}
          available={previousAvailable}
          loading={loading}
          size="icon"
          aria-label={previousLabel}
          title={previousLabel}
          data-testid={testIdPrefix && `${testIdPrefix}-previous`}
          onActivate={onPrevious}
        >
          <ChevronLeft aria-hidden="true" />
        </StepButton>
        <StepButton
          ref={nextRef}
          available={nextAvailable}
          loading={loading}
          size="icon"
          aria-label={nextLabel}
          title={nextLabel}
          data-testid={testIdPrefix && `${testIdPrefix}-next`}
          onActivate={onNext}
        >
          <ChevronRight aria-hidden="true" />
        </StepButton>
      </div>
    </Pagination>
  );
}

/** Natively disabled when unavailable, unless it holds keyboard focus. */
function StepButton({
  available,
  loading,
  onActivate,
  ...props
}: Omit<
  ComponentProps<typeof Button>,
  "type" | "variant" | "disabled" | "onClick" | "onFocus" | "onBlur"
> & {
  readonly available: boolean;
  readonly loading: boolean;
  readonly onActivate: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const open = available && !loading;
  return (
    <Button
      {...props}
      type="button"
      variant="outline"
      disabled={!open && !focused}
      aria-disabled={!open || undefined}
      aria-busy={loading || undefined}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onClick={() => {
        if (open) onActivate();
      }}
    />
  );
}
