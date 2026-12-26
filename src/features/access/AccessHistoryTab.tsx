"use client";

import type { FunctionReturnType } from "convex/server";
import { History } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import type { api } from "../../../convex/_generated/api";
import { EmptyState } from "@/components/ui/EmptyState";
import { Panel } from "@/components/ui/Panel";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Timeline } from "@/components/ui/Timeline";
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
  // A code this version has no words for is still shown, as it is stored.
  const actionLabel = (action: string) => {
    const key =
      `history.actions.${action}` as "history.actions.access.role.update";
    return t.has(key) ? t(key) : action;
  };

  return (
    <Panel as="section" className="space-y-4">
      <SectionHeader
        title={t("history.heading")}
        helpText={t("history.summary")}
      />

      {history.length === 0 ? (
        <EmptyState
          icon={<History />}
          title={t("history.emptyTitle")}
          body={t("history.emptyBody")}
        />
      ) : (
        <Timeline
          testId="access-history-timeline"
          items={history.map((entry) => ({
            id: entry._id,
            at: entry.occurredAt,
            time: formatDateTime(entry.occurredAt, locale, DEFAULT_TIME_ZONE),
            title: (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {[actionLabel(entry.action), entry.memberName?.trim()]
                  .filter(Boolean)
                  .join(" · ")}
                <StatusBadge
                  tone={entry.outcome === "ALLOWED" ? "success" : "danger"}
                  label={t(`history.outcome.${entry.outcome}`)}
                />
                {entry.denialReason ? (
                  <StatusBadge tone="warning" label={entry.denialReason} />
                ) : null}
              </span>
            ),
            detail: (
              <>
                <p>
                  {[
                    entry.channel === "LINE"
                      ? t("history.actorViaLine", {
                          name:
                            entry.actorName?.trim() ||
                            t("history.unknownActor"),
                        })
                      : entry.actorName?.trim() || t("history.unknownActor"),
                    entry.entityTable,
                    t("history.requestIdLabel", { requestId: entry.requestId }),
                  ].join(" · ")}
                </p>
                {entry.changes.length > 0 ? (
                  <ul className="space-y-1 pt-1">
                    {entry.changes.map((change, index) => (
                      <li
                        key={`${entry._id}-${change.field}-${index}`}
                        className="flex flex-wrap items-baseline gap-x-2"
                      >
                        <span className="font-medium text-text">
                          {change.field}:
                        </span>
                        <span className="text-muted">
                          {t("history.beforeLabel")}:{" "}
                          <code className="rounded bg-raised px-1 py-0.5 font-mono">
                            {change.from ?? t("history.emptyValue")}
                          </code>
                        </span>
                        <span aria-hidden="true" className="text-muted">
                          →
                        </span>
                        <span className="text-text">
                          {t("history.afterLabel")}:{" "}
                          <code className="rounded bg-raised px-1 py-0.5 font-mono">
                            {change.to ?? t("history.emptyValue")}
                          </code>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            ),
          }))}
        />
      )}
    </Panel>
  );
}
