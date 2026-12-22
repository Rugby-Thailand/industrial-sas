import { useLocale } from "next-intl";
import { Timeline } from "@/components/ui/Timeline";
import { formatDateTime } from "./format";

interface HistoryEntry {
  readonly at: number;
  readonly reason?: string | undefined;
}

/** A record's history with its times in the site's timezone. */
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
    <Timeline
      items={entries.map((entry, index) => ({
        id: `${entry.at}-${index}`,
        title: title(entry),
        at: entry.at,
        time: formatDateTime(entry.at, locale, timezone),
        detail: entry.reason,
      }))}
    />
  );
}
