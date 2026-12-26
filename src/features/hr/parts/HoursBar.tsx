import { cn } from "@/lib/utils";

const ASKED =
  "bg-[repeating-linear-gradient(135deg,var(--token-data-1)_0_3px,transparent_3px_6px)] inset-ring inset-ring-data-1 forced-colors:border forced-colors:border-dashed forced-colors:border-[CanvasText]";
const OVER =
  "bg-[repeating-linear-gradient(135deg,var(--token-danger)_0_4px,transparent_4px_6px)] inset-ring inset-ring-danger forced-colors:border forced-colors:border-[CanvasText]";

/**
 * Hours against a limit: those already given, those asked for, and in a
 * third pattern what goes past the limit. The line then holds everything,
 * and a mark shows where the limit is.
 */
export function HoursBar({
  given,
  asked,
  limit,
  label,
  className,
}: {
  readonly given: number;
  readonly asked: number;
  readonly limit: number;
  /** The whole picture in words. */
  readonly label: string;
  readonly className?: string;
}) {
  const total = given + asked;
  const full = Math.max(limit, total, 1);
  const parts = [
    ["GIVEN", given, "bg-data-1 forced-colors:bg-[CanvasText]"],
    ["ASKED", Math.max(0, Math.min(total, limit) - given), ASKED],
    ["OVER", Math.min(asked, Math.max(0, total - limit)), OVER],
  ] as const;
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "relative flex h-2.5 overflow-hidden rounded-[3px] bg-data-track forced-colors:border forced-colors:border-[CanvasText]",
        className,
      )}
    >
      {parts.map(([part, amount, look]) =>
        amount > 0 ? (
          <span
            key={part}
            data-part={part}
            className={cn("h-full min-w-1", look)}
            style={{ width: `${(amount / full) * 100}%` }}
          />
        ) : null,
      )}
      {total > limit ? (
        <span
          data-part="LIMIT"
          className="absolute inset-y-0 w-0.5 bg-text"
          style={{ left: `${(limit / full) * 100}%` }}
        />
      ) : null}
    </span>
  );
}
