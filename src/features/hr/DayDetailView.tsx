"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Panel } from "@/components/ui/Panel";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import type { hrRefs } from "@/lib/convex/hrApi";
import { ROUTES } from "@/lib/navigation";

import { formatBusinessDate, formatDateTime } from "./format";
import {
  CorrectionBadge,
  HrCorrectionTimeline,
  DayStatusBadge,
  Duration,
  Facts,
  PlanText,
  SectionTitle,
  TimeText,
} from "./HrShared";

export type DayDetail = Extract<
  RefValue<typeof hrRefs.selfDayDetail>,
  { ok: true }
>["detail"];

/**
 * One business date: planned shift, original events, effective certified
 * times and the correction/decision history. Self-service shows the whole
 * record; review composes the same parts around its decision.
 */
export function DayDetailView({
  detail,
  timezone,
  children,
  timeline,
}: {
  readonly detail: DayDetail;
  readonly timezone: string;
  readonly children?: ReactNode;
  /**
   * Self-service shows one day timeline instead of the bare event list:
   * the request action sits beside the recorded state it would change.
   */
  readonly timeline?: { readonly onRequest?: (() => void) | undefined };
}) {
  const t = useTranslations("Hr.day");
  return (
    <div className="space-y-4 sm:space-y-6">
      <Panel
        aria-labelledby="hr-day-summary"
        className="space-y-3 p-3 sm:space-y-4 sm:p-4"
      >
        <DayHeading detail={detail} />
        {detail.locked ? (
          <p className="text-sm font-semibold text-warning">{t("locked")}</p>
        ) : null}
        <DayTimes detail={detail} timezone={timezone} />
        <DayCertification detail={detail} timezone={timezone} />
        <DayPriorDecisions detail={detail} timezone={timezone} />
      </Panel>

      {children}

      <Panel aria-labelledby="hr-day-events">
        {timeline === undefined ? (
          <DayEvents detail={detail} timezone={timezone} />
        ) : (
          <DayTimeline
            detail={detail}
            timezone={timezone}
            onRequest={timeline.onRequest}
          />
        )}
      </Panel>

      <Panel aria-labelledby="hr-day-requests">
        <DayRequests
          detail={detail}
          timezone={timezone}
          older={
            // Every request of this date, in the employee's full history.
            <Link
              href={`${ROUTES.hrRequests}?from=${detail.businessDate}&to=${detail.businessDate}`}
              className="inline-flex min-h-touch items-center text-sm font-semibold text-link underline-offset-4 focus-ring hover:underline"
              data-testid="hr-corrections-all"
            >
              {t("allRequests")}
            </Link>
          }
        />
      </Panel>
    </div>
  );
}

type DayPart = { readonly detail: DayDetail; readonly timezone: string };

/** The business date, who it belongs to (review) and its current status. */
export function DayHeading({
  detail,
  heading,
}: {
  readonly detail: DayDetail;
  /** Shown under the business date, e.g. the reviewed employee. */
  readonly heading?: ReactNode;
}) {
  const locale = useLocale();
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <h2
        id="hr-day-summary"
        className="text-lg leading-7 font-semibold text-text"
      >
        {formatBusinessDate(detail.businessDate, locale, {
          weekday: true,
        })}
        {heading === undefined ? null : (
          <span className="block text-sm font-normal text-muted">
            {heading}
          </span>
        )}
      </h2>
      <DayStatusBadge
        status={detail.status}
        issue={detail.issue}
        disposition={detail.disposition}
      />
    </div>
  );
}

/**
 * Recorded and effective times with the one outside-shift note. Review
 * shows the original times in its decision, so it asks for `effectiveOnly`.
 */
