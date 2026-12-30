"use client";
import { rowIsShown, startRowTravel } from "./rowTravel";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useId, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * The frame around ListRows. `plain` is for a list inside a padded card,
 * `flush` for a list straight on the page: lines and space, no frame.
 */
export function RowList({
  plain = false,
  flush = false,
  className,
  ...props
}: ComponentPropsWithoutRef<"ul"> & {
  readonly plain?: boolean;
  readonly flush?: boolean;
}) {
  return (
    <ul
      {...props}
      className={cn(
        "min-w-0 divide-y divide-border",
        flush
          ? "[--row-inset:0.25rem]"
          : plain
            ? "-mx-3"
            : "rounded-lg border border-border bg-surface",
        className,
      )}
    />
  );
}

/**
 * One record in a list: its name, one line of facts, a status and what it
 * opens. The whole row opens the record; `actions` stay separate buttons
 * beside it. Content that doesn't fit wraps to a second line, then is cut.
 * Where little room is left, set `--row-height` and `--row-pad` around it.
 */
export function ListRow({
  title,
  facts,
  leading,
  status,
  value,
  children,
  href,
  onOpen,
  onPoint,
  actions,
  footer,
  selected = false,
  expanded,
  disabled = false,
  prefetch,
  arrow,
  "aria-label": ariaLabel,
  className,
  testId,
}: {
  readonly title: ReactNode;
  /** Short facts on one muted line, already joined with “ · ”. */
  readonly facts?: ReactNode;
  /** An avatar, icon or checkbox before the text. */
  readonly leading?: ReactNode;
  readonly status?: ReactNode;
  /** A figure at the end, such as an amount. */
  readonly value?: ReactNode;
  /** Extra lines under the facts, such as what to do next. */
  readonly children?: ReactNode;
  readonly href?: string;
  /** Opens the record; with `href`, runs beside following the link. */
  readonly onOpen?: () => void;
  /** Somebody points at the row, for a picture that shows the same record. */
  readonly onPoint?: (on: boolean) => void;
  readonly actions?: ReactNode;
  /** Full width under the row, such as a failed change with its retry. */
  readonly footer?: ReactNode;
  /** The record that is open, or a ticked row. */
  readonly selected?: boolean;
  /** For a row that opens its record underneath, in `footer`. */
  readonly expanded?: boolean;
  readonly disabled?: boolean;
  /** `false` for a long list whose pages are costly to load. */
  readonly prefetch?: false;
  /** `false` where room is short and it is plain that rows open. */
  readonly arrow?: false;
  readonly "aria-label"?: string | undefined;
  readonly className?: string;
  readonly testId?: string;
}) {
  const factsId = useId();
  const opens = href !== undefined || onOpen !== undefined;
  const Arrow = expanded ? ChevronDown : ChevronRight;
  const body = (
    <>
      {leading}
      <span className="min-w-0 flex-1">
        <span
          data-row-title=""
          className={cn(
            "text-sm leading-5 font-semibold wrap-anywhere text-text",
            // A row that is open shows a long name to its end.
            !expanded && "line-clamp-2",
          )}
        >
          {title}
        </span>
        {facts ? (
          <span
            id={factsId}
            className="line-clamp-2 text-xs leading-4 wrap-anywhere text-muted"
          >
            {facts}
          </span>
        ) : null}
        {children}
      </span>
      {status || value ? (
        <span className="flex max-w-[45%] shrink-0 flex-col items-end gap-0.5 text-right dense:flex-row-reverse dense:flex-wrap dense:items-center dense:gap-x-3">
          {value ? (
            <span className="text-sm font-medium text-text tabular-nums">
              {value}
            </span>
          ) : null}
          {status}
        </span>
      ) : null}
      {opens && arrow !== false ? (
        <Arrow
          aria-hidden="true"
          className={cn(
            "-mr-1 size-4 shrink-0 text-muted",
            !expanded && "row-chevron",
          )}
        />
      ) : null}
    </>
  );
  const row = cn(
    "flex min-h-[var(--row-height,3.5rem)] w-full min-w-0 flex-1 items-center gap-3 px-[var(--row-inset,0.75rem)] py-[var(--row-pad,0.5rem)] text-left dense:min-h-11 dense:py-1.5",
    opens &&
      "touch-row relative cursor-pointer transition-colors group-first/row:rounded-t-[7px] group-last/row:rounded-b-[7px] hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60",
    className,
  );
  const shared = {
    className: row,
    "aria-label": ariaLabel,
    // A replaced name would drop the facts, so they become the description.
    "aria-describedby": ariaLabel && facts ? factsId : undefined,
    ...(testId === undefined ? {} : { "data-testid": testId }),
  };
  return (
    <li
      className={cn("group/row min-w-0", selected && "bg-selected")}
      {...(onPoint && {
        onPointerEnter: () => onPoint(true),
        onPointerLeave: () => onPoint(false),
        onFocus: () => onPoint(true),
        onBlur: () => onPoint(false),
      })}
    >
      <div className="flex min-w-0 items-center">
        {href !== undefined ? (
          <Link
            ref={rowIsShown}
            href={href}
            onClick={(event) => {
              onOpen?.();
              startRowTravel(event);
            }}
            {...shared}
            aria-current={selected ? "page" : undefined}
            {...(prefetch === undefined ? {} : { prefetch })}
          >
            {body}
          </Link>
        ) : onOpen !== undefined ? (
          <button
            type="button"
            onClick={onOpen}
            disabled={disabled}
            {...shared}
            aria-current={selected || undefined}
            aria-expanded={expanded}
          >
            {body}
          </button>
        ) : (
          <div {...shared}>{body}</div>
        )}
        {actions ? (
          <div className="flex shrink-0 items-center gap-1 pr-[calc(var(--row-inset,0.75rem)-0.25rem)]">
            {actions}
          </div>
        ) : null}
      </div>
      {footer ? (
        <div className="px-[var(--row-inset,0.75rem)] not-empty:pb-2 empty:hidden">
          {footer}
        </div>
      ) : null}
    </li>
  );
}
