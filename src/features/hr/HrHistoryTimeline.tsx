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
    <ol className="@container divide-y divide-border">
      {entries.map((entry, index) => (
        <li
          key={`${entry.at}-${index}`}
          className="grid items-baseline gap-x-4 gap-y-1 py-3 text-sm @md:grid-cols-[minmax(0,1fr)_auto]"
        >
          <p className="font-medium wrap-anywhere text-text">{title(entry)}</p>
          <time
            dateTime={new Date(entry.at).toISOString()}
            className="text-xs text-muted tabular-nums"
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
