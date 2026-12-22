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
 * Keyboard focus stays in the footer. An unavailable control is natively
 * disabled only while it is not focused; the focused one stays focusable with
 * `aria-disabled` (and `aria-busy` while a page loads). When the focused
 * control becomes unavailable, focus moves to the other one. First unmounts
 * once used, so focus waits on the page status until Next or Previous can
 * take it. With `hideOnSinglePage`, the footer still disappears when a list
 * shrinks to one complete page.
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
  const statusRef = useRef<HTMLSpanElement>(null);
  const afterFirst = useRef(false);
  // Hidden while the first page loads; kept while a page the user asked for loads.
  const [navigated, setNavigated] = useState(false);
  // A list with more pages keeps its pager while it reloads, so the page
  // below doesn't jump.
  const [hadPages, setHadPages] = useState(false);
  if (!loading && hadPages !== (canPrevious || canNext))
    setHadPages(canPrevious || canNext);
  const previousAvailable = canPrevious && !disabled;
  const nextAvailable = canNext && !disabled;

  useEffect(() => {
    const active = document.activeElement;
    // First keeps focus until the caller swaps the page.
    if (afterFirst.current && active && active === firstRef.current) return;
    const lost = active === null || active === document.body;
    if (loading) {
      if (afterFirst.current && lost) statusRef.current?.focus();
      return;
    }
    const stranded =
      (active === nextRef.current && !nextAvailable) ||
      (active === previousRef.current && !previousAvailable) ||
      (afterFirst.current && (lost || active === statusRef.current));
    afterFirst.current = false;
    if (!stranded) return;
    // With neither step available, a focused control keeps focus (aria-disabled).
    const target = nextAvailable
      ? nextRef
      : previousAvailable
        ? previousRef
        : lost
          ? statusRef
          : null;
    target?.current?.focus();
  });

  if (
    hideOnSinglePage &&
    !canPrevious &&
    !canNext &&
    !(loading && (navigated || hadPages)) &&
    !first
  )
    return null;

  return (
    <Pagination
      aria-label={label}
      className={cn(
        "flex flex-wrap items-center justify-between gap-2",
        separated && "mt-3 border-t border-border pt-3",
      )}
    >
      {pageSizeControl}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {first ? (
          <StepButton
            ref={firstRef}
            available={!disabled}
            loading={loading}
            data-testid={testIdPrefix && `${testIdPrefix}-first`}
            onActivate={() => {
              setNavigated(true);
              afterFirst.current = document.activeElement === firstRef.current;
              first.onClick();
            }}
          >
            {first.label}
          </StepButton>
        ) : null}
        <span
          ref={statusRef}
          tabIndex={-1}
          aria-live="polite"
          aria-atomic="true"
          className="rounded-sm text-sm text-muted tabular-nums focus-visible:outline-2 focus-visible:outline-ring"
          data-testid={testIdPrefix && `${testIdPrefix}-pager-status`}
        >
          {status}
        </span>
        <div className="flex items-center gap-1">
          <StepButton
            ref={previousRef}
            available={previousAvailable}
            loading={loading}
            size="icon"
            aria-label={previousLabel}
            title={previousLabel}
            data-testid={testIdPrefix && `${testIdPrefix}-previous`}
            onActivate={() => {
              setNavigated(true);
              onPrevious();
            }}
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
            onActivate={() => {
              setNavigated(true);
              onNext();
            }}
          >
            <ChevronRight aria-hidden="true" />
          </StepButton>
        </div>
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
