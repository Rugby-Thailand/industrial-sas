"use client";

import { useQuery } from "convex/react";
import { ArrowLeft, ArrowRight, Archive, Download } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { OutcomeGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroller } from "@/components/ui/TableScroller";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";
import type { RefValue } from "@/lib/convex/clientRef";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import { downloadCsv } from "@/lib/csv";
import { formatBusinessDate, formatDateTime } from "./format";
import { Duration, HrGate, HrInlineError, TimeText } from "./HrShared";
import { HrActionCard } from "./HrActionCard";
import { HrStackFirst, useHrCursorStack } from "./HrPagedList";

export function HrFrozenPeriodsScreen() {
  const t = useTranslations("Hr.frozen");
  return (
    <>
      <PageHeader
        title={t("title")}
        summary={t("summary")}
        backFallbackHref={ROUTES.hrTime}
      >
        <Button asChild variant="outline">
          <Link href={ROUTES.hrTime}>{t("liveHistory")}</Link>
        </Button>
      </PageHeader>
      <HrGate code={HR_CODES.self} allowUnsupportedTimezone>
        <FrozenList />
      </HrGate>
    </>
  );
}
function FrozenList() {
  const t = useTranslations("Hr.frozen");
  const locale = useLocale();
  const [cursors, , nav] = useHrCursorStack("frozen-periods");
  const cursor = cursors.at(-1);
  const outcome = useQuery(
    hrRefs.selfPeriods,
    cursor === undefined ? {} : { cursor },
  );
  return (
    <OutcomeGate outcome={outcome}>
      {({ value }) => {
        if (!value.ok) return <HrInlineError code={value.code} />;
        return (
          <div className="space-y-section">
            {value.items.length === 0 ? (
              <EmptyState
                icon={<Archive />}
                title={t(value.isDone ? "empty" : "scanEmpty")}
                body={t(value.isDone ? "emptyHint" : "scanHint")}
              />
            ) : (
              <ul className="space-y-3">
                {value.items.map((item) => (
                  <li key={item.id}>
                    <HrActionCard
                      icon={Archive}
                      href={`${ROUTES.hrFrozenPeriods}/${encodeURIComponent(item.id)}`}
                      label={`${formatBusinessDate(item.from, locale)} – ${formatBusinessDate(item.to, locale)}`}
                      description={`${item.siteName} · ${t("revision", { version: item.revision })}`}
                      value={formatDateTime(
                        item.closedAt,
                        locale,
                        item.timezone,
                      )}
                    />
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <HrStackFirst nav={nav} />
              <Button
                variant="outline"
                disabled={!nav.canPrevious}
                onClick={() => nav.previous()}
              >
                <ArrowLeft aria-hidden />
                {t("previous")}
              </Button>
              <Button
                variant="outline"
                disabled={value.isDone || value.continueCursor === undefined}
                onClick={() => {
                  if (value.continueCursor !== undefined)
                    nav.next(value.continueCursor);
                }}
              >
                {t("next")}
                <ArrowRight aria-hidden />
              </Button>
            </div>
          </div>
        );
      }}
    </OutcomeGate>
  );
}
export function HrFrozenPeriodDetailScreen({
  versionId,
}: {
  readonly versionId: string;
}) {
  const t = useTranslations("Hr.frozen");
  const locale = useLocale();
  const access = useHrAccess();
  const allowed =
    access.status === "READY" && access.permissions.includes(HR_CODES.self);
  // One authorized, employee-scoped read drives both the title area and the
  // body, so the heading, version and CSV always describe the same snapshot.
  const outcome = useQuery(
    hrRefs.selfPeriodDetail,
    allowed ? { versionId } : "skip",
  );
  const loaded = outcome?.ok && outcome.value.ok ? outcome.value : undefined;
  const version = loaded?.version;
  return (
    <>
      <PageHeader
        title={
          version
            ? `${formatBusinessDate(version.from, locale)} – ${formatBusinessDate(version.to, locale)}`
            : t("detailTitle")
        }
        summary={version ? t("immutableHint") : t("detailSummary")}
        meta={
          version ? (
            <>
              <StatusBadge
                tone="accent"
                label={t("frozenVersion", { version: version.revision })}
              />
              <span>
                {t("closedOn", {
                  date: formatDateTime(
                    version.closedAt,
                    locale,
                    version.timezone,
                  ),
                })}
              </span>
            </>
          ) : undefined
        }
        backFallbackHref={ROUTES.hrFrozenPeriods}
      >
        {loaded ? (
          <Button onClick={() => downloadFrozenCsv(loaded)}>
            <Download aria-hidden />
            {t("download")}
          </Button>
        ) : null}
        <Button asChild variant="outline">
          <Link href={ROUTES.hrFrozenPeriods}>{t("versionHistory")}</Link>
        </Button>
      </PageHeader>
      <HrGate code={HR_CODES.self} allowUnsupportedTimezone>
        <OutcomeGate outcome={outcome}>
          {({ value }) => <FrozenDetailView result={value} />}
        </OutcomeGate>
      </HrGate>
    </>
  );
}
type FrozenDetail = Extract<
  RefValue<typeof hrRefs.selfPeriodDetail>,
  { ok: true }
>;
/** Export only this already-authorized employee snapshot; no live/org totals. */
function downloadFrozenCsv({ version, rows }: FrozenDetail) {
  const data = [
    [
      "business_date",
      "original_captured",
      "original_in",
      "original_out",
      "effective_in",
      "effective_out",
      "worked_minutes",
      "outside_shift_minutes",
      "disposition",
    ],
    ...rows.map((row) => [
      row.date,
      String(row.originalCaptured),
      row.originalStart === undefined
        ? ""
        : new Date(row.originalStart).toISOString(),
      row.originalEnd === undefined
        ? ""
        : new Date(row.originalEnd).toISOString(),
      row.effectiveStart === undefined
        ? ""
        : new Date(row.effectiveStart).toISOString(),
      row.effectiveEnd === undefined
        ? ""
        : new Date(row.effectiveEnd).toISOString(),
      String(row.workedMinutes),
      String(row.outsideShiftMinutes),
      row.disposition,
    ]),
  ];
  downloadCsv(
    `attendance-${version.from}-${version.to}-v${version.revision}.csv`,
    "\uFEFF" +
      data
        .map((row) =>
          row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","),
        )
        .join("\r\n"),
  );
}
function FrozenDetailView({
  result,
}: {
  readonly result: RefValue<typeof hrRefs.selfPeriodDetail>;
}) {
  const t = useTranslations("Hr.frozen");
  const locale = useLocale();
  const common = useTranslations("Hr");
  if (!result.ok) return <HrInlineError code={result.code} />;
  const { version, rows, summary } = result;
  const timeZone = version.timezone;
  return (
    <div className="space-y-section">
      <Panel>
        <DescriptionList
          items={[
            {
              label: t("employee"),
              value: `${result.employee.code} · ${result.employee.name}`,
            },
            {
              label: t("period"),
              value: `${formatBusinessDate(version.from, locale)} – ${formatBusinessDate(version.to, locale)}`,
            },
            {
              label: t("version"),
              value: t("revision", { version: version.revision }),
            },
            {
              label: t("site"),
              value: `${version.siteCode} · ${version.siteName}`,
            },
            {
              label: t("closedAt"),
              value: formatDateTime(version.closedAt, locale, timeZone),
            },
            {
              label: t("worked"),
              value: <Duration minutes={summary.workedMinutes} />,
            },
            {
              label: t("outside"),
              value: <Duration minutes={summary.outsideShiftMinutes} />,
            },
            { label: t("leave"), value: summary.leaveDays },
            { label: t("absent"), value: summary.absentDays },
            ...(version.revisionReason === undefined
              ? []
              : [
                  { label: t("revisionReason"), value: version.revisionReason },
                ]),
          ]}
        />
      </Panel>
      <TableScroller label={t("detailTitle")}>
        <Table scroll={false}>
          <TableHeader>
            <TableRow>
              {[
                "date",
                "planned",
                "original",
                "effective",
                "worked",
                "outside",
                "disposition",
              ].map((key) => (
                <TableHead key={key}>{t(key)}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.date}>
                <TableCell>
                  {formatBusinessDate(row.date, locale, { short: true })}
                </TableCell>
                <TableCell>
                  <TimeText at={row.plannedStart} timeZone={timeZone} /> –{" "}
                  <TimeText at={row.plannedEnd} timeZone={timeZone} />
                </TableCell>
                <TableCell>
                  {row.originalCaptured ? (
                    <>
                      <TimeText at={row.originalStart} timeZone={timeZone} /> –{" "}
                      <TimeText at={row.originalEnd} timeZone={timeZone} />
                    </>
                  ) : (
                    <span className="text-muted">{t("originalUnknown")}</span>
                  )}
                </TableCell>
                <TableCell>
                  <TimeText at={row.effectiveStart} timeZone={timeZone} /> –{" "}
                  <TimeText at={row.effectiveEnd} timeZone={timeZone} />
                </TableCell>
                <TableCell className="tabular-nums">
                  <Duration minutes={row.workedMinutes} />
                </TableCell>
                <TableCell className="tabular-nums">
                  <Duration minutes={row.outsideShiftMinutes} />
                </TableCell>
                <TableCell>
                  {common(`status.disposition.${row.disposition}`)}
                  {row.correctionReason ? (
                    <p className="max-w-prose text-sm whitespace-pre-wrap text-muted">
                      {row.correctionReason}
                    </p>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableScroller>
    </div>
  );
}