export function DayTimes({
  detail,
  timezone,
  effectiveOnly = false,
}: DayPart & { readonly effectiveOnly?: boolean }) {
  const t = useTranslations("Hr.day");
  return (
    <>
      <div
        className={
          effectiveOnly ? undefined : "grid gap-3 md:grid-cols-2 md:gap-4"
        }
      >
        {effectiveOnly ? null : (
          <div className="rounded-lg border border-border p-3 sm:p-4">
            <h3 className="mb-2 text-sm font-semibold text-text">
              {t("original")}
            </h3>
            <Facts
              dense
              items={[
                {
                  label: t("planned"),
                  value: <PlanText plan={detail.plan} />,
                },
                {
                  label: t("clockIn"),
                  value: (
                    <TimeText at={detail.originalStartAt} timeZone={timezone} />
                  ),
                },
                {
                  label: t("clockOut"),
                  value: (
                    <TimeText at={detail.originalEndAt} timeZone={timezone} />
                  ),
                },
              ]}
            />
          </div>
        )}
        <div className="rounded-lg border border-link/40 bg-selected/40 p-3 sm:p-4">
          <h3 className="mb-2 text-sm font-semibold text-link">
            {t("effective")}
          </h3>
          <Facts
            dense
            items={[
              {
                label: t("clockIn"),
                value: (
                  <TimeText at={detail.effectiveStartAt} timeZone={timezone} />
                ),
              },
              {
                label: t("clockOut"),
                value: (
                  <TimeText at={detail.effectiveEndAt} timeZone={timezone} />
                ),
              },
              {
                label: t("worked"),
                value: <Duration minutes={detail.workedMinutes} />,
              },
              {
                label: t("outside"),
                value: <Duration minutes={detail.outsideShiftMinutes} />,
              },
            ]}
          />
        </div>
      </div>
      <p className="text-xs text-muted">{t("minutesNote")}</p>
    </>
  );
}

/** The certification in force (or the one a later change superseded). */
export function DayCertification({ detail, timezone }: DayPart) {
  const t = useTranslations("Hr.day");
  const locale = useLocale();
  return (
    <>
      {detail.certification ? (
        <div className="rounded-lg border border-border p-4 text-sm">
          <p className="font-semibold text-text">
            {t(
              detail.certification.current
                ? "certifiedAs"
                : "certificationSuperseded",
              {
                disposition: t(
                  `disposition.${detail.certification.disposition}`,
                ),
              },
            )}
          </p>
          <p className="mt-1 text-muted">
            {t("decidedBy", {
              name: detail.certification.decidedByName ?? t("unknownActor"),
              at: formatDateTime(
                detail.certification.decidedAt,
                locale,
                timezone,
              ),
            })}
          </p>
          <p className="mt-1 break-words text-text">
            {t("reason")}: {detail.certification.reason}
          </p>
        </div>
      ) : null}
    </>
  );
}

