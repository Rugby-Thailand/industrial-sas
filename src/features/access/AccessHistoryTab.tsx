"use client";

import type { FunctionReturnType } from "convex/server";
import { History } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import type { api } from "../../../convex/_generated/api";
import { EmptyState } from "@/components/ui/EmptyState";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { DEFAULT_TIME_ZONE } from "@/i18n/routing";
import { formatDateTime } from "@/lib/dateFormat";

type HistoryEntry = Extract<
  FunctionReturnType<typeof api.authorization.roles.listAccessHistory>,
  { ok: true }
>["value"]["events"][number];

export function AccessHistoryTab({
  history,
}: {
  readonly history: readonly HistoryEntry[];
}) {
  const t = useTranslations("Access");
  const locale = useLocale();

  return (
    <Panel as="section" className="space-y-4">
      <SectionHeader
        title={t("history.heading")}
        description={t("history.summary")}
      />

      {history.length === 0 ? (
        <EmptyState
          icon={<History />}
          title={t("history.emptyTitle")}
          body={t("history.emptyBody")}
        />
      ) : (
        <ol
          className="space-y-3 border-l-2 border-border pl-4"
          data-testid="access-history-timeline"
        >
          {history.map((entry) => (
            <li
              key={entry._id}
              className="space-y-2 rounded-lg border border-border bg-surface p-3"
              data-testid={`access-history-item-${entry._id}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-text">{entry.action}</span>
                  <StatusBadge
                    tone={entry.outcome === "ALLOWED" ? "success" : "danger"}
                    label={t(`history.outcome.${entry.outcome}`)}
                  />
                  {entry.denialReason ? (
                    <StatusBadge tone="warning" label={entry.denialReason} />
                  ) : null}
                </div>
                <time
                  dateTime={new Date(entry.occurredAt).toISOString()}
                  className="text-xs text-muted"
                >
                  {formatDateTime(entry.occurredAt, locale, DEFAULT_TIME_ZONE)}
                </time>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                <span>
                  {entry.channel === "LINE"
                    ? t("history.actorViaLine", {
                        name:
                          entry.actorName?.trim() || t("history.unknownActor"),
                      })
                    : entry.actorName?.trim() || t("history.unknownActor")}
                </span>
                <span>{entry.entityTable}</span>
                <span className="font-mono">
                  {t("history.requestIdLabel", { requestId: entry.requestId })}
                </span>
              </div>

              {entry.changes.length > 0 ? (
                <ul className="space-y-1 border-t border-border pt-2 text-xs">
                  {entry.changes.map((change, index) => (
                    <li
                      key={`${entry._id}-${change.field}-${index}`}
                      className="flex flex-wrap items-baseline gap-2"
                    >
                      <span className="font-medium text-text">
                        {change.field}:
                      </span>
                      <span className="text-muted">
                        {t("history.beforeLabel")}:{" "}
                        <code className="bg-surface-muted rounded px-1 py-0.5 font-mono">
                          {change.from ?? t("history.emptyValue")}
                        </code>
                      </span>
                      <span aria-hidden="true" className="text-muted">
                        →
                      </span>
                      <span className="text-text">
                        {t("history.afterLabel")}:{" "}
                        <code className="bg-surface-muted rounded px-1 py-0.5 font-mono">
                          {change.to ?? t("history.emptyValue")}
                        </code>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
