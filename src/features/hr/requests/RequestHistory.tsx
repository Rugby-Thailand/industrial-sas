"use client";

import { useTranslations } from "next-intl";

import { HrHistoryTimeline } from "../HrHistoryTimeline";
import { useRequestWords } from "./useRequestWords";

interface Entry {
  readonly action: string;
  readonly at: number;
  readonly name: string | null;
  readonly reason?: string | undefined;
}

/** HR giving leave days back is kept with the days in the middle of a sentence. */
const GIVEN_BACK = /; restored dates ([\d, -]+)$/;

/** Who did what with a request, and what they wrote, the first thing first. */
export function RequestHistory({
  entries,
  timezone,
  today,
}: {
  readonly entries: readonly Entry[];
  readonly timezone: string;
  readonly today: string;
}) {
  const t = useTranslations("Hr.oneRequest");
  const words = useRequestWords(today);
  const actionOf = (entry: Entry, before: Entry | undefined) =>
    // Leave that stays although its sender asked to cancel it.
    entry.action === "APPROVED" && before?.action === "CANCELLATION_REQUESTED"
      ? "CANCELLATION_REFUSED"
      : entry.action;
  const reasonOf = ({ reason }: Entry) => {
    const dates = reason?.match(GIVEN_BACK)?.[1]?.split(", ");
    return dates === undefined
      ? reason
      : [
          reason?.replace(GIVEN_BACK, ""),
          dates.map((date) => words.days({ from: date, to: date })).join(" · "),
        ].join("\n");
  };
  if (entries.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="text-sm leading-6 font-semibold text-text">
        {t("history")}
      </h2>
      <HrHistoryTimeline
        timezone={timezone}
        entries={entries.map((entry, index) => ({
          at: entry.at,
          reason: reasonOf(entry),
          action: actionOf(entry, entries[index - 1]),
          name: entry.name,
        }))}
        title={({ action, name }) =>
          t(`did.${t.has(`did.${action}`) ? action : "OTHER"}`, {
            name: name ?? t("somebody"),
          })
        }
      />
    </section>
  );
}