export function DayPriorDecisions({ detail, timezone }: DayPart) {
  const t = useTranslations("Hr.day");
  const locale = useLocale();
  return (
    <>
      {detail.priorCertifications?.length ? (
        <div className="text-sm" data-testid="hr-prior-decisions">
          <p className="font-semibold text-text">{t("priorDecisions")}</p>
          <ol className="mt-1 space-y-1 border-l-2 border-border pl-3">
            {detail.priorCertifications.map((entry) => (
              <li
                key={`${entry.decidedAt}-${entry.disposition}`}
                className="text-muted"
              >
                <span className="text-text">
                  {t(`disposition.${entry.disposition}`)}
                </span>
                {entry.startAt !== undefined && entry.endAt !== undefined ? (
                  <span className="tabular-nums">
                    {" "}
                    (<TimeText at={entry.startAt} timeZone={timezone} />
                    {" – "}
                    <TimeText at={entry.endAt} timeZone={timezone} />)
                  </span>
                ) : null}
                {" · "}
                {t("decidedBy", {
                  name: entry.decidedByName ?? t("unknownActor"),
                  at: formatDateTime(entry.decidedAt, locale, timezone),
                })}
                <span className="block break-words">“{entry.reason}”</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </>
  );
}

type TimelineEntry = {
  readonly key: string;
  readonly at: number | undefined;
  /** Planned, recorded, missing, then requested rows at the same minute. */
  readonly order: number;
  readonly label: string;
  readonly detail?: string;
  readonly tone: "planned" | "recorded" | "missing" | "requested";
  /** The open request's proposed time for this side, and its status. */
  readonly request?: { readonly at: number; readonly status: string };
  readonly side?: "start" | "end";
};

/**
 * The day in time order (UX-110): planned start and end, every recorded
 * clock event, any missing punch, and the open correction's requested time
 * shown with its status next to the event it changes, linked to its
 * record. A proposal with no planned, recorded or missing punch on its side
 * (a day off, say) gets its own row at the requested time. A correctable
 * day offers its request action beside a missing or recorded punch; a
 * locked day keeps the same chronology without it.
 */
export function DayTimeline({
  detail,
  timezone,
  onRequest,
}: DayPart & { readonly onRequest?: (() => void) | undefined }) {
  const t = useTranslations("Hr.day");
  const tr = useTranslations("Hr.status");
  const locale = useLocale();
  // The request the day is linked to while pending; otherwise the newest
  // one, if it was returned and can be redone.
  const latest = detail.corrections[0];
  const open =
    detail.corrections.find(
      (correction) =>
        correction.id === detail.pendingCorrectionId &&
        correction.status === "PENDING",
    ) ??
    (latest !== undefined &&
    (latest.status === "PENDING" || latest.status === "RETURNED")
      ? latest
      : undefined);
  const scheduled = detail.plan.kind === "SCHEDULED";
  const entries: TimelineEntry[] = [];
  if (scheduled)
    entries.push(
      {
        key: "plan-start",
        at: detail.plan.startAt,
        order: 0,
        label: t("timelinePlannedStart"),
        tone: "planned",
      },
      {
        key: "plan-end",
        at: detail.plan.endAt,
        order: 0,
        label: t("timelinePlannedEnd"),
        tone: "planned",
      },
    );
  for (const event of detail.events)
    entries.push({
      key: `${event.kind}-${event.occurredAt}`,
      at: event.occurredAt,
      order: 1,
      label: t(`event.${event.kind}`),
      detail: t("eventSource", {
        name: event.actorName ?? t("unknownActor"),
      }),
      tone: "recorded",
      side: event.kind === "CLOCK_IN" ? "start" : "end",
    });
  const has = (side: "start" | "end") =>
    entries.some((entry) => entry.side === side);
  // A recorded time the event list does not carry still belongs in order.
  if (!has("start") && detail.originalStartAt !== undefined)
    entries.push({
      key: "recorded-start",
      at: detail.originalStartAt,
      order: 1,
      label: t("event.CLOCK_IN"),
      tone: "recorded",
      side: "start",
    });
  if (!has("end") && detail.originalEndAt !== undefined)
    entries.push({
      key: "recorded-end",
      at: detail.originalEndAt,
      order: 1,
      label: t("event.CLOCK_OUT"),
      tone: "recorded",
      side: "end",
    });
  // The attendance evaluator already accounts for open shifts and decisions.
  // Raw punch absence alone does not indicate an unresolved exception.
  if (scheduled) {
    if (detail.issue === "MISSING_RECORD" && !has("start"))
      entries.push({
        key: "missing-start",
        at: detail.plan.startAt,
        order: 2,
        label: t("timelineMissingStart"),
        tone: "missing",
        side: "start",
      });
    if (
      (detail.issue === "MISSING_RECORD" || detail.issue === "MISSING_END") &&
      !has("end")
    )
      entries.push({
        key: "missing-end",
        at: detail.plan.endAt,
        order: 2,
        label: t("timelineMissingEnd"),
        tone: "missing",
        side: "end",
      });
  }
  // A proposed time with nothing on its side is anchored at that time.
  if (open !== undefined) {
    if (!has("start") && open.proposedStartAt !== undefined)
      entries.push({
        key: "requested-start",
        at: open.proposedStartAt,
        order: 3,
        label: t("timelineRequestedStart"),
        tone: "requested",
        side: "start",
      });
    if (!has("end") && open.proposedEndAt !== undefined)
      entries.push({
        key: "requested-end",
        at: open.proposedEndAt,
        order: 3,
        label: t("timelineRequestedEnd"),
        tone: "requested",
        side: "end",
      });
  }
  // The open request's times sit with the side they change.
  const withRequest = entries.map((entry): TimelineEntry => {
    if (open === undefined || entry.side === undefined) return entry;
    const proposed =
      entry.side === "start" ? open.proposedStartAt : open.proposedEndAt;
    const last = entries.filter((other) => other.side === entry.side).at(-1);
    return last === entry && proposed !== undefined
      ? { ...entry, request: { at: proposed, status: open.status } }
      : entry;
  });
  const sorted = [...withRequest].sort(
    (a, b) =>
      (a.at ?? Number.MAX_SAFE_INTEGER) - (b.at ?? Number.MAX_SAFE_INTEGER) ||
      a.order - b.order,
  );
  // One request action, beside the first punch a correction would change.
  const actionKey =
    onRequest === undefined
      ? undefined
      : (
          sorted.find((entry) => entry.tone === "missing") ??
          sorted.find((entry) => entry.tone === "recorded") ??
          sorted.find((entry) => entry.tone === "requested")
        )?.key;
  return (
    <>
      <SectionTitle>
        <span id="hr-day-events">{t("timeline")}</span>
      </SectionTitle>
      {sorted.length === 0 ? (
        <p className="text-sm text-muted">{t("noEvents")}</p>
      ) : (
        <ol
          className="divide-y divide-border text-sm"
          data-testid="hr-day-timeline"
        >
          {sorted.map((entry) => (
            <li
              key={entry.key}
              className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2"
              data-tone={entry.tone}
            >
              <span className="w-28 shrink-0 font-semibold text-text tabular-nums">
                {entry.at === undefined
                  ? "—"
                  : formatDateTime(entry.at, locale, timezone)}
              </span>
              <span
                className={
                  entry.tone === "missing"
                    ? "font-semibold text-warning"
                    : entry.tone === "planned" || entry.tone === "requested"
                      ? "text-muted"
                      : "text-text"
                }
              >
                {entry.label}
              </span>
              {entry.detail ? (
                <span className="text-muted">{entry.detail}</span>
              ) : null}
              {entry.request && open ? (
                <span
                  className="basis-full sm:basis-auto"
                  data-testid="hr-day-timeline-request"
                >
                  <Link
                    href={`${ROUTES.hrRequests}/${encodeURIComponent(open.id)}`}
                    className="text-link underline-offset-4 focus-ring hover:underline"
                  >
                    {t("timelineRequested", {
                      time: formatDateTime(entry.request.at, locale, timezone),
                      status: tr(`correction.${entry.request.status}`),
                    })}
                  </Link>
                </span>
              ) : null}
              {entry.key === actionKey ? (
                <button
                  type="button"
                  onClick={onRequest}
                  className="min-h-touch text-sm font-semibold text-link underline-offset-4 focus-ring hover:underline"
                >
                  {t("timelineRequest")}
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

export function DayEvents({ detail, timezone }: DayPart) {
  const t = useTranslations("Hr.day");
  const locale = useLocale();
  return (
    <>
      <SectionTitle>
        <span id="hr-day-events">{t("events")}</span>
      </SectionTitle>
      {detail.events.length === 0 ? (
        <p className="text-sm text-muted">{t("noEvents")}</p>
      ) : (
        <ol className="space-y-2 text-sm">
          {detail.events.map((event) => (
            <li
              key={`${event.kind}-${event.occurredAt}`}
              className="flex flex-wrap gap-x-3"
            >
              <span className="font-semibold text-text tabular-nums">
                {formatDateTime(event.occurredAt, locale, timezone)}
              </span>
              <span className="text-text">{t(`event.${event.kind}`)}</span>
              <span className="text-muted">
                {t("eventSource", {
                  name: event.actorName ?? t("unknownActor"),
                })}
              </span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/**
 * The day's newest correction requests. When older ones exist, `older`
 * offers the way to all of them (the employee's filtered request history,
 * or a reviewer's paged list).
 */
export function DayRequests({
  detail,
  timezone,
  older,
}: DayPart & { readonly older?: ReactNode }) {
  const t = useTranslations("Hr.day");
  return (
    <>
      <SectionTitle>
        <span id="hr-day-requests">{t("requests")}</span>
      </SectionTitle>
      {detail.correctionsIncomplete ? (
        <div className="mb-2 space-y-1">
          <p
            role="status"
            className="text-sm font-semibold text-warning"
            data-testid="hr-corrections-incomplete"
          >
            {t("requestsIncomplete", { count: detail.corrections.length })}
          </p>
          {older}
        </div>
      ) : null}
      {detail.corrections.length === 0 ? (
        <p className="text-sm text-muted">{t("noRequests")}</p>
      ) : (
        <ul className="space-y-4">
          {detail.corrections.map((correction) => (
            <DayCorrectionItem
              key={correction.id}
              correction={correction}
              timezone={timezone}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/** One correction request with its status, reason and timeline. */
export function DayCorrectionItem({
  correction,
  timezone,
}: {
  readonly correction: DayDetail["corrections"][number];
  readonly timezone: string;
}) {
  const t = useTranslations("Hr.day");
  return (
    <li className="space-y-2 rounded-lg border border-border p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-text tabular-nums">
          <TimeText at={correction.proposedStartAt} timeZone={timezone} />
          {" – "}
          <TimeText at={correction.proposedEndAt} timeZone={timezone} />
        </span>
        <CorrectionBadge status={correction.status} />
      </div>
      <p className="break-words text-text">
        {t("reason")}: {correction.reason}
      </p>
      {correction.status === "PENDING" && correction.stale ? (
        <p className="font-semibold text-warning">{t("stale")}</p>
      ) : null}
      <HrCorrectionTimeline entries={correction.history} timezone={timezone} />
    </li>
  );
}
