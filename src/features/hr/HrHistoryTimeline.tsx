import { useLocale } from "next-intl";
import { formatDateTime } from "./format";

interface HistoryEntry {
  readonly at: number;
  readonly reason?: string | undefined;
}

export function HrHistoryTimeline<Entry extends HistoryEntry>({
  entries,
  timezone,
  title,
}: {
  readonly entries: readonly Entry[];
  readonly timezone: string;
  readonly title: (entry: Entry) => string;
}) {
  const locale = useLocale();
  return (
    <ol className="@container space-y-2 pl-5">
      {entries.map((entry, index) => (
        <li
          key={`${entry.at}-${index}`}
          className="relative grid items-baseline gap-x-3 gap-y-0.5 border-b border-border/70 pb-2 text-sm not-last:after:absolute not-last:after:top-4 not-last:after:-bottom-2 not-last:after:-left-[1.03125rem] not-last:after:w-px not-last:after:bg-border-strong/50 last:border-b-0 last:pb-0 @md:grid-cols-[minmax(0,1fr)_auto]"
        >
          <span
            aria-hidden="true"
            className="absolute top-1.5 -left-[1.3125rem] size-2.5 rounded-full border-2 border-surface bg-link"
          />
          <p className="font-medium wrap-anywhere text-text">{title(entry)}</p>
          <time
            dateTime={new Date(entry.at).toISOString()}
            className="w-fit rounded border border-border bg-raised px-1.5 py-0.5 text-xs text-muted tabular-nums"
          >
            {formatDateTime(entry.at, locale, timezone)}
          </time>
          {entry.reason ? (
            <p className="col-span-full wrap-anywhere whitespace-pre-wrap text-muted">
              {entry.reason}
            </p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
