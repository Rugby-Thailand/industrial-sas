"use client";

import { ExternalLink } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import {
  FUNDING_SOURCE_DOCS,
  FX_SOURCE_DOCS,
  type SourceState,
  type UsageEstimate,
} from "@/lib/aiUsage/estimateSources";

import { Disclosure } from "@/components/ui/Disclosure";
import { DescriptionList } from "@/components/ui/DescriptionList";
import type { UsageFormat } from "./format";

type EstimateProps = {
  /** Undefined while loading. */
  readonly estimate: UsageEstimate | undefined;
  readonly format: UsageFormat;
  readonly timezone: string;
};

/**
 * The read-only automatic estimate inputs: the daily USD/THB reference rate
 * and OpenRouter's published card funding policy, each with its source,
 * date and status. Nothing here is user-entered or saved.
 */
export function AutomaticEstimate({
  estimate,
  format,
  timezone,
}: EstimateProps) {
  const t = useTranslations("AiUsage");
  return (
    <section
      aria-label={t("estimateTitle")}
      aria-busy={estimate === undefined}
      data-testid="usage-estimate"
    >
      <Disclosure plain level={2} label={t("estimateTitle")}>
        <EstimateDetails
          estimate={estimate}
          format={format}
          timezone={timezone}
        />
      </Disclosure>
    </section>
  );
}

/** Formatting and source presentation are only needed while expanded. */
function EstimateDetails({ estimate, format, timezone }: EstimateProps) {
  const t = useTranslations("AiUsage");
  const formatter = useFormatter();
  const when = (time: number) =>
    formatter.dateTime(time, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    });
  const state = (source: SourceState<{ fetchedAt: number }> | undefined) =>
    !source ? (
      <span className="text-muted">{t("estimateLoading")}</span>
    ) : source.status === "UNAVAILABLE" ? (
      <span className="font-medium text-warning">{t("sourceUnavailable")}</span>
    ) : source.status === "STALE" ? (
      <span className="font-medium text-warning">
        {t("sourceStale", { time: when(source.value.fetchedAt) })}
      </span>
    ) : (
      <span className="text-success">
        {t("sourceReady", { time: when(source.value.fetchedAt) })}
      </span>
    );
  const link = (href: string, label: string) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-link underline-offset-4 hover:underline"
    >
      {label}
      <ExternalLink aria-hidden="true" className="size-3" />
      <span className="sr-only">{t("opensInNewTab")}</span>
    </a>
  );
  const fx = estimate?.fx,
    funding = estimate?.funding;
  const sources = [
    {
      label: t("estimateRateLabel"),
      value:
        fx && fx.status !== "UNAVAILABLE" ? format.num(fx.value.rate, 4) : "—",
      detail:
        fx && fx.status !== "UNAVAILABLE"
          ? t("rateDate", { date: fx.value.date })
          : null,
      href: FX_SOURCE_DOCS,
      name: "Frankfurter",
      source: fx,
    },
    {
      label: t("estimateFeeLabel"),
      value:
        funding && funding.status !== "UNAVAILABLE"
          ? `${format.num(funding.value.percent, 1)}%`
          : "—",
      detail:
        funding && funding.status !== "UNAVAILABLE"
          ? t("feeMinimum", {
              minimum: format.num(funding.value.minimumUsd, 2),
            })
          : null,
      href: FUNDING_SOURCE_DOCS,
      name: t("fundingSourceName"),
      source: funding,
    },
  ];
  return (
    <div className="space-y-4 pt-3">
      <DescriptionList
        layout="columns"
        items={[
          ...sources.map(({ label, value, detail, href, name, source }) => ({
            id: href,
            label,
            value: (
              <EstimateFact
                value={value}
                note={
                  <>
                    {detail} {link(href, name)}
                  </>
                }
                state={state(source)}
              />
            ),
          })),
          {
            id: "loaded",
            label: t("estimateSnapshotLabel"),
            value: (
              <EstimateFact
                value={
                  estimate ? when(estimate.loadedAt) : t("estimateLoading")
                }
                note={t("snapshotNote")}
              />
            ),
          },
        ]}
      />
      <p className="max-w-prose text-xs leading-relaxed text-muted">
        {t("estimateNote")}
      </p>
    </div>
  );
}

/** One figure, where it comes from and how fresh it is. */
function EstimateFact({
  value,
  note,
  state,
}: {
  readonly value: string;
  readonly note: ReactNode;
  readonly state?: ReactNode;
}) {
  return (
    <span className="block space-y-1 font-normal">
      <span className="block font-semibold tabular-nums">{value}</span>
      <span className="block text-xs leading-relaxed text-muted">{note}</span>
      {state === undefined ? null : (
        <span className="block text-xs">{state}</span>
      )}
    </span>
  );
}
