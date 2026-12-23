import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface Change {
  readonly id: string;
  /** What changes; leave out when the list is about one thing. */
  readonly label?: ReactNode;
  readonly before: ReactNode;
  readonly after: ReactNode;
}

/**
 * What a save would change: the old value, then the new one. Shown before a
 * person confirms, such as an AI suggestion or a scanned code that replaces
 * another. The new value is the strong one. `beforeLabel` and `afterLabel`
 * are read out and shown over each value. Shows nothing without changes.
 */
export function ChangeList({
  changes,
  label,
  beforeLabel,
  afterLabel,
  mono = false,
  className,
  testId,
}: {
  readonly changes: readonly Change[];
  readonly label: string;
  readonly beforeLabel: string;
  readonly afterLabel: string;
  /** Codes and serial numbers. */
  readonly mono?: boolean;
  readonly className?: string;
  readonly testId?: string;
}) {
  if (changes.length === 0) return null;
  const value = cn(
    "block wrap-anywhere whitespace-pre-line",
    mono && "font-mono",
  );
  return (
    <ul
      aria-label={label}
      className={cn(
        "@container divide-y divide-border rounded-lg border border-border bg-surface text-sm",
        className,
      )}
      {...(testId === undefined ? {} : { "data-testid": testId })}
    >
      {changes.map((change) => (
        <li key={change.id} className="space-y-1 px-3 py-2">
          {change.label === undefined ? null : (
            <p className="font-medium text-text">{change.label}</p>
          )}
          {/* Side by side needs room for two values; else one over the other. */}
          <div className="grid gap-x-3 gap-y-1 @xs:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @xs:items-start">
            <div className="min-w-0 text-muted">
              <span className="block text-xs leading-4">{beforeLabel}</span>
              <span className={value}>{change.before}</span>
            </div>
            <ArrowRight
              aria-hidden="true"
              className="hidden size-4 self-center text-muted @xs:block"
            />
            <div className="min-w-0 text-text">
              <span className="block text-xs leading-4 text-muted">
                {afterLabel}
              </span>
              <span className={cn(value, "font-medium")}>{change.after}</span>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
