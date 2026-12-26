"use client";

import { History } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Timeline } from "@/components/ui/Timeline";
import { DEFAULT_TIME_ZONE } from "@/i18n/routing";
import { formatDateTime } from "@/lib/dateFormat";

import type { HistoryEntry } from "./accessData";
import { codeLabels } from "./codeLabels";

/** Fields that hold a list of permission codes, told as what came and went. */
const CODE_FIELDS = new Set(["permissionCodes", "addedCodes"]);

const codesIn = (value: string | undefined) =>
  (value ?? "").split(",").filter((code) => code !== "");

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

  const codeChange = (from: string | undefined, to: string | undefined) => {
    const before = codesIn(from);
    const after = codesIn(to);
    return (
      [
        ["added", after.filter((code) => !before.includes(code))],
        ["removed", before.filter((code) => !after.includes(code))],
      ] as const
    ).filter(([, codes]) => codes.length > 0);
  };

  return (
    <div className="max-w-3xl pt-2">
      {history.length === 0 ? (
        <EmptyState
          compact
          icon={<History />}
          title={t("history.emptyTitle")}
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
                    {entry.changes.map((change, index) =>
                      CODE_FIELDS.has(change.field) ? (
                        codeChange(change.from, change.to).map(
                          ([way, codes]) => (
                            <li
                              key={`${entry._id}-${change.field}-${way}`}
                              className="text-text"
                            >
                              <span className="font-medium">
                                {t(`history.${way}`)}
                              </span>
                              {codeLabels(codes, t).map((line) => (
                                <span key={line} className="block">
                                  {line}
                                </span>
                              ))}
                            </li>
                          ),
                        )
                      ) : (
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
                      ),
                    )}
                  </ul>
                ) : null}
              </>
            ),
          }))}
        />
      )}
    </div>
  );
}
